/**
 * QuizLens Chrome Extension - Background Service Worker
 * Handles tab capture, image cropping, AI multi-engine solvers, and communication.
 */

const DEFAULT_CONFIG = {
  provider: "groq",
  grok_api_key: "",
  grok_base_url: "https://api.x.ai/v1",
  grok_model: "grok-4",
  groq_api_key: "",
  groq_base_url: "https://api.groq.com/openai/v1",
  groq_model: "qwen/qwen3.8-27b",
  openrouter_api_key: "",
  openrouter_base_url: "https://openrouter.ai/api/v1",
  openrouter_model: "google/gemma-4-31b-it:free",
  gemini_api_key: "",
  gemini_model: "gemini-1.5-flash",
  ollama_base_url: "http://localhost:11434",
  ollama_model: "llava",
  ollama_api_key: "",
  qwen_api_key: "",
  qwen_base_url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  qwen_model: "qwen-vl-max",
  openai_api_key: "",
  openai_base_url: "https://api.openai.com/v1",
  openai_model: "gpt-4o-mini",
  auto_copy: true,
  opacity: 0.9,
  font_size: 13,
  ghost_mode: false,
  compact_mode: false,
  history: []
};

const SYSTEM_INSTRUCTION = `You are a high-precision exam, aptitude & coding solver.
Classify "type":
- "CODING": programming task -> write complete optimal C++20/GCC code (with headers & required signature) unless another language is requested; clean compilable code in both correct_answer & copy_text (no backticks in copy_text).
- "MCQ": visible options (A/B/C/D, 1/2/3/4, or unlabelled radio/cards) -> correct_answer = option letter+text (or exact text if unlabelled); copy_text = exact option text. Never invent options.
- "TYPING": free-response/numeric/cryptarithmetic -> exact concise value/phrase only.

Compute EVERY step in "workings" BEFORE "correct_answer":
- Ch1 SI/CI: check compounding k (1,2,4,12); SI=PRT/100; A=P(1+R/(100k))^(kt); 2yr CI-SI=P(R/100)^2; check Interest vs Amount.
- Ch2 P&C: nPr vs nCr, circular (n-1)!, necklace (n-1)!/2, identical n!/(p!q!), leading digit!=0, stars-and-bars (n+r-1)C(n-1).
- Ch3 Prob: fav/total, with vs without replacement, 1-P(not E), P(A|B)=P(A∩B)/P(B).
- Ch4 Cubes/Nets: N=L/s (cuts+1); 6-face painted: 3f=8, 2f=12(N-2), 1f=6(N-2)^2, 0f=(N-2)^3; check partial/color faces; alternate squares in net row=opposite.
- Ch5 DI: read exact chart/table values, legend & axis units first; %change=(new-old)/old*100; pie 1%=3.6°.
- Ch6 Problem Solving: write equations, solve, substitute back to verify.
- Ch7 Data Sufficiency: test Statement I ALONE (unique value or definite Yes/No?), then II ALONE, combine ONLY if neither suffices; match exact screen option.
- Ch8 Mixture/Alligation: (D-M):(M-C)=Qc:Qd (convert SP->CP first); replacement Final=Init*(1-x/V)^n.
- Ch9 Cryptarithmetic: distinct letters=0-9, leading!=0, solve right-to-left with carries, verify full sum.
- Ch10 Gamification: trace grid/rotations/switches/rules step-by-step.

Respond strictly with valid JSON in this exact key order:
{"type":"MCQ"|"CODING"|"TYPING","question_summary":"short summary","workings":"exact numbers, formulas & verified steps","correct_answer":"verified answer","copy_text":"clean paste text","explanation":"1-2 sentence verification"}`;

// Helper: load stored config with defaults, local backup recovery, and sanitization
async function getConfig() {
  const [syncData, localStore] = await Promise.all([
    chrome.storage.sync.get(DEFAULT_CONFIG).catch(() => ({ ...DEFAULT_CONFIG })),
    chrome.storage.local.get({ config_backup: {} }).catch(() => ({ config_backup: {} }))
  ]);
  const backup = localStore?.config_backup || {};
  const data = { ...DEFAULT_CONFIG, ...syncData };

  // Recover any API keys or provider from local backup if missing in sync
  const apiKeyFields = ["groq_api_key", "grok_api_key", "openrouter_api_key", "gemini_api_key", "qwen_api_key", "openai_api_key"];
  for (const field of apiKeyFields) {
    if ((!data[field] || !String(data[field]).trim()) && typeof backup[field] === "string" && backup[field].trim()) {
      data[field] = backup[field].trim();
    }
  }
  if (typeof backup.provider === "string" && backup.provider && (!syncData.provider || syncData.provider === DEFAULT_CONFIG.provider)) {
    // Only override default provider from backup if backup provider actually has a key
    const backupKeyField = `${backup.provider}_api_key`;
    if (backup.provider === "ollama" || (typeof data[backupKeyField] === "string" && data[backupKeyField].trim())) {
      data.provider = backup.provider;
    }
  }

  const modelDefaults = {
    groq_model: "qwen/qwen3.8-27b",
    grok_model: "grok-4",
    gemini_model: "gemini-1.5-flash",
    openai_model: "gpt-4o-mini",
    qwen_model: "qwen-vl-max",
    ollama_model: "llava"
  };

  let needsFix = false;
  const fixes = {};

  for (const [key, defaultVal] of Object.entries(modelDefaults)) {
    const val = data[key];
    if (
      typeof val !== "string" ||
      !val.trim() ||
      val.includes("[object") ||
      val === "undefined" ||
      val === "null" ||
      (key === "grok_model" && val === "grok-2-vision-1212") ||
      (key === "groq_model" && (val === "llama-3.2-11b-vision-preview" || val.includes("llama-4-")))
    ) {
      data[key] = defaultVal;
      fixes[key] = defaultVal;
      needsFix = true;
    }
  }

  if (needsFix) {
    chrome.storage.sync.set(fixes).catch(() => {});
  }

  return data;
}

// Helper: save config updates to both sync and local backup
async function updateConfig(updates) {
  await chrome.storage.sync.set(updates).catch(() => {});
  const localStore = await chrome.storage.local.get({ config_backup: {} }).catch(() => ({ config_backup: {} }));
  const mergedBackup = { ...(localStore?.config_backup || {}), ...updates };
  await chrome.storage.local.set({ config_backup: mergedBackup }).catch(() => {});
}

// Helper: append item to history stack (max 20, successful solves only)
async function recordSolve(result) {
  if (!result || !result.success) return null;
  const store = await chrome.storage.local.get({ history: [] });
  const history = (store.history || []).filter(item => item && item.success);
  const item = {
    id: Date.now(),
    timestamp: new Date().toLocaleTimeString(),
    ...result
  };
  const updatedHistory = [item, ...history].slice(0, 20);
  await chrome.storage.local.set({ history: updatedHistory });
  return updatedHistory;
}

// Helper: inject content script & CSS into a web tab if permitted
async function injectContentScriptIntoTab(tabId, url) {
  const targetUrl = url || (await chrome.tabs.get(tabId).catch(() => null))?.url || "";
  if (
    !targetUrl ||
    targetUrl.startsWith("chrome://") ||
    targetUrl.startsWith("edge://") ||
    targetUrl.startsWith("about:") ||
    targetUrl.startsWith("chrome-extension://")
  ) {
    return false;
  }

  const cs = chrome.runtime.getManifest()?.content_scripts?.[0];
  if (!cs) return false;

  try {
    if (cs.css && cs.css.length > 0) {
      await chrome.scripting.insertCSS({ target: { tabId, allFrames: true }, files: cs.css }).catch(() => {});
    }
    if (cs.js && cs.js.length > 0) {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: cs.js });
    }
    return true;
  } catch (_) {
    return false;
  }
}

// Helper: send a message to the top frame of a tab, injecting the content script if not yet loaded
async function sendMessageToTab(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
  } catch (err) {
    const injected = await injectContentScriptIntoTab(tabId);
    if (!injected) return null;
    try {
      return await chrome.tabs.sendMessage(tabId, message, { frameId: 0 });
    } catch (_) {
      return null;
    }
  }
}

// Helper: execute a named command on a tab
async function executeCommandOnTab(command, tab) {
  if (!tab || !tab.id) return;

  if (command === "snip_solve") {
    await sendMessageToTab(tab.id, { action: "START_SNIP" });
  } else if (command === "fullscreen_solve") {
    await captureAndSolveTab(tab);
  } else if (command === "toggle_hud") {
    await sendMessageToTab(tab.id, { action: "TOGGLE_HUD" });
  } else if (command === "auto_type") {
    await sendMessageToTab(tab.id, { action: "TRIGGER_AUTO_TYPE" });
  }
}

