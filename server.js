const http = require("http");
const fs = require("fs");
const path = require("path");

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("PORT must be a whole number between 1 and 65535.");
}
const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const root = __dirname;
const maxBodyBytes = 1_000_000;
const rateWindowMs = 60_000;
const rateLimit = 30;
const requestsByAddress = new Map();

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    request.on("end", () => {
      if (tooLarge) {
        reject(new HttpError(413, "Request is too large."));
        return;
      }
      try {
        const body = Buffer.concat(chunks).toString("utf8");
        const value = body ? JSON.parse(body) : {};
        if (!value || Array.isArray(value) || typeof value !== "object") {
          reject(new HttpError(400, "A JSON object is required."));
          return;
        }
        resolve(value);
      } catch {
        reject(new HttpError(400, "Invalid JSON."));
      }
    });
    request.on("error", () => reject(new HttpError(400, "Could not read the request.")));
  });
}

function checkRateLimit(request, response) {
  const now = Date.now();
  for (const [address, entry] of requestsByAddress) {
    if (entry.resetAt <= now) requestsByAddress.delete(address);
  }

  const address = request.socket.remoteAddress || "unknown";
  let entry = requestsByAddress.get(address);
  if (!entry || entry.resetAt <= now) {
    if (!entry && requestsByAddress.size >= 5000) {
      requestsByAddress.delete(requestsByAddress.keys().next().value);
    }
    entry = { count: 0, resetAt: now + rateWindowMs };
    requestsByAddress.set(address, entry);
  }
  entry.count += 1;
  if (entry.count <= rateLimit) return true;

  response.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
  sendJson(response, 429, { error: "Too many requests. Please wait a minute and try again." });
  return false;
}

function getApiKey(request) {
  const key = request.headers["x-gemini-api-key"];
  if (typeof key !== "string" || !/^[\x21-\x7e]{8,512}$/.test(key)) {
    throw new HttpError(401, "Add a valid Gemini API key in Settings and try again.");
  }
  return key;
}

function limitText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function parseModelJson(text) {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const value = JSON.parse(clean);
    if (!value || Array.isArray(value) || typeof value !== "object") {
      throw new Error("Expected an object");
    }
    return value;
  } catch {
    throw new HttpError(502, "The AI returned an unreadable response. Please try again.");
  }
}

async function callGemini(apiKey, prompt, maxOutputTokens) {
  let response;
  try {
    response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/" +
        encodeURIComponent(model) + ":generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "x-goog-api-key": apiKey
        },
        cache: "no-store",
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens
          }
        })
      }
    );
  } catch {
    throw new HttpError(502, "Could not reach Gemini. Check your connection and try again.");
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new HttpError(502, "Gemini returned an invalid response. Please try again.");
  }
  if (!response.ok) {
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new HttpError(401, "Gemini rejected the request. Check that the API key is valid and enabled.");
    }
    if (response.status === 429) {
      throw new HttpError(429, "Gemini rate limit reached. Please wait and try again.");
    }
    throw new HttpError(502, "Gemini could not complete the request. Please try again.");
  }

  const text = data.candidates?.[0]?.content?.parts
    ?.map((part) => typeof part.text === "string" ? part.text : "")
    .join("")
    .trim();
  if (!text) throw new HttpError(502, "Gemini returned no answer. Please try again.");
  return text;
}

function requiredText(value, label, maxLength) {
  if (typeof value !== "string") throw new HttpError(400, label + " is required.");
  const text = value.trim();
  if (!text) throw new HttpError(400, label + " is required.");
  if (text.length > maxLength) {
    throw new HttpError(400, label + " must be " + maxLength + " characters or fewer.");
  }
  return text;
}

