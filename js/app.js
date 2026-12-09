// ==========================================
// 1. SETTINGS (All fixed values in one place)
// ==========================================
const CFG = {
  keys: {
    mats: "sb_study_materials", chats: "sb_chat_messages", api: "sb_api_calls",
    mins: "sb_minutes", timer: "sb_focus_timer", sessions: "sb_sessions", totalMins: "sb_focus_minutes_total"
  },
  api: {
    gen: "/api/generate-learning-resources", chat: "/api/chat", status: "/api/status",
    test: "/api/test-connection", practiceQuestions: "/api/practice/questions", practiceAnswer: "/api/practice/answer"
  },
  pdf: {
    lib: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs",
    worker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs",
    maxBytes: 10 * 1024 * 1024, maxPages: 60, maxChars: 16000
  },
  timer: { focus: 25, short: 5, long: 15, min: 1, max: 180, radius: 88 },
  views: {
    dashboard: ["Workspace", ""], focus: ["Focus", "Focus Timer"], materials: ["Library", "My Study Materials"],
    flashcards: ["Practice", "Flashcards"], notes: ["Resources", "Smart Notes"],
    importantNotes: ["Revision", "Important Questions"], chat: ["Assistant", "AI Chat"], settings: ["Preferences", "Settings"]
  }
};

// ==========================================
// 2. APP DATA (Variables stored in memory)
// ==========================================
const $ = (id) => document.getElementById(id); // Shortcut so we don't type document.getElementById every time
const load = (k, def) => { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? def : v; } catch { return def; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast("Storage full."); } };

let materials = load(CFG.keys.mats, []);
let chats = load(CFG.keys.chats, {});
let activeId = null, uploadTab = "pdf", pdfText = "", pdfName = "";
let cardIndex = 0, showAnswer = false, noteTab = "smartNotes", timerLoop = null, focusMode = false;
let practiceQuestions = [], practiceIndex = 0, practiceChoice = "", practiceEvaluated = false;

let focusMins = Number(load(CFG.keys.mins, CFG.timer.focus));
if (!Number.isInteger(focusMins) || focusMins < CFG.timer.min || focusMins > CFG.timer.max) focusMins = CFG.timer.focus;

const savedT = load(CFG.keys.timer, {});
const initMode = ["focus", "short", "long"].includes(savedT.mode) ? savedT.mode : "focus";
const modeMins = (m) => m === "short" ? CFG.timer.short : m === "long" ? CFG.timer.long : focusMins;
const initDur = Number.isInteger(Number(savedT.duration)) && savedT.duration >= CFG.timer.min ? Number(savedT.duration) : modeMins(initMode);
let timer = {
  mode: initMode, duration: initDur,
  remaining: Number.isInteger(Number(savedT.remaining)) && savedT.remaining >= 0 ? Math.min(Number(savedT.remaining), initDur * 60) : initDur * 60,
  running: savedT.running === true && Number(savedT.endAt) > 0, endAt: Number(savedT.endAt) || 0
};
if (timer.running) timer.remaining = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));

// ==========================================
// 3. SMALL HELPER FUNCTIONS
// ==========================================
// Escapes HTML symbols (<, >) so user text cannot break the webpage (prevents XSS attacks)
function safeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

function safeAttr(str) {
  return safeHtml(str).replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

// Shows a temporary popup message at the bottom of the screen for 2.6 seconds
function toast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove("show"), 2600);
}

// Finds the currently selected study material, or picks the first one if none is selected
const activeMat = () => materials.find((m) => m.id === activeId) || materials[0] || null;

async function apiRequest(url, body, keyOverride) {
  const response = await SBApi.request(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  }, keyOverride);
  let data;
  try {
    data = await response.json();
  } catch (error) {
    throw new Error("The SchoolBook server returned an unreadable response.");
  }
  if (!response.ok) throw new Error(data.error || "The AI request could not be completed.");
  return data;
}

// Updates the number counters on the Dashboard and Settings page
function updateStats() {
  $("materialCount").textContent = materials.length;
  $("settingsMaterialCount").textContent = materials.length;
  $("cardCount").textContent = materials.reduce((sum, m) => sum + (m.resources?.flashcards?.length || 0), 0);
  $("chatCount").textContent = Object.values(chats).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
  $("apiCallCount").textContent = Number(localStorage.getItem(CFG.keys.api) || 0);
}