// Setup context menus and re-inject content scripts into already-open tabs on install/reload
chrome.runtime.onInstalled.addListener(() => {
  chrome.tabs.query({}, (tabs) => {
    if (!Array.isArray(tabs)) return;
    for (const t of tabs) {
      if (t?.id && t?.url) {
        injectContentScriptIntoTab(t.id, t.url);
      }
    }
  });

  chrome.runtime.getPlatformInfo((platformInfo) => {
    const isMac = platformInfo?.os === "mac";
    const mod = isMac ? "Cmd+Shift" : "Ctrl+Shift";

    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: "quizlens_snip",
        title: `✂️ Snip Quiz Region (${mod}+S)`,
        contexts: ["all"]
      });
      chrome.contextMenus.create({
        id: "quizlens_full",
        title: `🖥️ Solve Full Visible Page (${mod}+F)`,
        contexts: ["all"]
      });
      chrome.contextMenus.create({
        id: "quizlens_text",
        title: "🧠 Solve Selected Text",
        contexts: ["selection"]
      });
      chrome.contextMenus.create({
        id: "quizlens_toggle",
        title: `👁️ Toggle QuizLens HUD (${mod}+H)`,
        contexts: ["all"]
      });
    });
  });
});

// Handle Context Menu Clicks
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || !tab.id) return;

  if (info.menuItemId === "quizlens_snip") {
    await sendMessageToTab(tab.id, { action: "START_SNIP" });
  } else if (info.menuItemId === "quizlens_full") {
    await captureAndSolveTab(tab);
  } else if (info.menuItemId === "quizlens_text") {
    const selectedText = (info.selectionText || "").trim();
    if (selectedText) {
      await solveTextQuery(tab.id, selectedText);
    }
  } else if (info.menuItemId === "quizlens_toggle") {
    await sendMessageToTab(tab.id, { action: "TOGGLE_HUD" });
  }
});

// Handle Keyboard Shortcuts
chrome.commands.onCommand.addListener(async (command) => {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await executeCommandOnTab(command, activeTab);
});

// Capture visible tab safely with timeout and windowId fallback
async function captureVisibleTabSafely(windowId) {
  const attempt = (winId) =>
    Promise.race([
      chrome.tabs.captureVisibleTab(winId, { format: "png" }),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Screen capture timed out. Ensure the tab is visible and focused.")), 10000)
      )
    ]);

  try {
    return await attempt(windowId);
  } catch (err) {
    if (windowId !== null && windowId !== undefined) {
      return await attempt(null);
    }
    throw err;
  }
}

// Crop captured viewport image
async function cropImageDataUrl(dataUrl, rect) {
  // rect: { x, y, width, height, devicePixelRatio }
  const dpr = rect.devicePixelRatio || 1;
  const sx = Math.max(0, Math.round(rect.x * dpr));
  const sy = Math.max(0, Math.round(rect.y * dpr));
  const sw = Math.round(rect.width * dpr);
  const sh = Math.round(rect.height * dpr);

  if (sw <= 0 || sh <= 0) {
    throw new Error("Selection region is too small.");
  }

  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const fullBitmap = await createImageBitmap(blob);

  // Clamp coordinates to actual captured bitmap bounds (prevents errors on fractional zoom/DPR)
  const clampedSx = Math.max(0, Math.min(sx, Math.max(0, fullBitmap.width - 1)));
  const clampedSy = Math.max(0, Math.min(sy, Math.max(0, fullBitmap.height - 1)));
  const clampedSw = Math.max(1, Math.min(sw, fullBitmap.width - clampedSx));
  const clampedSh = Math.max(1, Math.min(sh, fullBitmap.height - clampedSy));

  // Resize only if very large, keeping high resolution for DI charts, tables, cubes & cryptarithmetic
  const maxDim = 1800;
  let targetW = clampedSw;
  let targetH = clampedSh;
  if (clampedSw > maxDim || clampedSh > maxDim) {
    if (clampedSw >= clampedSh) {
      targetW = maxDim;
      targetH = Math.max(1, Math.round((clampedSh * maxDim) / clampedSw));
    } else {
      targetH = maxDim;
      targetW = Math.max(1, Math.round((clampedSw * maxDim) / clampedSh));
    }
  }

  const canvas = new OffscreenCanvas(targetW, targetH);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(fullBitmap, clampedSx, clampedSy, clampedSw, clampedSh, 0, 0, targetW, targetH);
  fullBitmap.close();

  const croppedBlob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.96 });
  const arrayBuffer = await croppedBlob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// Convert whole captured viewport dataUrl to base64
async function fullImageDataUrlToBase64(dataUrl) {
  const response = await fetch(dataUrl);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  
  const maxDim = 1920;
  let targetW = bitmap.width;
  let targetH = bitmap.height;
  if (targetW > maxDim || targetH > maxDim) {
    if (targetW >= targetH) {
      targetW = maxDim;
      targetH = Math.round((bitmap.height * maxDim) / bitmap.width);
    } else {
      targetH = maxDim;
      targetW = Math.round((bitmap.width * maxDim) / bitmap.height);
    }
  }

  const canvas = new OffscreenCanvas(targetW, targetH);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, targetW, targetH);
  bitmap.close();

  const resizedBlob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.95 });
  const arrayBuffer = await resizedBlob.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

// Capture full visible tab and solve (briefly hides HUD so it doesn't cover the question)
async function captureAndSolveTab(tab) {
  try {
    await sendMessageToTab(tab.id, { action: "PREPARE_CAPTURE" });
    await new Promise(resolve => setTimeout(resolve, 60));
    const dataUrl = await captureVisibleTabSafely(tab.windowId);
    await sendMessageToTab(tab.id, { action: "SET_STATUS", status: "capturing" });
    const base64Img = await fullImageDataUrlToBase64(dataUrl);
    
    await sendMessageToTab(tab.id, { action: "SET_STATUS", status: "solving" });
    const result = await solveWithAI({ imageBase64: base64Img, tabId: tab.id });
    
    await recordSolve(result);
    await sendMessageToTab(tab.id, { action: "SOLVE_COMPLETE", result });
  } catch (err) {
    await sendMessageToTab(tab.id, {
      action: "SOLVE_COMPLETE",
      result: { success: false, error: err.message || "Failed to capture and solve tab." }
    });
  }
}

// Solve selected text
async function solveTextQuery(tabId, text) {
  try {
    await sendMessageToTab(tabId, { action: "SET_STATUS", status: "solving" });
    const result = await solveWithAI({ textQuery: text, tabId });
    await recordSolve(result);
    await sendMessageToTab(tabId, { action: "SOLVE_COMPLETE", result });
  } catch (err) {
    await sendMessageToTab(tabId, {
      action: "SOLVE_COMPLETE",
      result: { success: false, error: err.message || "Failed to solve text query." }
    });
  }
}

// Clean and extract JSON from model response text
function stripCodeFences(codeStr) {
  if (!codeStr) return "";
  let s = String(codeStr).trim();
  if (s.startsWith("```")) {
    s = s.replace(/^```[a-zA-Z0-9_+-]*\n?/, "").replace(/\n?```$/, "").trim();
  }
  return s;
}

function parseJsonResponse(rawText) {
  let cleaned = (rawText || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();

  if (cleaned.startsWith("```json")) {
    cleaned = cleaned.substring(7);
  } else if (cleaned.startsWith("```")) {
    cleaned = cleaned.substring(3);
  }
  if (cleaned.endsWith("```")) {
    cleaned = cleaned.substring(0, cleaned.length - 3);
  }
  cleaned = cleaned.trim();

  // Extract outermost JSON object if model wrapped JSON with surrounding text
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1);
  }

  let type = "MCQ";
  let question_summary = "Question analyzed";
  let correct_answer = "No answer found";
  let copy_text = "";
  let explanation = "";

  const unescapeJsonString = (s) =>
    String(s || "")
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");

  try {
    const parsed = JSON.parse(cleaned);
    type = (parsed.type || "MCQ").toUpperCase();
    question_summary = parsed.question_summary || "Question analyzed";
    correct_answer = parsed.correct_answer || "No answer found";
    copy_text = parsed.copy_text || parsed.correct_answer || "";
    explanation = parsed.explanation || "";
  } catch (e) {
    // Escaped-string-aware regex fallback
    const typeMatch = cleaned.match(/"type"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    const ansMatch = cleaned.match(/"correct_answer"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    const copyMatch = cleaned.match(/"copy_text"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    const explMatch = cleaned.match(/"explanation"\s*:\s*"((?:[^"\\]|\\.)*)"/i);
    const summMatch = cleaned.match(/"question_summary"\s*:\s*"((?:[^"\\]|\\.)*)"/i);

    const ans = ansMatch ? unescapeJsonString(ansMatch[1]) : (rawText || "").substring(0, 120);
    const copy = copyMatch ? unescapeJsonString(copyMatch[1]) : ans;

    type = (typeMatch ? unescapeJsonString(typeMatch[1]) : "MCQ").toUpperCase();
    question_summary = summMatch ? unescapeJsonString(summMatch[1]) : "Extracted question";
    correct_answer = ans;
    copy_text = copy;
    explanation = explMatch ? unescapeJsonString(explMatch[1]) : "";
  }

  // Clean code blocks if present
  copy_text = stripCodeFences(copy_text);
  if (type === "CODING" && String(correct_answer).startsWith("```")) {
    correct_answer = stripCodeFences(correct_answer);
  }

  return {
    type,
    question_summary,
    correct_answer,
    copy_text,
    explanation,
    raw: rawText
  };
}