async function handleGenerate(request, response) {
  const body = await readJson(request);
  const apiKey = getApiKey(request);
  const title = limitText(body.title, 100) || "Study material";
  const text = requiredText(body.text, "Study material text", 16_000);
  const prompt =
    "Use only the study material below. Return valid JSON only with these fields: " +
    "flashcards (up to 8 objects with question and answer), smartNotes (one concise paragraph), " +
    "keyPoints (up to 10 strings), summary (up to 5 sentences), importantQuestions (up to 8 strings). " +
    "Use simple beginner-friendly language and short answers.\n\n" +
    "TITLE: " + title + "\nMATERIAL:\n" + text;
  const data = parseModelJson(await callGemini(apiKey, prompt, 3000));

  const resources = {
    flashcards: Array.isArray(data.flashcards) ? data.flashcards.slice(0, 8).filter((card) =>
      card && typeof card.question === "string" && typeof card.answer === "string"
    ).map((card) => ({ question: card.question.slice(0, 500), answer: card.answer.slice(0, 1000) })) : [],
    smartNotes: limitText(data.smartNotes, 5000),
    keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.slice(0, 10).filter((item) => typeof item === "string").map((item) => item.slice(0, 500)) : [],
    summary: limitText(data.summary, 3000),
    importantQuestions: Array.isArray(data.importantQuestions) ? data.importantQuestions.slice(0, 8).filter((item) => typeof item === "string").map((item) => item.slice(0, 500)) : []
  };
  if (!resources.flashcards.length && !resources.smartNotes && !resources.keyPoints.length) {
    throw new HttpError(502, "The AI response did not contain usable study resources. Please try again.");
  }
  sendJson(response, 200, { resources });
}

async function handleChat(request, response) {
  const body = await readJson(request);
  const apiKey = getApiKey(request);
  const text = requiredText(body.text, "Study material text", 16_000);
  const question = requiredText(body.question, "A question", 500);
  const history = Array.isArray(body.history)
    ? body.history.slice(-5).map((item) => {
      if (!item || typeof item !== "object") return "";
      const role = item.role === "assistant" ? "Assistant" : "Student";
      const content = limitText(item.content, 500);
      return content ? role + ": " + content : "";
    }).filter(Boolean).join("\n")
    : "";
  const prompt =
    "Answer the student's question only from this study material. Be accurate, concise, " +
    "and beginner-friendly. Do not add outside facts.\n\nSTUDY MATERIAL:\n" + text + "\n\n" +
    (history ? "RECENT CHAT:\n" + history + "\n\n" : "") +
    "STUDENT: " + question + "\nASSISTANT:";
  const answer = await callGemini(apiKey, prompt, 700);
  sendJson(response, 200, { answer });
}

function normalizePracticeQuestions(data) {
  if (!data || !Array.isArray(data.questions)) {
    throw new HttpError(502, "The AI did not return practice questions. Please try again.");
  }
  const questions = data.questions.slice(0, 10).map((item) => {
    if (!item || typeof item !== "object") return null;
    const type = item.type === "multiple-choice" ? "multiple-choice" : item.type === "short-answer" ? "short-answer" : "";
    const question = limitText(item.question, 500);
    const answer = limitText(item.answer, 500);
    const explanation = limitText(item.explanation, 700);
    if (!type || !question || !answer || !explanation) return null;
    if (type === "multiple-choice") {
      if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 5) return null;
      const options = item.options.filter((option) => typeof option === "string" && option.trim()).map((option) => option.trim().slice(0, 300));
      if (options.length < 2 || !options.includes(answer)) return null;
      return { type, question, options, answer, explanation };
    }
    return { type, question, answer, explanation };
  }).filter(Boolean);
  if (!questions.length || !questions.some((item) => item.type === "multiple-choice") ||
      !questions.some((item) => item.type === "short-answer")) {
    throw new HttpError(502, "The AI did not return usable practice questions. Please try again.");
  }
  return questions;
}

async function handlePracticeQuestions(request, response) {
  const body = await readJson(request);
  const apiKey = getApiKey(request);
  const text = requiredText(body.text, "Study material text", 16_000);
  const prompt =
    "Create 6 beginner-friendly questions using only this study material. Include both short-answer " +
    "and multiple-choice question types. Return valid JSON only in this shape: " +
    '{"questions":[{"type":"multiple-choice","question":"...","options":["...","..."],"answer":"one exact option","explanation":"..."},' +
    '{"type":"short-answer","question":"...","answer":"...","explanation":"..."}]}. ' +
    "Multiple-choice questions must have 3 or 4 options and their answer must exactly match one option. " +
    "Keep answers concise. MATERIAL:\n" + text;
  const questions = normalizePracticeQuestions(parseModelJson(
    await callGemini(apiKey, prompt, 1800)
  ));
  sendJson(response, 200, { questions });
}

