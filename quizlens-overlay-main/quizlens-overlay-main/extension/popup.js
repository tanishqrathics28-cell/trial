/**
 * QuizLens Chrome Extension - Popup Logic
 */

document.addEventListener("DOMContentLoaded", async () => {
  const providerSelect = document.getElementById("provider-select");
  const modelBadge = document.getElementById("current-model-badge");
  const autoCopyToggle = document.getElementById("auto-copy-toggle");
  const ghostToggle = document.getElementById("ghost-toggle");
  const opacitySlider = document.getElementById("opacity-slider");
  const opacityVal = document.getElementById("opacity-val");
  const btnSnip = document.getElementById("btn-snip");
  const btnFull = document.getElementById("btn-full");
  const btnToggleHud = document.getElementById("btn-toggle-hud");
  const openSettings = document.getElementById("open-settings");
  const optionsLink = document.getElementById("options-link");
  const statusMsg = document.getElementById("status-message");
  const shortcutSnip = document.getElementById("shortcut-snip");
  const shortcutFull = document.getElementById("shortcut-full");
  const shortcutToggle = document.getElementById("shortcut-toggle");
  const quickApiKey = document.getElementById("quick-api-key");
  const quickSaveKey = document.getElementById("quick-save-key");

  // Populate OS-aware / user-configured shortcuts from chrome.commands
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  const fallbackMod = isMac ? "⌘⇧" : "Ctrl+Shift+";
  if (shortcutSnip) shortcutSnip.textContent = `${fallbackMod}S`;
  if (shortcutFull) shortcutFull.textContent = `${fallbackMod}F`;
  if (shortcutToggle) shortcutToggle.textContent = `${fallbackMod}H`;

  if (chrome.commands?.getAll) {
    chrome.commands.getAll((commands) => {
      if (!Array.isArray(commands)) return;
      const byName = Object.fromEntries(commands.map(c => [c.name, c.shortcut]));
      if (shortcutSnip && byName.snip_solve) shortcutSnip.textContent = byName.snip_solve;
      if (shortcutFull && byName.fullscreen_solve) shortcutFull.textContent = byName.fullscreen_solve;
      if (shortcutToggle && byName.toggle_hud) shortcutToggle.textContent = byName.toggle_hud;
    });
  }

  // Load configuration
  chrome.runtime.sendMessage({ action: "GET_CONFIG" }, (config) => {
    if (!config) return;

    providerSelect.value = config.provider || "groq";
    updateModelBadge(config);
    updateQuickKeyInput(config);
    autoCopyToggle.checked = !!config.auto_copy;
    ghostToggle.checked = !!config.ghost_mode;
    const op = Math.round((config.opacity || 0.9) * 100);
    opacitySlider.value = op;
    opacityVal.textContent = `${op}%`;
  });

  function updateQuickKeyInput(config) {
    if (!quickApiKey || !config) return;
    const p = providerSelect.value;
    const keyField = `${p}_api_key`;
    quickApiKey.value = (typeof config[keyField] === "string") ? config[keyField] : "";
    quickApiKey.placeholder = p === "grok" ? "xai-..." : (p === "groq" ? "gsk_... (free)" : "Paste API key...");
  }

  function updateModelBadge(config) {
    const p = providerSelect.value;
    if (p === "groq") {
      modelBadge.textContent = (config.groq_model && typeof config.groq_model === "string" && !config.groq_model.includes("[object") && !config.groq_model.includes("llama-4-"))
        ? config.groq_model
        : "qwen/qwen3.8-27b";
    } else if (p === "openrouter") {
      modelBadge.textContent = (config.openrouter_model && typeof config.openrouter_model === "string" && !config.openrouter_model.includes("[object"))
        ? config.openrouter_model
        : "google/gemma-4-31b-it:free";
    } else if (p === "grok") {
      modelBadge.textContent = (config.grok_model && config.grok_model !== "grok-2-vision-1212") ? config.grok_model : "grok-4";
    } else if (p === "gemini") {
      modelBadge.textContent = config.gemini_model || "gemini-1.5-flash";
    } else if (p === "ollama") {
      modelBadge.textContent = config.ollama_model || "llava";
    } else if (p === "qwen") {
      modelBadge.textContent = config.qwen_model || "qwen-vl-max";
    } else if (p === "openai") {
      modelBadge.textContent = config.openai_model || "gpt-4o-mini";
    }
  }

  // Update Provider
  providerSelect.addEventListener("change", async () => {
    const provider = providerSelect.value;
    await chrome.runtime.sendMessage({
      action: "UPDATE_CONFIG",
      updates: { provider }
    });
    chrome.runtime.sendMessage({ action: "GET_CONFIG" }, (cfg) => {
      updateModelBadge(cfg);
      updateQuickKeyInput(cfg);
    });
    statusMsg.textContent = "Engine updated!";
    setTimeout(() => { statusMsg.textContent = "Ready"; }, 1500);
  });

  async function saveQuickKey() {
    if (!quickApiKey) return;
    const raw = quickApiKey.value.trim();
    if (!raw) {
      statusMsg.textContent = "Enter an API key first";
      return;
    }
    let targetProvider = providerSelect.value;
    if (raw.startsWith("gsk_")) targetProvider = "groq";
    else if (raw.startsWith("xai-")) targetProvider = "grok";
    else if (raw.startsWith("sk-or-")) targetProvider = "openrouter";
    else if (raw.startsWith("AIza")) targetProvider = "gemini";

    providerSelect.value = targetProvider;
    const updates = { provider: targetProvider, [`${targetProvider}_api_key`]: raw };
    await chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates });
    chrome.runtime.sendMessage({ action: "GET_CONFIG" }, (cfg) => {
      updateModelBadge(cfg);
    });
    statusMsg.textContent = `Saved ${targetProvider.toUpperCase()} key!`;
    setTimeout(() => { statusMsg.textContent = "Ready"; }, 2000);
  }

  if (quickSaveKey) {
    quickSaveKey.addEventListener("click", saveQuickKey);
  }
  if (quickApiKey) {
    quickApiKey.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        saveQuickKey();
      }
    });
  }

  // Toggle Auto-copy
  autoCopyToggle.addEventListener("change", () => {
    chrome.runtime.sendMessage({
      action: "UPDATE_CONFIG",
      updates: { auto_copy: autoCopyToggle.checked }
    });
  });

  // Toggle Ghost mode
  ghostToggle.addEventListener("change", () => {
    chrome.runtime.sendMessage({
      action: "UPDATE_CONFIG",
      updates: { ghost_mode: ghostToggle.checked }
    });
  });

  // Adjust Opacity
  opacitySlider.addEventListener("input", () => {
    const val = opacitySlider.value;
    opacityVal.textContent = `${val}%`;
  });
  opacitySlider.addEventListener("change", () => {
    chrome.runtime.sendMessage({
      action: "UPDATE_CONFIG",
      updates: { opacity: parseFloat(opacitySlider.value) / 100 }
    });
  });

  // Action: Snip Region
  btnSnip.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: "TRIGGER_COMMAND", command: "snip_solve" });
    window.close();
  });

  // Action: Fullscreen Solve
  btnFull.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: "CAPTURE_FULLSCREEN" });
    window.close();
  });

  // Action: Toggle HUD
  btnToggleHud.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ action: "TRIGGER_COMMAND", command: "toggle_hud" });
    window.close();
  });

  // Open Options Page
  const goToOptions = () => {
    if (chrome.runtime.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else {
      const page = chrome.runtime.getManifest().options_ui?.page || "options.html";
      window.open(chrome.runtime.getURL(page));
    }
  };
  openSettings.addEventListener("click", goToOptions);
  optionsLink.addEventListener("click", (e) => {
    e.preventDefault();
    goToOptions();
  });
});