// ==========================================
// 4. PAGE SWITCHING (Single Page App Navigation)
// ==========================================
// Hides all pages and shows only the clicked page without reloading the browser
function setView(name) {
  document.querySelectorAll(".view, .nav-item").forEach((el) => el.classList.remove("active"));
  $(name + "View")?.classList.add("active");
  document.querySelector(`.nav-item[data-view="${name}"]`)?.classList.add("active");

  const hr = new Date().getHours();
  const greet = "Good " + (hr < 12 ? "morning!" : hr < 18 ? "afternoon!" : "evening!");
  $("pageEyebrow").textContent = CFG.views[name][0];
  $("pageTitle").textContent = CFG.views[name][1] || greet;
  history.replaceState(null, "", name === "dashboard" ? location.pathname + location.search : "#" + name);

  if (name !== "focus" && focusMode) toggleFocusMode(false);
  $("sidebar").classList.remove("open");

  if (name === "flashcards") renderFlashcards();
  if (name === "notes") renderNotes();
  if (name === "importantNotes") renderQuestions();
  if (name === "chat") renderChat();
  if (name === "focus") renderTimer();
}

// ==========================================
// 5. MATERIALS, PDF READER & AI GENERATION
// ==========================================
// Draws the study material cards on Dashboard and Library pages
function renderMaterials() {
  const sorted = [...materials].sort((a, b) => b.createdAt - a.createdAt);
  const relDate = (ts) => {
    const d = Math.floor((Date.now() - ts) / 86400000);
    return d <= 0 ? "Today" : d === 1 ? "Yesterday" : d < 7 ? d + " days ago" : new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  };
  const card = (m) => `<article class="material-card" data-material-id="${safeAttr(m.id)}">
    <div class="material-card-head"><span class="file-icon ${m.type === "text" ? "text" : ""}"><img src="icons/materials.png" alt=""></span></div>
    <h3>${safeHtml(m.name)}</h3><p>${m.type === "pdf" ? "PDF" : "Pasted text"} · ${relDate(m.createdAt)}</p>
    <div class="material-card-footer"><span class="ready-pill ${m.resources ? "" : "pending"}">${m.resources ? "Ready" : "Needs processing"}</span>
    ${m.resources ? "" : `<button class="text-button retry-material" type="button" data-retry-material="${safeAttr(m.id)}">Retry</button>`}<span>→</span></div></article>`;

  const empty = '<div class="material-empty">No study materials yet. Add a PDF or paste text to begin.</div>';
  $("recentMaterials").innerHTML = sorted.length ? sorted.slice(0, 3).map(card).join("") : empty;
  $("allMaterials").innerHTML = sorted.length ? sorted.map(card).join("") : empty;
}

// Saves data, updates counters, and fills all material dropdown menus
function refreshAll() {
  save(CFG.keys.mats, materials);
  updateStats();
  renderMaterials();
  ["flashcardMaterial", "notesMaterial", "importantQuestionsMaterial", "chatMaterial"].forEach((id) => {
    const sel = $(id);
    sel.disabled = !materials.length;
    sel.innerHTML = materials.length ? materials.map((m) => `<option value="${safeAttr(m.id)}">${safeHtml(m.name)}</option>`).join("") : '<option value="">No materials</option>';
    if (materials.length) sel.value = activeMat().id;
  });
}

// Uses PDF.js library to read text page-by-page from an uploaded PDF file
async function readPdf(file) {
  if (file.size > CFG.pdf.maxBytes) throw new Error("Please choose a PDF smaller than 10 MB.");
  const pdfJs = await import(CFG.pdf.lib);
  pdfJs.GlobalWorkerOptions.workerSrc = CFG.pdf.worker;
  const pdf = await pdfJs.getDocument({ data: await file.arrayBuffer() }).promise;
  const pages = [];
  for (let i = 1; i <= Math.min(pdf.numPages, CFG.pdf.maxPages); i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map((item) => item.str).join(" "));
  }
  return pages.join("\n").replace(/\s+/g, " ").trim();
}