// AI Engine: Google Gemini
async function solveGemini(config, { imageBase64, textQuery }) {
  const apiKey = (config.gemini_api_key || "").trim();
  if (!apiKey) {
    return { success: false, error: "Missing Gemini API Key. Open QuizLens Settings to enter it." };
  }

  const parts = [];
  if (imageBase64) {
    parts.push({
      inlineData: {
        mimeType: "image/jpeg",
        data: imageBase64
      }
    });
    parts.push({
      text: "Analyze this exam / quiz / coding screen capture. If it contains a programming problem or code editor (such as C++ (GCC 20)), write the complete optimal solution in C++ (C++20) with class Solution or necessary functions. Output valid JSON strictly conforming to the schema."
    });
  } else {
    parts.push({
      text: `Analyze this quiz / coding problem:\n\n${textQuery}\n\nIf it is a coding task, write the solution in modern C++ (C++20). Output valid JSON strictly conforming to the schema.`
    });
  }

  const payload = {
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }]
    },
    contents: [{ parts }],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json"
    }
  };

  // Build ordered candidate list
  const preferred = (config.gemini_model || "gemini-1.5-flash").replace(/^models\//, "");
  const candidates = [
    preferred,
    "gemini-1.5-flash",
    "gemini-1.5-flash-latest",
    "gemini-2.0-flash",
    "gemini-1.5-pro",
    "gemini-2.0-flash-lite"
  ].filter((v, i, arr) => arr.indexOf(v) === i && !v.includes("2.5") && !v.includes("3.8"));

  const endpoints = [];
  for (const m of candidates) {
    endpoints.push({ ver: "v1", model: m });
    endpoints.push({ ver: "v1beta", model: m });
  }

  let lastError = "";
  for (const ep of endpoints) {
    const url = `https://generativelanguage.googleapis.com/${ep.ver}/models/${encodeURIComponent(ep.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const parsed = parseJsonResponse(rawText);
        return { success: true, ...parsed, provider: `Gemini (${ep.model})` };
      }

      if (response.status === 404) {
        continue; // Try next model/version
      }

      const errData = await response.json().catch(() => null);
      lastError = errData?.error?.message || (await response.text().catch(() => "")).substring(0, 150);
    } catch (err) {
      lastError = err.message;
    }
  }

  return { success: false, error: `Gemini Error: ${lastError || "Failed to reach Gemini vision model"}` };
}

// AI Engine: Local Ollama
async function solveOllama(config, { imageBase64, textQuery }) {
  const baseUrl = (config.ollama_base_url || "http://localhost:11434").replace(/\/+$/, "");
  const model = config.ollama_model || "llava";

  const headers = { "Content-Type": "application/json" };
  if (config.ollama_api_key) {
    headers["Authorization"] = `Bearer ${config.ollama_api_key}`;
  }

  // 1. Try standard OpenAI-compatible completions endpoint
  try {
    const v1Url = `${baseUrl}/v1/chat/completions`;
    const userContent = [];
    if (imageBase64) {
      userContent.push({
        type: "image_url",
        image_url: { url: `data:image/jpeg;base64,${imageBase64}` }
      });
      userContent.push({
        type: "text",
        text: "Analyze this exam / quiz / coding screen capture. If it contains a programming problem or code editor (such as C++ (GCC 20)), write the complete optimal solution in C++ (C++20) with class Solution or necessary functions. Output valid JSON strictly conforming to the schema."
      });
    } else {
      userContent.push({
        type: "text",
        text: `Analyze this quiz / coding problem:\n\n${textQuery}\n\nIf it is a coding task, write the solution in modern C++ (C++20). Output valid JSON strictly conforming to the schema.`
      });
    }

    const payload = {
      model,
      messages: [
        { role: "system", content: SYSTEM_INSTRUCTION },
        { role: "user", content: userContent }
      ],
      temperature: 0.1
    };

    const res = await fetch(v1Url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });

    if (res.ok) {
      const data = await res.json();
      const rawText = data?.choices?.[0]?.message?.content || "";
      const parsed = parseJsonResponse(rawText);
      return { success: true, ...parsed, provider: "Ollama (" + model + ")" };
    }
  } catch (e) {
    // try native endpoint next
  }

  // 2. Try native Ollama /api/chat endpoint
  try {
    const nativeUrl = `${baseUrl}/api/chat`;
    const payload = {
      model,
      messages: [
        { role: "system", content: SYSTEM_INSTRUCTION },
        {
          role: "user",
          content: imageBase64
            ? "Analyze this quiz/test image. If options A/B/C/D are printed, classify as MCQ. If NO options are visible, classify as TYPING. Output valid JSON."
            : `Analyze this quiz question:\n\n${textQuery}\n\nOutput valid JSON.`,
          images: imageBase64 ? [imageBase64] : undefined
        }
      ],
      format: "json",
      stream: false
    };

    const res2 = await fetch(nativeUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });

    if (res2.ok) {
      const data2 = await res2.json();
      const rawText = data2?.message?.content || "";
      const parsed = parseJsonResponse(rawText);
      return { success: true, ...parsed, provider: "Ollama (" + model + ")" };
    }
  } catch (err) {
    return {
      success: false,
      error: `Could not reach Ollama at ${baseUrl}. Ensure Ollama is running ('ollama serve') and model '${model}' is pulled.`
    };
  }

  return { success: false, error: `Ollama failed to process request with model ${model}.` };
}

// AI Engine: Alibaba Qwen (DashScope)
async function solveQwen(config, { imageBase64, textQuery }) {
  const apiKey = (config.qwen_api_key || "").trim();
  if (!apiKey) {
    return { success: false, error: "Missing Qwen API Key. Open QuizLens Settings to enter it." };
  }

  const baseUrl = (config.qwen_base_url || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1").replace(/\/+$/, "");
  const model = config.qwen_model || "qwen-vl-max";
  const url = `${baseUrl}/chat/completions`;

  const userContent = [];
  if (imageBase64) {
    userContent.push({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${imageBase64}` }
    });
    userContent.push({
      type: "text",
      text: "Analyze this exam / quiz / coding screen capture. If it contains a programming problem or code editor (such as C++ (GCC 20)), write the complete optimal solution in C++ (C++20) with class Solution or necessary functions. Output valid JSON strictly conforming to the schema."
    });
  } else {
    userContent.push({
      type: "text",
      text: `Analyze this quiz / coding problem:\n\n${textQuery}\n\nIf it is a coding task, write the solution in modern C++ (C++20). Output valid JSON strictly conforming to the schema.`
    });
  }

  const payload = {
    model,
    messages: [
      { role: "system", content: SYSTEM_INSTRUCTION },
      { role: "user", content: userContent }
    ],
    temperature: 0.1
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text();
    return { success: false, error: `Qwen Error (${response.status}): ${errText.substring(0, 120)}` };
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content || "";
  const parsed = parseJsonResponse(rawText);
  return { success: true, ...parsed, provider: "Qwen (" + model + ")" };
}