async function handlePracticeAnswer(request, response) {
  const body = await readJson(request);
  const apiKey = getApiKey(request);
  const text = requiredText(body.text, "Study material text", 16_000);
  const question = requiredText(body.question, "Question", 500);
  const studentAnswer = requiredText(body.studentAnswer, "Your answer", 1000);
  const correctAnswer = requiredText(body.correctAnswer, "Expected answer", 500);
  const prompt =
    "Evaluate the student's answer only against the study material and expected answer. " +
    "Return valid JSON only with result exactly one of correct, partially correct, or incorrect, " +
    "plus concise correctAnswer and explanation fields. Do not mark an answer correct if it is unsupported.\n\n" +
    "MATERIAL:\n" + text + "\nQUESTION: " + question + "\nEXPECTED ANSWER: " + correctAnswer +
    "\nSTUDENT ANSWER: " + studentAnswer;
  const result = parseModelJson(await callGemini(apiKey, prompt, 500));
  const allowedResults = ["correct", "partially correct", "incorrect"];
  if (!allowedResults.includes(result.result) || !limitText(result.correctAnswer, 700) || !limitText(result.explanation, 1000)) {
    throw new HttpError(502, "The AI could not evaluate this answer. Please try again.");
  }
  sendJson(response, 200, {
    result: result.result,
    correctAnswer: limitText(result.correctAnswer, 700),
    explanation: limitText(result.explanation, 1000)
  });
}

async function handleApi(request, response, pathname) {
  if (request.method === "GET" && pathname === "/api/status") {
    sendJson(response, 200, { available: true, model });
    return;
  }
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }
  if (!checkRateLimit(request, response)) return;

  try {
    if (pathname === "/api/test-connection") {
      const answer = await callGemini(getApiKey(request), "Reply with OK.", 20);
      sendJson(response, 200, { connected: Boolean(answer) });
      return;
    }
    if (pathname === "/api/generate-learning-resources") {
      await handleGenerate(request, response);
      return;
    }
    if (pathname === "/api/chat") {
      await handleChat(request, response);
      return;
    }
    if (pathname === "/api/practice/questions") {
      await handlePracticeQuestions(request, response);
      return;
    }
    if (pathname === "/api/practice/answer") {
      await handlePracticeAnswer(request, response);
      return;
    }
    sendJson(response, 404, { error: "API endpoint not found." });
  } catch (error) {
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    const message = error instanceof HttpError ? error.message : "The request could not be completed.";
    sendJson(response, status, { error: message });
  }
}

const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp"
};

const server = http.createServer(async (request, response) => {
  const isProduction = process.env.NODE_ENV === "production";
  const isHttps = Boolean(request.socket.encrypted) ||
    (process.env.TRUST_PROXY === "1" && request.headers["x-forwarded-proto"] === "https");
  if (isProduction && !isHttps) {
    sendJson(response, 426, { error: "HTTPS is required in production." });
    return;
  }
  if (isProduction) response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  let url;
  try {
    url = new URL(request.url, "http://localhost");
  } catch {
    sendJson(response, 400, { error: "Invalid request URL." });
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    await handleApi(request, response, url.pathname);
    return;
  }

  let relative;
  try {
    relative = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
  } catch {
    response.writeHead(400);
    response.end("Invalid path");
    return;
  }
  const filePath = path.resolve(root, "." + relative);
  if (!filePath.startsWith(root + path.sep)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      response.writeHead(error.code === "ENOENT" ? 404 : 500, {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(error.code === "ENOENT" ? "Page not found" : "Server error");
      return;
    }
    response.writeHead(200, {
      "Content-Type": contentTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff"
    });
    response.end(content);
  });
});

server.listen(port, () => {
  console.log("SchoolBook is listening on port " + port);
});