// Sends extracted text to our backend API (/api/generate-learning-resources) to get AI notes & flashcards
async function processUpload() {
  const title = uploadTab === "pdf" ? (pdfName.replace(/\.pdf$/i, "") || "Untitled PDF") : ($("textTitle").value.trim() || "Pasted study material");
  const text = uploadTab === "pdf" ? pdfText : $("pastedText").value.trim();
  if (!text) return ($("modalStatus").textContent = "Please add study material first.");

  const btn = $("processMaterial"), status = $("modalStatus");
  btn.disabled = true; btn.textContent = "Processing..."; status.textContent = "Organising your material...";

  const mat = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name: title, type: uploadTab, text: text.slice(0, CFG.pdf.maxChars), createdAt: Date.now(), resources: null };
  materials.unshift(mat);
  activeId = mat.id;
  refreshAll();

  try {
    await generateMaterialResources(mat);
    $("uploadModal").classList.remove("open");
    $("uploadModal").setAttribute("aria-hidden", "true");
    toast("Learning resources are ready.");
    setView("notes");
  } catch (err) {
    status.textContent = err.message;
    mat.resources = null;
    refreshAll();
  } finally {
    btn.disabled = false; btn.textContent = "Process material";
  }
}

async function generateMaterialResources(mat) {
  const data = await apiRequest(CFG.api.gen, { title: mat.name, text: mat.text });
  mat.resources = data.resources;
  localStorage.setItem(CFG.keys.api, String(Number(localStorage.getItem(CFG.keys.api) || 0) + 1));
  refreshAll();
}

// ==========================================
// 6. FLASHCARDS, NOTES & AI CHAT
// ==========================================
// Displays the current flashcard (Question or Answer) and updates the progress circle
function renderFlashcards() {
  const cards = activeMat()?.resources?.flashcards || [];
  if (!cards.length) {
    $("flashcardText").textContent = "Add study material to generate flashcards.";
    $("flashcardTag").textContent = "Flashcard";
    $("flashcardCounter").textContent = "0 / 0";
    $("progressPercent").textContent = "0%";
    document.querySelector(".progress-ring").style.setProperty("--progress", "0%");
    return;
  }
  if (cardIndex >= cards.length) cardIndex = 0;
  $("flashcard").classList.toggle("answer", showAnswer);
  $("flashcardTag").textContent = showAnswer ? "Answer" : "Question";
  $("flashcardText").textContent = showAnswer ? cards[cardIndex].answer : cards[cardIndex].question;
  $("flashcardCounter").textContent = `${cardIndex + 1} / ${cards.length}`;
  const pct = Math.round(((cardIndex + 1) / cards.length) * 100) + "%";
  $("progressPercent").textContent = pct;
  document.querySelector(".progress-ring").style.setProperty("--progress", pct);
}

// Moves forward (+1) or backward (-1) through flashcards
function moveCard(step) {
  const cards = activeMat()?.resources?.flashcards || [];
  if (!cards.length) return;
  cardIndex = (cardIndex + step + cards.length) % cards.length;
  showAnswer = false;
  renderFlashcards();
}

// Displays Smart Notes, Summary, Key Points, or Questions based on selected tab
function renderNotes() {
  const r = activeMat()?.resources;
  if (!r) return ($("notesContent").innerHTML = "<h3>No generated notes yet</h3><p>Upload or paste study material first.</p>");
  if (noteTab === "smartNotes") $("notesContent").innerHTML = `<h3>Smart notes</h3><p>${safeHtml(r.smartNotes || "No smart notes available.")}</p>`;
  else if (noteTab === "summary") $("notesContent").innerHTML = `<h3>Topic summary</h3><p>${safeHtml(r.summary || "No summary available.")}</p>`;
  else if (noteTab === "keyPoints") $("notesContent").innerHTML = `<h3>Key points</h3><ul>${(r.keyPoints || []).map((p) => `<li>${safeHtml(p)}</li>`).join("")}</ul>`;
  else $("notesContent").innerHTML = `<h3>Important questions</h3><ol>${(r.importantQuestions || []).map((q) => `<li>${safeHtml(q)}</li>`).join("")}</ol>`;
}

function renderQuestions() {
  const qs = activeMat()?.resources?.importantQuestions || [];
  $("importantQuestionsContent").innerHTML = qs.length
    ? `<h3>Important questions</h3><ol>${qs.map((q) => `<li>${safeHtml(q)}</li>`).join("")}</ol>`
    : "<h3>No questions yet</h3><p>Add study material to generate important questions.</p>";
}