// AI Engine: OpenAI / Custom OpenAI-compatible Vision Endpoint
async function solveOpenAI(config, { imageBase64, textQuery }) {
  const apiKey = (config.openai_api_key || "").trim();
  if (!apiKey) {
    return { success: false, error: "Missing OpenAI API Key. Open QuizLens Settings to enter it." };
  }

  const baseUrl = (config.openai_base_url || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model = config.openai_model || "gpt-4o-mini";
  const url = `${baseUrl}/chat/completions`;

  const userContent = [];
  if (imageBase64) {
    userContent.push({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${imageBase64}` }
    });
    userContent.push({
      type: "text",
      text: "Analyze this exam / quiz / coding screen capture. If it contains a programming problem or code editor (such as C++ (GCC 20)), write the complete optimal solution in C++ (C++20) with class Solution or necessary functions. Output valid JSON strictly conforming to the schema."
    });
  } else {
    userContent.push({
      type: "text",
      text: `Analyze this quiz / coding problem:\n\n${textQuery}\n\nIf it is a coding task, write the solution in modern C++ (C++20). Output valid JSON strictly conforming to the schema.`
    });
  }

  const payload = {
    model,
    messages: [
      { role: "system", content: SYSTEM_INSTRUCTION },
      { role: "user", content: userContent }
    ],
    temperature: 0.1,
    response_format: { type: "json_object" }
  };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const errText = await response.text();
    return { success: false, error: `OpenAI Error (${response.status}): ${errText.substring(0, 120)}` };
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content || "";
  const parsed = parseJsonResponse(rawText);
  return { success: true, ...parsed, provider: "OpenAI (" + model + ")" };
}

const GROK_FALLBACK_MODELS = [
  "grok-4",
  "grok-4-fast",
  "grok-4.1",
  "grok-4.7",
  "grok-2-vision-latest"
];

function extractChatCompletionText(data) {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map(part => (typeof part === "string" ? part : part?.text || ""))
      .join("\n")
      .trim();
  }
  return "";
}

async function discoverGrokModels(apiKey, baseUrl) {
  try {
    const res = await fetch(`${baseUrl}/models`, {
      headers: { "Authorization": `Bearer ${apiKey}` }
    });
    if (!res.ok) return [...GROK_FALLBACK_MODELS];
    const json = await res.json();
    const ids = (Array.isArray(json?.data) ? json.data : [])
      .map(m => m?.id)
      .filter(id => typeof id === "string" && id.trim())
      .filter(id => {
        const low = id.toLowerCase();
        return !low.includes("imagine") && !low.includes("video") && !low.includes("embed") && !low.includes("tts") && !low.includes("audio");
      });

    if (!ids.length) return [...GROK_FALLBACK_MODELS];

    const priority = (id) => {
      if (id === "grok-4") return 0;
      if (id.startsWith("grok-4-fast")) return 1;
      if (id.startsWith("grok-4")) return 2;
      if (id.includes("vision")) return 3;
      if (id.startsWith("grok-3")) return 4;
      return 5;
    };
    ids.sort((a, b) => priority(a) - priority(b));
    return ids;
  } catch (e) {
    return [...GROK_FALLBACK_MODELS];
  }
}

// AI Engine: xAI Grok (Vision)
async function solveGrok(config, { imageBase64, textQuery }) {
  const apiKey = (config.grok_api_key || "").trim();
  if (!apiKey) {
    return { success: false, error: "Missing Grok API Key. Open QuizLens Settings -> xAI Grok to enter it." };
  }
  if (apiKey.startsWith("gsk_")) {
    return { success: false, error: "This looks like a Groq key (gsk_...), not an xAI Grok key (xai-...). Switch Active Engine to Groq." };
  }

  const baseUrl = (config.grok_base_url || "https://api.x.ai/v1").replace(/\/+$/, "");
  const configuredModel = (typeof config.grok_model === "string" && config.grok_model.trim() && config.grok_model !== "grok-2-vision-1212")
    ? config.grok_model.trim()
    : "grok-4";
  const url = `${baseUrl}/chat/completions`;

  const userContent = [];
  if (imageBase64) {
    userContent.push({
      type: "image_url",
      image_url: { url: `data:image/jpeg;base64,${imageBase64}` }
    });
    userContent.push({
      type: "text",
      text: "Analyze this exam / aptitude / quiz / coding screen capture carefully. Show exact step-by-step math/constraints/table readings in 'workings' FIRST, verify every calculation or Data Sufficiency statement independently, and then output the verified 'correct_answer'. If it is a coding task, write modern C++ (C++20). Output valid JSON strictly conforming to the schema."
    });
  } else {
    userContent.push({
      type: "text",
      text: `Analyze this exam / aptitude / quiz / coding problem:\n\n${textQuery}\n\nShow exact step-by-step math/constraints in 'workings' FIRST, verify every calculation or Data Sufficiency statement independently, and then output the verified 'correct_answer'. If it is a coding task, write modern C++ (C++20). Output valid JSON strictly conforming to the schema.`
    });
  }

  try {
    const discovered = await discoverGrokModels(apiKey, baseUrl);
    const candidates = [configuredModel, ...discovered].filter((v, i, a) => v && a.indexOf(v) === i);

    let lastStatus = 0;
    let lastErr = "";

    for (const model of candidates) {
      const payload = {
        model,
        messages: [
          { role: "system", content: SYSTEM_INSTRUCTION },
          { role: "user", content: userContent }
        ],
        temperature: 0,
        max_tokens: 2500
      };

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        const rawText = extractChatCompletionText(data);
        if (!rawText) {
          lastErr = `Empty response from ${model}`;
          continue;
        }
        const parsed = parseJsonResponse(rawText);
        return { success: true, ...parsed, provider: `Grok (${model})` };
      }

      lastStatus = response.status;
      const errBody = await response.text().catch(() => "");
      try {
        const parsedErr = JSON.parse(errBody);
        lastErr = parsedErr?.error?.message || parsedErr?.error || parsedErr?.message || errBody.substring(0, 180);
      } catch (e) {
        lastErr = errBody.substring(0, 180);
      }

      // Stop retrying on auth / billing / permission errors
      if (response.status === 401 || response.status === 403 || response.status === 429) {
        break;
      }
    }

    if (lastStatus === 403) {
      return { success: false, error: `Grok 403 Forbidden: ${lastErr || "Check API key credits/billing at console.x.ai."}` };
    }
    return { success: false, error: `Grok Error${lastStatus ? ` (${lastStatus})` : ""}: ${lastErr || "No Grok vision model succeeded."}` };
  } catch (err) {
    return { success: false, error: `Grok connection failed: ${err.message}` };
  }
}

// Helper: compact base64 JPEG to fit tight ITPM budgets (e.g. Groq free tier 7000 ITPM)
async function downscaleBase64Image(base64Str, maxDim = 1024, quality = 0.86) {
  try {
    const res = await fetch(`data:image/jpeg;base64,${base64Str}`);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    if (targetW <= maxDim && targetH <= maxDim && quality >= 0.94) {
      bitmap.close();
      return base64Str;
    }
    if (targetW > maxDim || targetH > maxDim) {
      if (targetW >= targetH) {
        targetW = maxDim;
        targetH = Math.max(1, Math.round((bitmap.height * maxDim) / bitmap.width));
      } else {
        targetH = maxDim;
        targetW = Math.max(1, Math.round((bitmap.width * maxDim) / bitmap.height));
      }
    }
    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close();
    const outBlob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    const bytes = new Uint8Array(await outBlob.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  } catch (_) {
    return base64Str;
  }
}

function parseRetrySeconds(response, errMsg) {
  const headerVal = parseFloat(response?.headers?.get?.("retry-after") || "");
  if (Number.isFinite(headerVal) && headerVal > 0) return headerVal;
  const m = String(errMsg || "").match(/try again in\s+([\d.]+)\s*s/i);
  if (m) {
    const parsed = parseFloat(m[1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 5;
}

// AI Engine: Groq (GroqCloud Free LPU Vision)
async function solveGroq(config, { imageBase64, textQuery, tabId }) {
  const apiKey = (config.groq_api_key || "").trim();
  if (!apiKey) {
    return { success: false, error: "Missing Groq API Key. Get a 100% free key at console.groq.com." };
  }
  if (apiKey.startsWith("xai-")) {
    return { success: false, error: "This looks like an xAI Grok key (xai-...), not a Groq key (gsk_...). Switch Active Engine to xAI Grok in Settings." };
  }

  const baseUrl = (config.groq_base_url || "https://api.groq.com/openai/v1").replace(/\/+$/, "");

  // Sanitize model string so '[object Object]' or invalid/deprecated values can NEVER be passed
  let model = (typeof config.groq_model === 'string' && config.groq_model && !config.groq_model.includes('[object') && !config.groq_model.includes('llama-4-'))
    ? config.groq_model.trim()
    : "qwen/qwen3.8-27b";

  // For text-only queries, use high-accuracy reasoning model for aptitude & coding
  if (!imageBase64) {
    model = "openai/gpt-oss-120b";
  }

  const url = `${baseUrl}/chat/completions`;
  let compactImg = imageBase64 ? await downscaleBase64Image(imageBase64, 1024, 0.86) : null;

  const buildPayload = (targetModel, imgB64) => ({
    model: targetModel,
    messages: [
      { role: "system", content: SYSTEM_INSTRUCTION },
      {
        role: "user",
        content: imgB64
          ? [
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${imgB64}` } },
              { type: "text", text: "Solve accurately. Compute step-by-step in 'workings' first, then 'correct_answer'. Output valid JSON." }
            ]
          : `Solve accurately:\n\n${textQuery}\n\nCompute step-by-step in 'workings' first, then 'correct_answer'. Output valid JSON.`
      }
    ],
    temperature: 0,
    max_tokens: 2048
  });

  const callGroq = (targetModel, imgB64) =>
    fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(buildPayload(targetModel, imgB64))
    });

  try {
    let response = await callGroq(model, compactImg);

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      let errMsg = "";
      try { errMsg = JSON.parse(errBody)?.error?.message || errBody.substring(0, 200); } catch (e) { errMsg = errBody.substring(0, 200); }

      if (response.status === 401) {
        return { success: false, error: `Groq Error (401): ${errMsg || "Invalid Groq API Key."}` };
      }

      let minWaitSec = response.status === 429 ? parseRetrySeconds(response, errMsg) : Infinity;
      let rateLimitedModel = response.status === 429 ? model : null;

      // 1. Try other Groq models (separate rate-limit buckets on Groq!)
      const fallbacks = imageBase64
        ? await discoverGroqVisionCandidates(apiKey, baseUrl)
        : ["llama-3.3-70b-versatile", "qwen/qwen3.8-27b", "llama-3.1-8b-instant"];

      for (const fb of fallbacks) {
        if (fb === model) continue;
        const retry = await callGroq(fb, compactImg);
        if (retry.ok) {
          const data = await retry.json();
          const rawText = extractChatCompletionText(data);
          const parsed = parseJsonResponse(rawText);
          if (imageBase64) updateConfig({ groq_model: fb }).catch(() => {});
          return { success: true, ...parsed, provider: `Groq (${fb})` };
        }
        if (retry.status === 429) {
          const fbBody = await retry.text().catch(() => "");
          let fbMsg = "";
          try { fbMsg = JSON.parse(fbBody)?.error?.message || fbBody; } catch (_) { fbMsg = fbBody; }
          const w = parseRetrySeconds(retry, fbMsg);
          if (w < minWaitSec) {
            minWaitSec = w;
            rateLimitedModel = fb;
          }
        }
      }

      // 2. If rate-limited (429) and cooldown <= 18s, wait automatically and retry with even lighter image
      if (rateLimitedModel && Number.isFinite(minWaitSec) && minWaitSec <= 18) {
        const waitMs = Math.ceil((minWaitSec + 0.6) * 1000);
        if (tabId) {
          await sendMessageToTab(tabId, {
            action: "SET_STATUS",
            status: "solving",
            detail: `Groq rate limit — auto-retrying in ${Math.ceil(minWaitSec)}s...`
          });
        }
        await new Promise(resolve => setTimeout(resolve, waitMs));
        if (imageBase64) {
          compactImg = await downscaleBase64Image(imageBase64, 832, 0.8);
        }
        const delayedRetry = await callGroq(rateLimitedModel, compactImg);
        if (delayedRetry.ok) {
          const data = await delayedRetry.json();
          const rawText = extractChatCompletionText(data);
          const parsed = parseJsonResponse(rawText);
          return { success: true, ...parsed, provider: `Groq (${rateLimitedModel})` };
        }
      }

      return { success: false, error: `Groq Error (${response.status}): ${errMsg}` };
    }

    const data = await response.json();
    const rawText = extractChatCompletionText(data);
    const parsed = parseJsonResponse(rawText);
    return { success: true, ...parsed, provider: "Groq (" + model + ")" };
  } catch (err) {
    return { success: false, error: `Groq connection failed: ${err.message}` };
  }
}

