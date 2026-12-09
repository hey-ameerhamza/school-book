const {
  HttpError,
  callGemini,
  getApiKey,
  limitText,
  model,
  parseModelJson,
  requiredText
} = require("../lib/gemini");

const maxBodyBytes = 1_000_000;
const rateWindowMs = 60_000;
const rateLimit = 30;
const requestsByAddress = new Map();

function sendJson(response, status, value) {
  response.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.end(JSON.stringify(value));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    if (request.body && typeof request.body === "object") {
      resolve(request.body);
      return;
    }

    let size = 0;
    const chunks = [];
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(new HttpError(413, "Request is too large."));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        const body = Buffer.concat(chunks).toString("utf8");
        const value = body ? JSON.parse(body) : {};
        if (!value || Array.isArray(value) || typeof value !== "object") {
          reject(new HttpError(400, "A JSON object is required."));
          return;
        }
        resolve(value);
      } catch (error) {
        reject(error instanceof HttpError ? error : new HttpError(400, "Invalid JSON."));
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
  const address = request.headers["x-forwarded-for"]?.split(",")[0].trim()
    || request.headers["x-real-ip"]
    || request.socket?.remoteAddress
    || "unknown";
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

async function handleGenerate(request) {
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
    ).map((card) => ({
      question: card.question.slice(0, 500),
      answer: card.answer.slice(0, 1000)
    })) : [],
    smartNotes: limitText(data.smartNotes, 5000),
    keyPoints: Array.isArray(data.keyPoints) ? data.keyPoints.slice(0, 10)
      .filter((item) => typeof item === "string").map((item) => item.slice(0, 500)) : [],
    summary: limitText(data.summary, 3000),
    importantQuestions: Array.isArray(data.importantQuestions) ? data.importantQuestions.slice(0, 8)
      .filter((item) => typeof item === "string").map((item) => item.slice(0, 500)) : []
  };
  if (!resources.flashcards.length && !resources.smartNotes && !resources.keyPoints.length) {
    throw new HttpError(502, "The AI response did not contain usable study resources. Please try again.");
  }
  return { resources };
}

async function handleChat(request) {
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
  return { answer: await callGemini(apiKey, prompt, 700) };
}

function normalizePracticeQuestions(data) {
  if (!data || !Array.isArray(data.questions)) {
    throw new HttpError(502, "The AI did not return practice questions. Please try again.");
  }
  const questions = data.questions.slice(0, 10).map((item) => {
    if (!item || typeof item !== "object") return null;
    const type = item.type === "multiple-choice" ? "multiple-choice"
      : item.type === "short-answer" ? "short-answer" : "";
    const question = limitText(item.question, 500);
    const answer = limitText(item.answer, 500);
    const explanation = limitText(item.explanation, 700);
    if (!type || !question || !answer || !explanation) return null;
    if (type === "multiple-choice") {
      if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 5) return null;
      const options = item.options.filter((option) => typeof option === "string" && option.trim())
        .map((option) => option.trim().slice(0, 300));
      if (options.length < 2 || !options.includes(answer)) return null;
      return { type, question, options, answer, explanation };
    }
    return { type, question, answer, explanation };
  }).filter(Boolean);
  if (!questions.length || !questions.some((item) => item.type === "multiple-choice")
    || !questions.some((item) => item.type === "short-answer")) {
    throw new HttpError(502, "The AI did not return usable practice questions. Please try again.");
  }
  return questions;
}

async function handlePracticeQuestions(request) {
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
  const data = parseModelJson(await callGemini(apiKey, prompt, 1800));
  return { questions: normalizePracticeQuestions(data) };
}

async function handlePracticeAnswer(request) {
  const body = await readJson(request);
  const apiKey = getApiKey(request);
  const text = requiredText(body.text, "Study material text", 16_000);
  const question = requiredText(body.question, "Question", 500);
  const studentAnswer = requiredText(body.studentAnswer, "Your answer", 1000);
  const correctAnswer = requiredText(body.correctAnswer, "Expected answer", 500);
  const prompt =
    "Evaluate the student's answer only against the study material and expected answer. " +
    "Return valid JSON only with result exactly one of correct, partially correct, or incorrect, " +
    "plus concise correctAnswer and explanation fields. Do not mark an answer correct if unsupported.\n\n" +
    "MATERIAL:\n" + text + "\nQUESTION: " + question + "\nEXPECTED ANSWER: " + correctAnswer +
    "\nSTUDENT ANSWER: " + studentAnswer;
  const result = parseModelJson(await callGemini(apiKey, prompt, 500));
  const allowedResults = ["correct", "partially correct", "incorrect"];
  if (!allowedResults.includes(result.result)
    || !limitText(result.correctAnswer, 700)
    || !limitText(result.explanation, 1000)) {
    throw new HttpError(502, "The AI could not evaluate this answer. Please try again.");
  }
  return {
    result: result.result,
    correctAnswer: limitText(result.correctAnswer, 700),
    explanation: limitText(result.explanation, 1000)
  };
}

function getApiPath(request) {
  const routePath = request.query && request.query.path;
  if (Array.isArray(routePath)) return "/" + routePath.join("/");
  if (typeof routePath === "string" && routePath) {
    return "/" + routePath.split("/").filter(Boolean).join("/");
  }

  const requestUrl = typeof request.url === "string" ? request.url : "/";
  const pathname = new URL(requestUrl, "https://schoolbook.invalid").pathname;
  return "/" + pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean).join("/");
}

module.exports = async function handler(request, response) {
  const pathname = getApiPath(request);
  if (request.method === "GET" && pathname === "/status") {
    sendJson(response, 200, { available: true, model });
    return;
  }
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }
  if (!checkRateLimit(request, response)) return;

  try {
    let result;
    if (pathname === "/test-connection") {
      const body = await readJson(request);
      void body;
      const answer = await callGemini(getApiKey(request), "Reply with OK.", 20);
      result = { connected: Boolean(answer) };
    } else if (pathname === "/generate-learning-resources") {
      result = await handleGenerate(request);
    } else if (pathname === "/chat") {
      result = await handleChat(request);
    } else if (pathname === "/practice/questions") {
      result = await handlePracticeQuestions(request);
    } else if (pathname === "/practice/answer") {
      result = await handlePracticeAnswer(request);
    } else {
      sendJson(response, 404, { error: "API endpoint not found." });
      return;
    }
    sendJson(response, 200, result);
  } catch (error) {
    const status = Number.isInteger(error.statusCode) ? error.statusCode : 500;
    const message = error instanceof HttpError
      ? error.message
      : "The request could not be completed.";
    sendJson(response, status, { error: message });
  }
};