// Renders chat bubbles or starter suggestion buttons if chat is empty
function renderChat() {
  const msgs = activeMat() ? (chats[activeMat().id] || []) : [];
  const box = $("chatMessages");
  if (!msgs.length) {
    box.innerHTML = `<div class="chat-empty"><span class="ai-orb"><img src="icons/ai_chat.png" alt=""></span><h3>Ask about your study material</h3><p>Get a clear answer in plain language.</p><div class="suggestion-grid"><button data-question="Explain the main idea in simple words">Explain the main idea</button><button data-question="What are the most important points?">Important points</button><button data-question="Create a short revision summary">Create a summary</button></div></div>`;
    return;
  }
  box.innerHTML = msgs.map((m) => `<div class="message-row ${m.role}"><div class="message">${safeHtml(m.content).replace(/\n/g, "<br>")}</div></div>`).join("");
  box.scrollTop = box.scrollHeight;
}

// Sends user question + study text to backend (/api/chat) and appends AI reply
async function sendChat(preset) {
  const mat = activeMat();
  if (!mat) return toast("Add study material before starting a chat.");
  const q = preset || $("chatInput").value.trim();
  if (!q) return;

  const list = chats[mat.id] || [];
  list.push({ role: "user", content: q });
  chats[mat.id] = list;
  save(CFG.keys.chats, chats);
  $("chatInput").value = "";
  renderChat();

  const btn = document.querySelector(".send-button");
  btn.disabled = true;
  try {
    const data = await apiRequest(CFG.api.chat, { text: mat.text, question: q, history: list.slice(-5) });
    localStorage.setItem(CFG.keys.api, String(Number(localStorage.getItem(CFG.keys.api) || 0) + 1));
    list.push({ role: "assistant", content: data.answer });
    save(CFG.keys.chats, chats);
    renderChat(); updateStats();
  } catch (err) {
    toast(err.message);
    list.pop();
    save(CFG.keys.chats, chats);
    renderChat();
  } finally { btn.disabled = false; }
}

function renderPracticeQuestion() {
  const question = practiceQuestions[practiceIndex];
  const options = $("practiceOptions");
  options.replaceChildren();
  $("practiceFeedback").hidden = true;
  $("practiceFeedback").textContent = "";
  $("practiceAnswer").hidden = true;
  $("practiceAnswer").value = "";
  $("submitPracticeAnswer").hidden = false;
  $("submitPracticeAnswer").disabled = true;
  $("nextPracticeQuestion").hidden = true;
  $("startPractice").hidden = true;
  practiceChoice = "";
  practiceEvaluated = false;
  $("practiceProgress").textContent = `Question ${practiceIndex + 1} of ${practiceQuestions.length}`;
  $("practiceQuestion").textContent = question.question;

  if (question.type === "multiple-choice") {
    question.options.forEach((option, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "practice-option";
      button.textContent = option;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        practiceChoice = option;
        options.querySelectorAll(".practice-option").forEach((item) => {
          const selected = item === button;
          item.classList.toggle("selected", selected);
          item.setAttribute("aria-pressed", String(selected));
        });
        $("submitPracticeAnswer").disabled = false;
      });
      options.appendChild(button);
    });
  } else {
    $("practiceAnswer").hidden = false;
    $("submitPracticeAnswer").disabled = true;
  }
}