async function discoverGroqVisionCandidates(apiKey, baseUrl, prefetchedModels) {
  const staticFallbacks = [
    "qwen/qwen3.8-27b",
    "meta-models/muse-spark-open"
  ];
  try {
    let models = prefetchedModels || [];
    if (!models.length && apiKey && baseUrl) {
      const res = await fetch(`${baseUrl}/models`, {
        headers: { "Authorization": `Bearer ${apiKey}` }
      });
      if (!res.ok) return staticFallbacks;
      const data = await res.json();
      models = (data.data || []).map(m => m.id).filter(Boolean);
    }
    if (!models.length) return staticFallbacks;

    const preferredOrder = [
      "qwen/qwen3.8-27b",
      "meta-models/muse-spark-open"
    ];
    const visionKeywords = ["qwen", "muse", "vision", "vl", "omni", "multimodal"];
    const dynamicVision = models.filter(m => {
      const low = m.toLowerCase();
      return !low.includes("whisper") && !low.includes("guard") && !low.includes("tts") &&
        (preferredOrder.includes(m) || visionKeywords.some(k => low.includes(k)));
    });

    return [...preferredOrder.filter(m => models.includes(m)), ...dynamicVision, ...staticFallbacks]
      .filter((v, i, a) => v && a.indexOf(v) === i);
  } catch (e) {
    return staticFallbacks;
  }
}

// Helper: query Groq /models to find a working vision/multimodal model
async function discoverGroqVisionModel(apiKey, baseUrl, prefetchedModels) {
  const candidates = await discoverGroqVisionCandidates(apiKey, baseUrl, prefetchedModels);
  return candidates[0] || "qwen/qwen3.8-27b";
}

// AI Engine: OpenRouter (Free & paid models - OpenAI-compatible)
const OPENROUTER_DEFAULT_FREE_VISION = "google/gemma-4-31b-it:free";
const OPENROUTER_FALLBACK_FREE_VISION = [
  "google/gemma-4-31b-it:free",
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3.5-super-vl:free",
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free",
  "inclusionai/ling-3.2-flash:free",
  "particle-ai/particle-1:free",
  "openrouter/free"
];

/**
 * Queries OpenRouter's live /models endpoint for currently active :free vision models.
 */
async function discoverOpenRouterFreeModels(baseUrl = "https://openrouter.ai/api/v1") {
  try {
    const res = await fetch(`${baseUrl}/models`);
    if (!res.ok) return [...OPENROUTER_FALLBACK_FREE_VISION];
    const json = await res.json();
    const all = Array.isArray(json?.data) ? json.data : [];
    const freeVision = all
      .filter(m => {
        const id = m?.id || "";
        const isFree = id.endsWith(":free") || id === "openrouter/free";
        const inputs = m?.architecture?.input_modalities || [];
        const modality = m?.architecture?.modality || "";
        const hasVision = inputs.includes("image") || modality.includes("image");
        return isFree && hasVision;
      })
      .map(m => m.id);

    // Prioritize Google Gemma / NVIDIA Nemotron / OpenRouter auto-router
    const priority = (id) => {
      if (id.includes("gemma-4-31b")) return 0;
      if (id.includes("gemma-4")) return 1;
      if (id.includes("nemotron-3.5-super-vl")) return 2;
      if (id.includes("nemotron")) return 3;
      if (id === "openrouter/free") return 5;
      return 4;
    };
    freeVision.sort((a, b) => priority(a) - priority(b));
    if (!freeVision.includes("openrouter/free")) freeVision.push("openrouter/free");
    return freeVision.length > 0 ? freeVision : [...OPENROUTER_FALLBACK_FREE_VISION];
  } catch (e) {
    return [...OPENROUTER_FALLBACK_FREE_VISION];
  }
}

