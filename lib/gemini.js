const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

class HttpError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}

function limitText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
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

function getApiKey(request) {
  const key = request.headers["x-gemini-api-key"];
  if (typeof key !== "string" || !/^[\x21-\x7e]{8,512}$/.test(key)) {
    throw new HttpError(401, "Add a valid Gemini API key in Settings and try again.");
  }
  return key;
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
          generationConfig: { temperature: 0.2, maxOutputTokens }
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

module.exports = {
  HttpError,
  callGemini,
  getApiKey,
  limitText,
  model,
  parseModelJson,
  requiredText
};