async function startPractice() {
  const mat = activeMat();
  if (!mat) return toast("Add study material before starting practice.");
  const button = $("startPractice");
  button.disabled = true;
  $("practiceStatus").textContent = "Creating questions from your study material...";
  try {
    const data = await apiRequest(CFG.api.practiceQuestions, { text: mat.text });
    practiceQuestions = data.questions;
    practiceIndex = 0;
    $("practiceStatus").textContent = "Answer each question, then review the explanation.";
    button.textContent = "New question set";
    renderPracticeQuestion();
    localStorage.setItem(CFG.keys.api, String(Number(localStorage.getItem(CFG.keys.api) || 0) + 1));
    updateStats();
  } catch (error) {
    $("practiceStatus").textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function submitPracticeAnswer() {
  const question = practiceQuestions[practiceIndex];
  const mat = activeMat();
  if (!question || !mat || practiceEvaluated) return;
  const answer = question.type === "multiple-choice" ? practiceChoice : $("practiceAnswer").value.trim();
  if (!answer) return;

  const button = $("submitPracticeAnswer");
  button.disabled = true;
  $("practiceStatus").textContent = "Checking your answer...";
  try {
    const result = await apiRequest(CFG.api.practiceAnswer, {
      text: mat.text,
      question: question.question,
      studentAnswer: answer,
      correctAnswer: question.answer
    });
    practiceEvaluated = true;
    $("practiceFeedback").hidden = false;
    $("practiceFeedback").replaceChildren();
    const heading = document.createElement("strong");
    heading.textContent = result.result.charAt(0).toUpperCase() + result.result.slice(1);
    const explanation = document.createElement("p");
    explanation.textContent = result.explanation;
    const correct = document.createElement("p");
    correct.textContent = "Answer: " + result.correctAnswer;
    $("practiceFeedback").append(heading, explanation, correct);
    $("practiceStatus").textContent = "Answer checked.";
    $("nextPracticeQuestion").hidden = false;
    $("nextPracticeQuestion").textContent = practiceIndex === practiceQuestions.length - 1 ? "Finish practice" : "Next question";
    localStorage.setItem(CFG.keys.api, String(Number(localStorage.getItem(CFG.keys.api) || 0) + 1));
    updateStats();
  } catch (error) {
    $("practiceStatus").textContent = error.message;
    button.disabled = false;
  }
}

function nextPracticeQuestion() {
  if (practiceIndex + 1 >= practiceQuestions.length) {
    practiceQuestions = [];
    practiceIndex = 0;
    $("practiceQuestion").textContent = "";
    $("practiceOptions").replaceChildren();
    $("practiceAnswer").hidden = true;
    $("practiceFeedback").hidden = true;
    $("practiceProgress").textContent = "Complete";
    $("practiceStatus").textContent = "Practice set complete. Start a new set whenever you're ready.";
    $("submitPracticeAnswer").hidden = true;
    $("nextPracticeQuestion").hidden = true;
    $("startPractice").hidden = false;
    return;
  }
  practiceIndex += 1;
  renderPracticeQuestion();
  $("practiceStatus").textContent = "Choose or type your answer.";
}

function setChatMode(mode) {
  const isPractice = mode === "practice";
  $("chatPanel").hidden = isPractice;
  $("practicePanel").hidden = !isPractice;
  $("chatLayout").classList.toggle("practice-active", isPractice);
}

// ==========================================
// 7. FOCUS TIMER (Pomodoro Logic)
// ==========================================
// Updates the MM:SS clock text, SVG circle progress, and completed session stats
function renderTimer() {
  const mins = String(Math.floor(timer.remaining / 60)).padStart(2, "0");
  const secs = String(timer.remaining % 60).padStart(2, "0");
  $("timerDisplay").textContent = `${mins}:${secs}`;

  const circ = 2 * Math.PI * CFG.timer.radius;
  const pct = timer.duration > 0 ? (timer.duration * 60 - timer.remaining) / (timer.duration * 60) : 0;
  $("timerProgress").style.strokeDasharray = String(circ);
  $("timerProgress").style.strokeDashoffset = String(circ * pct);
  $("timerModeLabel").textContent = timer.mode === "short" ? "SHORT BREAK" : timer.mode === "long" ? "LONG BREAK" : "FOCUS SESSION";

  if (document.activeElement !== $("focusDuration")) $("focusDuration").value = focusMins;
  $("startTimer").disabled = timer.running || timer.remaining === 0;
  $("pauseTimer").disabled = !timer.running;
  $("startTimer").textContent = timer.mode === "focus" ? "Start focus" : "Start break";
  document.querySelectorAll("[data-timer-mode]").forEach((b) => {
    const on = b.dataset.timerMode === timer.mode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  $("focusSessionCount").textContent = Number(load(CFG.keys.sessions, 0)) || 0;
  $("focusMinutesCount").textContent = Number(load(CFG.keys.totalMins, 0)) || 0;
}

function setTimerMode(mode) {
  clearInterval(timerLoop); timerLoop = null;
  timer = { mode, duration: modeMins(mode), remaining: modeMins(mode) * 60, running: false, endAt: 0 };
  $("timerStatus").textContent = mode === "focus" ? "Ready when you are." : "Take a moment to recharge.";
  save(CFG.keys.timer, timer); renderTimer();
}

// Runs every second using Date.now() so the timer stays accurate even if the browser tab sleeps
function tickTimer() {
  timer.remaining = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
  if (timer.remaining > 0) return renderTimer();

  clearInterval(timerLoop); timerLoop = null;
  timer.running = false; timer.endAt = 0;
  if (timer.mode === "focus") {
    save(CFG.keys.sessions, (Number(load(CFG.keys.sessions, 0)) || 0) + 1);
    save(CFG.keys.totalMins, (Number(load(CFG.keys.totalMins, 0)) || 0) + timer.duration);
    $("timerStatus").textContent = "Focus session complete. Take a short break.";
    toast("Focus session complete. Nice work!");
  } else {
    $("timerStatus").textContent = "Break complete. Ready to focus again?";
    toast("Break complete. You're ready for another session.");
  }
  save(CFG.keys.timer, timer); renderTimer();
}

function startTimer() {
  if (timer.running || timer.remaining === 0) return;
  timer.running = true;
  timer.endAt = Date.now() + timer.remaining * 1000;
  $("timerStatus").textContent = timer.mode === "focus" ? "You're doing great. Stay with it." : "Enjoy your well-earned pause.";
  save(CFG.keys.timer, timer); renderTimer();
  timerLoop = setInterval(tickTimer, 1000);
}

function pauseTimer() {
  if (!timer.running) return;
  timer.remaining = Math.max(0, Math.ceil((timer.endAt - Date.now()) / 1000));
  if (timer.remaining === 0) return tickTimer();
  clearInterval(timerLoop); timerLoop = null;
  timer.running = false; timer.endAt = 0;
  $("timerStatus").textContent = "Paused. Pick it up when you're ready.";
  save(CFG.keys.timer, timer); renderTimer();
}

function toggleFocusMode(state) {
  focusMode = state;
  document.body.classList.toggle("focus-active", state);
  $("focusModeButton").setAttribute("aria-pressed", String(state));
  $("focusModeButton").textContent = state ? "Exit focus mode" : "Enter focus mode";
}

// ==========================================
// 8. BUTTON CLICKS & APP STARTUP
// ==========================================
// Connects all buttons, dropdowns, forms, and keyboard shortcuts
document.querySelectorAll(".nav-item[data-view]").forEach((el) => el.addEventListener("click", () => setView(el.dataset.view)));
document.querySelectorAll("[data-go]").forEach((el) => el.addEventListener("click", () => setView(el.dataset.go)));
$("profileButton").addEventListener("click", () => setView("settings"));
$("menuButton").addEventListener("click", () => $("sidebar").classList.toggle("open"));
$("themeButton").addEventListener("click", () => {
  SBTheme.set(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark");
  document.querySelectorAll(".theme-option").forEach((button) => {
    button.classList.toggle("active", SBTheme.getPreference() === button.dataset.themeChoice);
  });
});

// Upload modal & PDF drag-drop events
["openUpload", "openUpload2"].forEach((id) => $(id).addEventListener("click", () => { $("uploadModal").classList.add("open"); $("uploadModal").setAttribute("aria-hidden", "false"); }));
["closeUpload", "cancelUpload"].forEach((id) => $(id).addEventListener("click", () => { $("uploadModal").classList.remove("open"); $("uploadModal").setAttribute("aria-hidden", "true"); }));
$("uploadModal").addEventListener("click", (e) => { if (e.target === e.currentTarget) { $("uploadModal").classList.remove("open"); $("uploadModal").setAttribute("aria-hidden", "true"); } });
document.querySelectorAll(".upload-tab").forEach((t) => t.addEventListener("click", () => {
  uploadTab = t.dataset.uploadTab;
  document.querySelectorAll(".upload-tab").forEach((x) => x.classList.toggle("active", x === t));
  document.querySelectorAll(".upload-pane").forEach((p) => p.classList.remove("active"));
  $(uploadTab === "pdf" ? "pdfPane" : "textPane").classList.add("active");
  $("processMaterial").disabled = true;
}));

async function handlePdfFile(file) {
  if (!file) return;
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return ($("modalStatus").textContent = "Please choose a PDF file.");
  $("modalStatus").textContent = "Reading PDF..."; $("processMaterial").disabled = true;
  try {
    pdfName = file.name; pdfText = await readPdf(file);
    if (!pdfText) throw new Error("No readable text was found in this PDF.");
    $("fileName").textContent = file.name;
    $("modalStatus").textContent = `PDF ready: ${pdfText.length} characters extracted.`;
    $("processMaterial").disabled = false;
  } catch (err) { $("modalStatus").textContent = err.message; pdfText = pdfName = ""; }
}
$("pdfInput").addEventListener("change", () => handlePdfFile($("pdfInput").files[0]));
["dragenter", "dragover"].forEach((ev) => $("dropZone").addEventListener(ev, (e) => { e.preventDefault(); $("dropZone").classList.add("drag"); }));
["dragleave", "drop"].forEach((ev) => $("dropZone").addEventListener(ev, (e) => { e.preventDefault(); $("dropZone").classList.remove("drag"); }));
$("dropZone").addEventListener("drop", (e) => handlePdfFile(e.dataTransfer.files[0]));
["textTitle", "pastedText"].forEach((id) => $(id).addEventListener("input", () => ($("processMaterial").disabled = !$("pastedText").value.trim())));
$("processMaterial").addEventListener("click", processUpload);

// Flashcard, Notes & Chat events
$("flashcard").addEventListener("click", () => { if (activeMat()?.resources?.flashcards) { showAnswer = !showAnswer; renderFlashcards(); } });
$("previousCard").addEventListener("click", () => moveCard(-1));
$("nextCard").addEventListener("click", () => moveCard(1));
$("knownCard").addEventListener("click", () => { moveCard(1); toast("Marked for progress"); });
$("reviewCard").addEventListener("click", () => { moveCard(1); toast("Added to review"); });

["flashcardMaterial", "notesMaterial", "importantQuestionsMaterial", "chatMaterial"].forEach((id) => $(id).addEventListener("change", (e) => {
  activeId = e.target.value; cardIndex = 0; showAnswer = false;
  if (id === "flashcardMaterial") renderFlashcards();
  if (id === "notesMaterial") renderNotes();
  if (id === "importantQuestionsMaterial") renderQuestions();
  if (id === "chatMaterial") {
    practiceQuestions = [];
    $("practiceQuestion").textContent = "";
    $("practiceOptions").replaceChildren();
    $("practiceProgress").textContent = "Not started";
    $("practiceStatus").textContent = "Choose your study material, then start a practice set.";
    $("startPractice").hidden = false;
    $("practiceAnswer").value = "";
    $("practiceAnswer").hidden = true;
    $("practiceFeedback").hidden = true;
    $("submitPracticeAnswer").hidden = true;
    $("nextPracticeQuestion").hidden = true;
    renderChat();
  }
}));

document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => {
  noteTab = t.dataset.noteTab;
  document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
  t.classList.add("active"); renderNotes();
}));

$("chatForm").addEventListener("submit", (e) => { e.preventDefault(); sendChat(); });
$("chatMessages").addEventListener("click", (e) => { const b = e.target.closest("[data-question]"); if (b) sendChat(b.dataset.question); });
$("newChat").addEventListener("click", () => { if (activeMat()) { chats[activeMat().id] = []; save(CFG.keys.chats, chats); renderChat(); updateStats(); } });
$("practiceModeButton").addEventListener("click", () => setChatMode("practice"));
$("chatModeButton").addEventListener("click", () => setChatMode("chat"));
$("startPractice").addEventListener("click", startPractice);
$("submitPracticeAnswer").addEventListener("click", submitPracticeAnswer);
$("practiceAnswer").addEventListener("input", () => {
  $("submitPracticeAnswer").disabled = !$("practiceAnswer").value.trim();
});
$("nextPracticeQuestion").addEventListener("click", nextPracticeQuestion);

// Timer & Settings events
document.querySelectorAll("[data-timer-mode]").forEach((b) => b.addEventListener("click", () => setTimerMode(b.dataset.timerMode)));
$("startTimer").addEventListener("click", startTimer);
$("pauseTimer").addEventListener("click", pauseTimer);
$("resetTimer").addEventListener("click", () => { setTimerMode(timer.mode); $("timerStatus").textContent = "Timer reset. Ready when you are."; });
$("focusDuration").addEventListener("input", () => { $("durationError").textContent = ""; $("focusDuration").classList.remove("invalid"); });
$("timerDurationForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const raw = $("focusDuration").value.trim(), mins = Number(raw);
  const err = !raw ? "Enter a focus length." : !Number.isInteger(mins) ? "Use a whole number of minutes." : (mins < CFG.timer.min || mins > CFG.timer.max) ? `Choose between ${CFG.timer.min} and ${CFG.timer.max} minutes.` : "";
  $("durationError").textContent = err;
  $("focusDuration").classList.toggle("invalid", Boolean(err));
  if (err) return;
  focusMins = mins; save(CFG.keys.mins, focusMins); setTimerMode("focus");
  $("timerStatus").textContent = `Focus length set to ${mins} minutes.`;
});

$("focusModeButton").addEventListener("click", () => toggleFocusMode(!focusMode));
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && focusMode) toggleFocusMode(false); });
document.querySelectorAll(".theme-option").forEach((b) => {
  b.classList.toggle("active", SBTheme.getPreference() === b.dataset.themeChoice);
  b.addEventListener("click", () => {
    SBTheme.set(b.dataset.themeChoice);
    document.querySelectorAll(".theme-option").forEach((option) => {
      option.classList.toggle("active", SBTheme.getPreference() === option.dataset.themeChoice);
    });
  });
});
$("rememberApiKey").checked = SBApi.isRemembered();