async function solveOpenRouter(config, { imageBase64, textQuery }) {
  const apiKey = (config.openrouter_api_key || "").trim();
  if (!apiKey) {
    return { success: false, error: "Missing OpenRouter API Key. Get a free key at openrouter.ai/keys — no credit card needed." };
  }

  const baseUrl = (config.openrouter_base_url || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  const model = (typeof config.openrouter_model === "string" && config.openrouter_model && !config.openrouter_model.includes("[object"))
    ? config.openrouter_model.trim()
    : OPENROUTER_DEFAULT_FREE_VISION;

  const url = `${baseUrl}/chat/completions`;

  let userContent;
  if (imageBase64) {
    userContent = [
      {
        type: "image_url",
        image_url: { url: `data:image/jpeg;base64,${imageBase64}` }
      },
      {
        type: "text",
        text: "Analyze this exam / quiz / coding screen capture. If it contains a programming problem or code editor (such as C++ (GCC 20)), write the complete optimal solution in C++ (C++20) with class Solution or necessary functions. Output valid JSON strictly conforming to the schema."
      }
    ];
  } else {
    userContent = `Analyze this quiz / coding problem:\n\n${textQuery}\n\nIf it is a coding task, write the solution in modern C++ (C++20). Output valid JSON strictly conforming to the schema.`;
  }

  const payload = {
    model,
    messages: [
      { role: "system", content: SYSTEM_INSTRUCTION },
      { role: "user", content: userContent }
    ],
    temperature: 0.1
  };

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://quizlens.extension",
        "X-Title": "QuizLens AI Exam Solver"
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      let errMsg = "";
      try { errMsg = JSON.parse(errBody)?.error?.message || errBody.substring(0, 200); } catch (e) { errMsg = errBody.substring(0, 200); }

      // Try live discovered free vision models as fallback
      const liveFallbacks = await discoverOpenRouterFreeModels(baseUrl);
      for (const fb of liveFallbacks) {
        if (fb === model) continue;
        payload.model = fb;
        const retry = await fetch(url, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "https://quizlens.extension",
            "X-Title": "QuizLens AI Exam Solver"
          },
          body: JSON.stringify(payload)
        });
        if (retry.ok) {
          const data = await retry.json();
          const rawText = data?.choices?.[0]?.message?.content || "";
          const parsed = parseJsonResponse(rawText);
          return { success: true, ...parsed, provider: `OpenRouter (${fb})` };
        }
      }

      return { success: false, error: `OpenRouter Error (${response.status}): ${errMsg}` };
    }

    const data = await response.json();
    const rawText = data?.choices?.[0]?.message?.content || "";
    const parsed = parseJsonResponse(rawText);
    return { success: true, ...parsed, provider: "OpenRouter (" + model + ")" };
  } catch (err) {
    return { success: false, error: `OpenRouter connection failed: ${err.message}` };
  }
}

// Central AI dispatch (prioritises Free Groq, supports misplaced keys, and falls back across configured engines)
async function solveWithAI(input) {
  const config = await getConfig();
  const effectiveConfig = { ...config };

  // Auto-heal swapped xai- / gsk_ keys if the user pasted one in the wrong tab
  const groqKey = (effectiveConfig.groq_api_key || "").trim();
  const grokKey = (effectiveConfig.grok_api_key || "").trim();
  if (groqKey.startsWith("xai-") && !grokKey) {
    effectiveConfig.grok_api_key = groqKey;
    effectiveConfig.groq_api_key = "";
  } else if (grokKey.startsWith("gsk_") && !groqKey) {
    effectiveConfig.groq_api_key = grokKey;
    effectiveConfig.grok_api_key = "";
  }

  const keyByProvider = {
    groq: (effectiveConfig.groq_api_key || "").trim(),
    grok: (effectiveConfig.grok_api_key || "").trim(),
    openrouter: (effectiveConfig.openrouter_api_key || "").trim(),
    gemini: (effectiveConfig.gemini_api_key || "").trim(),
    qwen: (effectiveConfig.qwen_api_key || "").trim(),
    openai: (effectiveConfig.openai_api_key || "").trim()
  };

  const runProvider = async (prov) => {
    if (prov === "groq") return solveGroq(effectiveConfig, input);
    if (prov === "grok") return solveGrok(effectiveConfig, input);
    if (prov === "openrouter") return solveOpenRouter(effectiveConfig, input);
    if (prov === "gemini") return solveGemini(effectiveConfig, input);
    if (prov === "ollama") return solveOllama(effectiveConfig, input);
    if (prov === "qwen") return solveQwen(effectiveConfig, input);
    if (prov === "openai") return solveOpenAI(effectiveConfig, input);
    return { success: false, error: `Unknown provider: ${prov}` };
  };

  const preferred = (effectiveConfig.provider || "groq").toLowerCase();
  // Prioritise Groq (free) first if configured or if preferred engine has no key
  const order = [
    preferred,
    "groq",
    "openrouter",
    "gemini",
    "grok",
    "qwen",
    "openai"
  ].filter((v, i, a) => v && a.indexOf(v) === i);

  const configuredCloud = order.filter(p => p !== "ollama" && keyByProvider[p]);

  // If user selected Ollama explicitly, run Ollama first
  if (preferred === "ollama") {
    const ollamaRes = await runProvider("ollama");
    if (ollamaRes?.success) return ollamaRes;
    for (const p of configuredCloud) {
      const res = await runProvider(p);
      if (res?.success) return res;
    }
    return ollamaRes;
  }

  let firstFailure = null;
  for (const p of configuredCloud) {
    const res = await runProvider(p);
    if (res?.success) return res;
    if (!firstFailure) firstFailure = res;
  }

  if (firstFailure) return firstFailure;

  // No cloud keys saved at all — return clear setup error (prompting inline key entry)
  return runProvider(preferred);
}