function updateApiStatus(message, state) {
  $("apiStatusText").textContent = message;
  $("apiStatusDot").className = state || "";
}

async function checkGeminiKey(key) {
  const data = await apiRequest(CFG.api.test, {}, key);
  return data.connected;
}

["saveApiKey", "testApiKey"].forEach((id) => $(id).addEventListener("click", async () => {
  const key = $("geminiApiKey").value.trim() || SBApi.getKey();
  if (!key) {
    updateApiStatus("Enter a Gemini API key to continue.", "error");
    $("geminiApiKey").focus();
    return;
  }
  $("saveApiKey").disabled = true;
  $("testApiKey").disabled = true;
  updateApiStatus("Testing the Gemini connection...", "");
  try {
    await checkGeminiKey(key);
    if (id === "saveApiKey") {
      SBApi.saveKey(key, $("rememberApiKey").checked);
      $("geminiApiKey").value = "";
    }
    updateApiStatus(id === "saveApiKey" ? "Connection verified. API key saved for this browser." : "Gemini connection verified.", "ok");
  } catch (error) {
    updateApiStatus(error.message, "error");
  } finally {
    $("saveApiKey").disabled = false;
    $("testApiKey").disabled = false;
  }
}));

$("toggleApiKey").addEventListener("click", () => {
  const input = $("geminiApiKey");
  const reveal = input.type === "password";
  input.type = reveal ? "text" : "password";
  $("toggleApiKey").textContent = reveal ? "Hide" : "Show";
  $("toggleApiKey").setAttribute("aria-pressed", String(reveal));
});

$("clearApiKey").addEventListener("click", () => {
  try {
    SBApi.clearKey();
    $("geminiApiKey").value = "";
    $("rememberApiKey").checked = false;
    updateApiStatus("Saved Gemini API key cleared from this browser.", "");
  } catch (error) {
    updateApiStatus(error.message, "error");
  }
});
$("clearData").addEventListener("click", () => {
  if (!confirm("Delete all materials and chats? This cannot be undone.")) return;
  materials = []; chats = {}; activeId = null;
  [CFG.keys.mats, CFG.keys.chats, CFG.keys.api].forEach((k) => localStorage.removeItem(k));
  refreshAll(); renderChat(); toast("All study data deleted.");
});
document.addEventListener("click", async (e) => {
  const retry = e.target.closest("[data-retry-material]");
  if (retry) {
    e.stopPropagation();
    const mat = materials.find((item) => item.id === retry.dataset.retryMaterial);
    if (!mat) return;
    retry.disabled = true;
    retry.textContent = "Retrying...";
    try {
      await generateMaterialResources(mat);
      toast("Learning resources are ready.");
      setView("notes");
    } catch (error) {
      retry.disabled = false;
      retry.textContent = "Retry";
      toast(error.message);
    }
    return;
  }
  const card = e.target.closest(".material-card");
  if (card) { activeId = card.dataset.materialId; setView("notes"); }
});

// Check if Gemini backend is connected & launch the app
fetch(CFG.api.status, { cache: "no-store" }).then((r) => {
  if (!r.ok) throw new Error("Server status request failed.");
  return r.json();
}).then((s) => {
  updateApiStatus(
    SBApi.getKey() ? `Key saved in this browser · ${s.model || "Gemini"}` : `Add your Gemini API key · ${s.model || "Gemini"}`,
    ""
  );
}).catch(() => updateApiStatus("Server unavailable. Start the SchoolBook server and reload.", "error"));

refreshAll();
const hashView = location.hash.slice(1);
setView(CFG.views[hashView] ? hashView : "dashboard");
if (hashView === "features" || hashView === "about") {
  requestAnimationFrame(() => $(hashView)?.scrollIntoView());
}
if (timer.running) {
  if (timer.remaining === 0) tickTimer();
  else { $("timerStatus").textContent = timer.mode === "focus" ? "You're doing great. Stay with it." : "Enjoy your well-earned pause."; timerLoop = setInterval(tickTimer, 1000); }
} else renderTimer();