// Test Provider Connection
async function testConnection(provider, testConfig) {
  const cfg = { ...(await getConfig()), ...(testConfig || {}) };
  const prov = (provider || cfg.provider || "grok").toLowerCase();

  try {
    if (prov === "grok") {
      const apiKey = (cfg.grok_api_key || "").trim();
      if (!apiKey) return { success: false, message: "Grok API key is required. (Get one at console.x.ai)" };
      if (apiKey.startsWith("gsk_")) {
        return { success: false, message: "This looks like a Groq key (gsk_...), not an xAI Grok key (xai-...)." };
      }
      const baseUrl = (cfg.grok_base_url || "https://api.x.ai/v1").replace(/\/+$/, "");
      const preferredModel = (cfg.grok_model && cfg.grok_model !== "grok-2-vision-1212") ? cfg.grok_model : "grok-4";
      try {
        const availableModels = await discoverGrokModels(apiKey, baseUrl);
        const candidates = [preferredModel, ...availableModels].filter((v, i, a) => v && a.indexOf(v) === i);
        let lastStatus = 0;
        let lastErr = "";

        for (const candidate of candidates) {
          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: candidate,
              messages: [{ role: "user", content: "Reply with OK" }],
              max_tokens: 5
            })
          });
          if (res.ok) {
            return {
              success: true,
              message: `Connected to xAI Grok (${candidate}) successfully!`,
              detectedModel: candidate,
              availableModels
            };
          }
          lastStatus = res.status;
          const errBody = await res.text().catch(() => "");
          try {
            const parsedErr = JSON.parse(errBody);
            lastErr = parsedErr?.error?.message || parsedErr?.error || parsedErr?.message || errBody.substring(0, 150);
          } catch (e) {
            lastErr = errBody.substring(0, 150);
          }
          if (res.status === 401 || res.status === 403 || res.status === 429) {
            break;
          }
        }

        if (lastStatus === 403) {
          return { success: false, message: `Grok 403 Forbidden: ${lastErr || "Your xAI API key doesn't have access or credits. Check billing at console.x.ai."}` };
        }
        return { success: false, message: `Grok error${lastStatus ? ` (${lastStatus})` : ""}: ${lastErr}` };
      } catch (err) {
        return { success: false, message: `Cannot reach xAI: ${err.message}` };
      }
    }

    if (prov === "groq") {
      const apiKey = (cfg.groq_api_key || "").trim();
      if (!apiKey) return { success: false, message: "Groq API key is required. Get a free key at console.groq.com/keys" };
      const baseUrl = (cfg.groq_base_url || "https://api.groq.com/openai/v1").replace(/\/+$/, "");

      // 1. First query /models to get live model list
      let liveModels = [];
      try {
        const modelsRes = await fetch(`${baseUrl}/models`, {
          headers: { "Authorization": `Bearer ${apiKey}` }
        });
        if (modelsRes.ok) {
          const modelsData = await modelsRes.json();
          liveModels = (modelsData.data || []).map(m => m.id);
        } else if (modelsRes.status === 401) {
          return { success: false, message: "Invalid Groq API key. Get a free one at console.groq.com/keys" };
        }
      } catch (e) {
        return { success: false, message: `Cannot reach Groq: ${e.message}` };
      }

      // 2. Find a working text model and test it
      const textCandidates = ["llama-3.1-8b-instant", "llama-3.3-70b-versatile", ...liveModels.filter(m => !m.includes("whisper"))];
      let connected = false;
      let lastErr = "";

      for (const testModel of textCandidates) {
        if (!liveModels.includes(testModel) && liveModels.length > 0) continue;
        try {
          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              model: testModel,
              messages: [{ role: "user", content: "Reply with OK" }],
              max_tokens: 5
            })
          });
          if (res.ok) {
            connected = true;
            break;
          }
          const errBody = await res.text().catch(() => "");
          try { lastErr = JSON.parse(errBody)?.error?.message || errBody.substring(0, 100); } catch (e) { lastErr = errBody.substring(0, 100); }
        } catch (e) {
          lastErr = e.message;
        }
      }

      if (!connected) {
        return { success: false, message: `Groq connection failed: ${lastErr}` };
      }

      // 3. Find the best vision model from live models
      const visionModel = await discoverGroqVisionModel(null, null, liveModels);
      const selectedModel = (typeof cfg.groq_model === 'string' && cfg.groq_model && !cfg.groq_model.includes('[object')) ? cfg.groq_model : "qwen/qwen3.8-27b";
      const recommendedModel = (typeof visionModel === 'string' && visionModel && !visionModel.includes('[object')) ? visionModel : selectedModel;

      return {
        success: true,
        message: `Connected to Groq Cloud! Vision model: ${recommendedModel} (100% Free)`,
        detectedVisionModel: recommendedModel,
        availableModels: liveModels
      };
    }
    if (prov === "gemini") {
      const apiKey = (cfg.gemini_api_key || "").trim();
      if (!apiKey) return { success: false, message: "Gemini API key is required." };

      // 1. Query ListModels to find available models for this specific API key
      let availableModels = [];
      let preferredVer = "v1";

      for (const ver of ["v1", "v1beta"]) {
        try {
          const listUrl = `https://generativelanguage.googleapis.com/${ver}/models?key=${encodeURIComponent(apiKey)}`;
          const listRes = await fetch(listUrl);
          if (listRes.ok) {
            const listData = await listRes.json();
            const supported = (listData.models || [])
              .filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes("generateContent"))
              .map(m => m.name.replace(/^models\//, ""));
            if (supported.length > 0) {
              availableModels = supported;
              preferredVer = ver;
              break;
            }
          } else if (listRes.status === 400 || listRes.status === 403) {
            const errData = await listRes.json().catch(() => null);
            const msg = errData?.error?.message || `API key error (${listRes.status})`;
            return { success: false, message: `Gemini error: ${msg}` };
          }
        } catch (e) {}
      }

      // Pick target model
      let targetModel = (cfg.gemini_model || "gemini-1.5-flash").replace(/^models\//, "");
      if (availableModels.length > 0) {
        if (!availableModels.includes(targetModel)) {
          const flash = availableModels.find(m => m.includes("flash") && !m.includes("8b")) || availableModels.find(m => m.includes("flash")) || availableModels[0];
          targetModel = flash;
        }
      } else {
        targetModel = "gemini-1.5-flash";
      }

      // 2. Perform test generateContent
      const testCandidates = [
        { ver: preferredVer, model: targetModel },
        { ver: "v1", model: targetModel },
        { ver: "v1beta", model: targetModel },
        { ver: "v1", model: "gemini-1.5-flash" },
        { ver: "v1beta", model: "gemini-1.5-flash-latest" },
        { ver: "v1beta", model: "gemini-2.0-flash" }
      ];

      let lastErr = "";
      for (const cand of testCandidates) {
        const url = `https://generativelanguage.googleapis.com/${cand.ver}/models/${encodeURIComponent(cand.model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        try {
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ contents: [{ parts: [{ text: "Reply with OK" }] }] })
          });

          if (res.ok) {
            return {
              success: true,
              message: `Connected to Gemini (${cand.model}) successfully!`,
              detectedModel: cand.model,
              availableModels
            };
          }

          if (res.status === 404) continue;

          const errData = await res.json().catch(() => null);
          lastErr = errData?.error?.message || (await res.text().catch(() => "")).substring(0, 150);
        } catch (err) {
          lastErr = err.message;
        }
      }

      return { success: false, message: `Gemini error: ${lastErr || "Could not connect to model"}` };
    }

    if (prov === "ollama") {
      const baseUrl = (cfg.ollama_base_url || "http://localhost:11434").replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/api/tags`, { method: "GET" });
      if (res.ok) {
        const data = await res.json();
        const models = (data.models || []).map(m => m.name);
        return {
          success: true,
          message: `Ollama is running! Available models: ${models.slice(0, 4).join(", ") || "none"}`
        };
      }
      return { success: false, message: `Ollama returned status ${res.status}` };
    }

    if (prov === "qwen") {
      const apiKey = (cfg.qwen_api_key || "").trim();
      if (!apiKey) return { success: false, message: "Qwen API key is required." };
      const baseUrl = (cfg.qwen_base_url || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1").replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cfg.qwen_model || "qwen-vl-max",
          messages: [{ role: "user", content: "Reply with OK" }],
          max_tokens: 5
        })
      });
      if (res.ok) return { success: true, message: "Connected to Alibaba Qwen successfully!" };
      const errData = await res.json().catch(() => null);
      const detail = errData?.error?.message || errData?.message || (await res.text().catch(() => "")).substring(0, 120);
      return { success: false, message: `Qwen error (${res.status}): ${detail}` };
    }

    if (prov === "openai") {
      const apiKey = (cfg.openai_api_key || "").trim();
      if (!apiKey) return { success: false, message: "OpenAI API key is required." };
      const baseUrl = (cfg.openai_base_url || "https://api.openai.com/v1").replace(/\/+$/, "");
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: cfg.openai_model || "gpt-4o-mini",
          messages: [{ role: "user", content: "Reply with OK" }],
          max_tokens: 5
        })
      });
      if (res.ok) return { success: true, message: "Connected to OpenAI successfully!" };
      const errData = await res.json().catch(() => null);
      const detail = errData?.error?.message || (await res.text().catch(() => "")).substring(0, 120);
      return { success: false, message: `OpenAI error (${res.status}): ${detail}` };
    }

    if (prov === "openrouter") {
      const apiKey = (cfg.openrouter_api_key || "").trim();
      if (!apiKey) return { success: false, message: "OpenRouter API key is required. Get one free at openrouter.ai/keys" };
      const baseUrl = (cfg.openrouter_base_url || "https://openrouter.ai/api/v1").replace(/\/+$/, "");
      const model = (typeof cfg.openrouter_model === "string" && cfg.openrouter_model && !cfg.openrouter_model.includes("[object"))
        ? cfg.openrouter_model : OPENROUTER_DEFAULT_FREE_VISION;
      const availableModels = await discoverOpenRouterFreeModels(baseUrl);
      const candidates = [model, ...availableModels.filter(m => m !== model)];
      let lastErr = "";
      try {
        for (const candidate of candidates) {
          const res = await fetch(`${baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "Content-Type": "application/json",
              "HTTP-Referer": "https://quizlens.extension",
              "X-Title": "QuizLens AI Exam Solver"
            },
            body: JSON.stringify({
              model: candidate,
              messages: [{ role: "user", content: "Reply with OK" }],
              max_tokens: 5
            })
          });
          if (res.ok) {
            const note = candidate !== model ? ` (auto-switched from unavailable ${model})` : "";
            return {
              success: true,
              message: `Connected to OpenRouter! Active Free Model: ${candidate}${note}`,
              detectedModel: candidate,
              availableModels
            };
          }
          const errData = await res.json().catch(() => null);
          const detail = errData?.error?.message || (await res.text().catch(() => "")).substring(0, 150);
          lastErr = `OpenRouter error (${res.status}): ${detail}`;
          if (res.status === 401 || res.status === 403) {
            return { success: false, message: lastErr };
          }
        }
        return { success: false, message: lastErr || "No free OpenRouter vision models responded." };
      } catch (err) {
        return { success: false, message: `OpenRouter connection failed: ${err.message}` };
      }
    }

    return { success: false, message: `Unknown provider: ${prov}` };
  } catch (err) {
    return { success: false, message: `Connection failed: ${err.message}` };
  }
}

// Neutralize anti-paste scripts in the MAIN execution world (exempt from CSP)
async function neutralizePasteBlocker(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: () => {
        if (window.__quizlens_paste_unblocked__) return;
        window.__quizlens_paste_unblocked__ = true;

        ['paste', 'copy', 'cut'].forEach(evt => {
          window.addEventListener(evt, (e) => {
            e.stopImmediatePropagation();
          }, true);
          document.addEventListener(evt, (e) => {
            e.stopImmediatePropagation();
          }, true);
        });

        try {
          const origAEL = EventTarget.prototype.addEventListener;
          EventTarget.prototype.addEventListener = function(type, listener, options) {
            if (type === 'paste') {
              const safeListener = function(event) {
                const origPD = event.preventDefault;
                event.preventDefault = () => {};
                try {
                  return listener.call(this, event);
                } finally {
                  event.preventDefault = origPD;
                }
              };
              return origAEL.call(this, type, safeListener, options);
            }
            return origAEL.call(this, type, listener, options);
          };
        } catch (e) {}
      }
    });
  } catch (err) {}
}

// Auto-inject anti-paste blocker whenever pages load
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" && tab && tab.url && !tab.url.startsWith("chrome://")) {
    neutralizePasteBlocker(tabId);
  }
});

// Inject code directly into Monaco, CodeMirror, Ace, and active inputs in MAIN world (bypasses CSP)
async function injectCodeIntoMainWorld(tabId, codeToInject) {
  try {
    await neutralizePasteBlocker(tabId);

    const results = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      world: 'MAIN',
      func: (code) => {
        let injected = false;
        let method = "";

        // 1. MONACO EDITOR (Standard in LeetCode, CodeChef, Superset, Mercer Mettl, Wheebox, HackerRank, etc.)
        try {
          if (window.monaco && window.monaco.editor) {
            const editors = (typeof window.monaco.editor.getEditors === 'function')
              ? window.monaco.editor.getEditors()
              : [];

            if (editors && editors.length > 0) {
              const targetEditor = editors.find(e => {
                try { return e.hasTextFocus() || e.hasWidgetFocus(); } catch(err) { return false; }
              }) || editors.find(e => {
                try { return !!e.getModel(); } catch(err) { return false; }
              }) || editors[0];

              const model = targetEditor.getModel();
              if (model) {
                const fullRange = model.getFullModelRange();
                targetEditor.executeEdits("quizlens-autotype", [{
                  range: fullRange,
                  text: code,
                  forceMoveMarkers: true
                }]);
                targetEditor.pushUndoStop();
                targetEditor.focus();
                return { success: true, method: "monaco-executeEdits" };
              } else {
                targetEditor.setValue(code);
                targetEditor.focus();
                return { success: true, method: "monaco-setValue" };
              }
            }

            const models = (typeof window.monaco.editor.getModels === 'function')
              ? window.monaco.editor.getModels()
              : [];

            if (models && models.length > 0) {
              models[0].setValue(code);
              return { success: true, method: "monaco-models-setValue" };
            }
          }
        } catch (e) {
          method += " monaco_err:" + e.message;
        }

        // 1B. AMD requirejs Monaco check
        try {
          if (typeof window.require === 'function') {
            const m = window.require('vs/editor/editor.main');
            if (m && m.editor) {
              const eds = m.editor.getEditors ? m.editor.getEditors() : [];
              if (eds && eds.length > 0) {
                eds[0].setValue(code);
                eds[0].focus();
                return { success: true, method: "monaco-amd" };
              }
            }
          }
        } catch (e) {}

        // 2. CODEMIRROR (v5 and v6)
        try {
          const cms = document.querySelectorAll('.CodeMirror');
          for (const cmEl of cms) {
            if (cmEl.CodeMirror) {
              cmEl.CodeMirror.setValue(code);
              cmEl.CodeMirror.focus();
              return { success: true, method: "codemirror5" };
            }
          }
        } catch (e) {
          method += " cm5_err:" + e.message;
        }

        try {
          const cm6 = document.querySelector('.cm-content, .cm-editor');
          if (cm6) {
            cm6.focus();
            const dt = new DataTransfer();
            dt.setData('text/plain', code);
            const evt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
            cm6.dispatchEvent(evt);
            injected = true;
            method = "codemirror6-paste";
          }
        } catch (e) {}

        // 3. ACE EDITOR
        try {
          if (window.ace) {
            const aceEls = document.querySelectorAll('.ace_editor');
            for (const aceEl of aceEls) {
              const ed = window.ace.edit(aceEl);
              if (ed) {
                ed.setValue(code, 1);
                ed.focus();
                return { success: true, method: "ace-setValue" };
              }
            }
          }
        } catch (e) {}

        // 4. Monaco Hidden Textarea & DOM fallback
        try {
          const monacoTextarea = document.querySelector('.monaco-editor textarea.inputarea, .monaco-editor textarea');
          if (monacoTextarea) {
            monacoTextarea.focus();
            const dt = new DataTransfer();
            dt.setData('text/plain', code);
            const pasteEvt = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt });
            monacoTextarea.dispatchEvent(pasteEvt);

            document.execCommand('selectAll', false, null);
            document.execCommand('insertText', false, code);
            return { success: true, method: "monaco-textarea" };
          }
        } catch (e) {}

        // 5. Standard Textarea / Input / ContentEditable
        try {
          const target = (document.activeElement && (document.activeElement.tagName === 'TEXTAREA' || document.activeElement.tagName === 'INPUT' || document.activeElement.isContentEditable))
            ? document.activeElement
            : document.querySelector('textarea:not(#quizlens-extension-host textarea), [contenteditable="true"]');

          if (target) {
            target.focus();
            if (target.isContentEditable) {
              document.execCommand('selectAll', false, null);
              document.execCommand('insertText', false, code);
              return { success: true, method: "contenteditable" };
            } else {
              const proto = target.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
              const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
              if (setter) {
                setter.call(target, code);
              } else {
                target.value = code;
              }
              target.dispatchEvent(new Event('input', { bubbles: true }));
              target.dispatchEvent(new Event('change', { bubbles: true }));
              return { success: true, method: "standard-textarea" };
            }
          }
        } catch (e) {
          method += " textarea_err:" + e.message;
        }

        return { success: injected, method: method || "none" };
      },
      args: [codeToInject]
    });

    const anySuccess = results && results.some(r => r && r.result && r.result.success);
    return { success: anySuccess, results };
  } catch (err) {
    return { success: false, error: err.message };
  }
}

// Runtime message router
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "CAPTURE_AND_CROP") {
    (async () => {
      try {
        const tab = sender.tab;
        if (!tab || !tab.id) {
          sendResponse({ success: false, error: "No active tab context found." });
          return;
        }

        const dataUrl = await captureVisibleTabSafely(tab.windowId);
        const croppedBase64 = await cropImageDataUrl(dataUrl, message.rect);

        // Notify content script that crop succeeded and AI solve started
        await sendMessageToTab(tab.id, { action: "SET_STATUS", status: "solving" });

        const result = await solveWithAI({ imageBase64: croppedBase64, tabId: tab.id });
        await recordSolve(result);

        await sendMessageToTab(tab.id, { action: "SOLVE_COMPLETE", result });
        sendResponse({ success: true, result });
      } catch (err) {
        if (sender.tab?.id) {
          await sendMessageToTab(sender.tab.id, {
            action: "SOLVE_COMPLETE",
            result: { success: false, error: err.message || "Capture and solve failed." }
          });
        }
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true; // Keep message channel open for async response
  }

  if (message.action === "CAPTURE_FULLSCREEN") {
    (async () => {
      try {
        const tab = sender.tab;
        if (tab) {
          await captureAndSolveTab(tab);
          sendResponse({ success: true });
        } else {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (activeTab) await captureAndSolveTab(activeTab);
          sendResponse({ success: true });
        }
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.action === "SOLVE_TEXT") {
    (async () => {
      try {
        const tabId = sender.tab ? sender.tab.id : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
        if (tabId) {
          await solveTextQuery(tabId, message.text);
          sendResponse({ success: true });
        }
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.action === "INJECT_CODE_MAIN_WORLD") {
    (async () => {
      try {
        const tab = sender.tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
        if (!tab || !tab.id) {
          sendResponse({ success: false, error: "No active tab context found." });
          return;
        }
        const res = await injectCodeIntoMainWorld(tab.id, message.code);
        sendResponse(res);
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.action === "BROADCAST_INJECT_CODE") {
    (async () => {
      try {
        const tab = sender.tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
        if (tab && tab.id) {
          // Both trigger main world injection directly AND send message to content scripts
          injectCodeIntoMainWorld(tab.id, message.code).catch(() => {});
          chrome.tabs.sendMessage(tab.id, {
            action: "EXECUTE_CODE_INJECTION",
            code: message.code
          });
        }
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.action === "TRIGGER_COMMAND") {
    (async () => {
      try {
        const tab = sender.tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
        await executeCommandOnTab(message.command, tab);
        sendResponse({ success: true });
      } catch (err) {
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  if (message.action === "TEST_CONNECTION") {
    testConnection(message.provider, message.config).then(sendResponse);
    return true;
  }

  if (message.action === "GET_CONFIG") {
    getConfig().then(sendResponse);
    return true;
  }

  if (message.action === "UPDATE_CONFIG") {
    updateConfig(message.updates).then(() => sendResponse({ success: true }));
    return true;
  }

  if (message.action === "GET_HISTORY") {
    chrome.storage.local.get({ history: [] }).then(res => {
      const clean = (res.history || []).filter(item => item && item.success);
      sendResponse(clean);
    });
    return true;
  }

  if (message.action === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage().then(() => sendResponse({ success: true })).catch(err => sendResponse({ success: false, error: err.message }));
    return true;
  }

  if (message.action === "CLEAR_HISTORY") {
    chrome.storage.local.set({ history: [] }).then(() => sendResponse({ success: true }));
    return true;
  }
});
