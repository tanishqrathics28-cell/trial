/**
 * QuizLens Chrome Extension - Options Page Logic
 */

document.addEventListener("DOMContentLoaded", async () => {
  // Elements
  const tabBtns = document.querySelectorAll(".tab-btn");
  const tabContents = document.querySelectorAll(".tab-content");
  const saveBtn = document.getElementById("save-btn");
  const alertBanner = document.getElementById("alert-banner");

  // Providers inputs
  const grokKey = document.getElementById("grok-key");
  const toggleGrokPwd = document.getElementById("toggle-grok-pwd");
  const grokModel = document.getElementById("grok-model");
  const grokUrl = document.getElementById("grok-url");
  const testGrokBtn = document.getElementById("test-grok-btn");
  const grokFeedback = document.getElementById("grok-test-feedback");

  const groqKey = document.getElementById("groq-key");
  const toggleGroqPwd = document.getElementById("toggle-groq-pwd");
  const groqModel = document.getElementById("groq-model");
  const groqUrl = document.getElementById("groq-url");
  const testGroqBtn = document.getElementById("test-groq-btn");
  const groqFeedback = document.getElementById("groq-test-feedback");

  const geminiKey = document.getElementById("gemini-key");
  const toggleGeminiPwd = document.getElementById("toggle-gemini-pwd");
  const geminiModel = document.getElementById("gemini-model");
  const testGeminiBtn = document.getElementById("test-gemini-btn");
  const geminiFeedback = document.getElementById("gemini-test-feedback");

  const ollamaUrl = document.getElementById("ollama-url");
  const ollamaModel = document.getElementById("ollama-model");
  const ollamaKey = document.getElementById("ollama-key");
  const testOllamaBtn = document.getElementById("test-ollama-btn");
  const ollamaFeedback = document.getElementById("ollama-test-feedback");

  const qwenKey = document.getElementById("qwen-key");
  const qwenUrl = document.getElementById("qwen-url");
  const qwenModel = document.getElementById("qwen-model");
  const testQwenBtn = document.getElementById("test-qwen-btn");
  const qwenFeedback = document.getElementById("qwen-test-feedback");

  const openaiKey = document.getElementById("openai-key");
  const openaiUrl = document.getElementById("openai-url");
  const openaiModel = document.getElementById("openai-model");
  const testOpenaiBtn = document.getElementById("test-openai-btn");
  const openaiFeedback = document.getElementById("openai-test-feedback");

  const openrouterKey = document.getElementById("openrouter-key");
  const toggleOpenrouterPwd = document.getElementById("toggle-openrouter-pwd");
  const openrouterModel = document.getElementById("openrouter-model");
  const openrouterUrl = document.getElementById("openrouter-url");
  const testOpenrouterBtn = document.getElementById("test-openrouter-btn");
  const openrouterFeedback = document.getElementById("openrouter-test-feedback");

  // Preferences
  const prefAutoCopy = document.getElementById("pref-auto-copy");
  const prefGhost = document.getElementById("pref-ghost");
  const prefOpacity = document.getElementById("pref-opacity");
  const prefOpacityDisplay = document.getElementById("pref-opacity-display");
  const prefFontSize = document.getElementById("pref-font-size");
  const prefFontDisplay = document.getElementById("pref-font-display");

  // Populate live keyboard shortcuts for current OS / user customization
  const kbdToggle = document.getElementById("kbd-toggle-hud");
  const kbdAutoType = document.getElementById("kbd-auto-type");
  const kbdSnip = document.getElementById("kbd-snip-solve");
  const kbdFull = document.getElementById("kbd-fullscreen-solve");
  const isMac = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  const modDisplay = isMac ? "Cmd + Shift" : "Ctrl + Shift";
  if (kbdToggle) kbdToggle.textContent = `${modDisplay} + H`;
  if (kbdSnip) kbdSnip.textContent = `${modDisplay} + S`;
  if (kbdFull) kbdFull.textContent = `${modDisplay} + F`;
  if (kbdAutoType) kbdAutoType.textContent = isMac ? "Option + Shift + V" : "Alt + Shift + V";

  if (chrome.commands?.getAll) {
    chrome.commands.getAll((commands) => {
      if (!Array.isArray(commands)) return;
      const byName = Object.fromEntries(commands.map(c => [c.name, c.shortcut]));
      if (kbdToggle && byName.toggle_hud) kbdToggle.textContent = byName.toggle_hud;
      if (kbdSnip && byName.snip_solve) kbdSnip.textContent = byName.snip_solve;
      if (kbdFull && byName.fullscreen_solve) kbdFull.textContent = byName.fullscreen_solve;
      if (kbdAutoType && byName.auto_type) kbdAutoType.textContent = byName.auto_type;
    });
  }

  let activeProvider = "gemini";

  // Tab switching
  tabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      tabBtns.forEach(b => b.classList.remove("active"));
      tabContents.forEach(c => c.classList.remove("active"));

      btn.classList.add("active");
      activeProvider = btn.getAttribute("data-tab");
      const targetContent = document.getElementById(`tab-${activeProvider}`);
      if (targetContent) targetContent.classList.add("active");
    });
  });

  // Toggle password visibility
  if (toggleGrokPwd) {
    toggleGrokPwd.addEventListener("click", () => {
      grokKey.type = grokKey.type === "password" ? "text" : "password";
    });
  }
  if (toggleGroqPwd) {
    toggleGroqPwd.addEventListener("click", () => {
      groqKey.type = groqKey.type === "password" ? "text" : "password";
    });
  }
  if (toggleOpenrouterPwd) {
    toggleOpenrouterPwd.addEventListener("click", () => {
      openrouterKey.type = openrouterKey.type === "password" ? "text" : "password";
    });
  }
  toggleGeminiPwd.addEventListener("click", () => {
    geminiKey.type = geminiKey.type === "password" ? "text" : "password";
  });

  // Slider displays
  prefOpacity.addEventListener("input", () => {
    prefOpacityDisplay.textContent = `${prefOpacity.value}%`;
  });

  prefFontSize.addEventListener("input", () => {
    prefFontDisplay.textContent = `${prefFontSize.value}px`;
  });

  function showAlert(message, isSuccess = true) {
    alertBanner.textContent = message;
    alertBanner.className = `alert-banner ${isSuccess ? "success" : "error"}`;
    alertBanner.style.display = "block";
    setTimeout(() => {
      alertBanner.style.display = "none";
    }, 3500);
  }

  // Load configuration
  chrome.runtime.sendMessage({ action: "GET_CONFIG" }, (config) => {
    if (!config) return;

    activeProvider = config.provider || "grok";
    tabBtns.forEach(b => {
      b.classList.toggle("active", b.getAttribute("data-tab") === activeProvider);
    });
    tabContents.forEach(c => {
      c.classList.toggle("active", c.id === `tab-${activeProvider}`);
    });

    // Populate values
    if (grokKey) grokKey.value = config.grok_api_key || "";
    if (grokModel) {
      const savedGrok = config.grok_model;
      const validGrok = savedGrok && typeof savedGrok === "string" && !savedGrok.includes("[object") && savedGrok !== "grok-2-vision-1212";
      if (validGrok) {
        if (!Array.from(grokModel.options).some(o => o.value === savedGrok)) {
          const opt = document.createElement("option");
          opt.value = savedGrok;
          opt.textContent = savedGrok;
          grokModel.prepend(opt);
        }
        grokModel.value = savedGrok;
      } else {
        grokModel.value = "grok-4";
      }
    }
    if (grokUrl) grokUrl.value = config.grok_base_url || "https://api.x.ai/v1";

    if (groqKey) groqKey.value = config.groq_api_key || "";
    if (groqModel) {
      const savedGroq = config.groq_model;
      if (savedGroq && typeof savedGroq === "string" && !savedGroq.includes("[object") && !savedGroq.includes("llama-4-")) {
        if (!Array.from(groqModel.options).some(o => o.value === savedGroq)) {
          const opt = document.createElement("option");
          opt.value = savedGroq;
          opt.textContent = savedGroq;
          groqModel.prepend(opt);
        }
        groqModel.value = savedGroq;
      } else {
        groqModel.value = "qwen/qwen3.8-27b";
      }
    }
    if (groqUrl) groqUrl.value = config.groq_base_url || "https://api.groq.com/openai/v1";

    if (openrouterKey) openrouterKey.value = config.openrouter_api_key || "";
    if (openrouterModel) {
      const savedOr = config.openrouter_model;
      const validOption = savedOr && typeof savedOr === "string" && !savedOr.includes("[object") &&
        Array.from(openrouterModel.options).some(o => o.value === savedOr);
      openrouterModel.value = validOption ? savedOr : "google/gemma-4-31b-it:free";
    }
    if (openrouterUrl) openrouterUrl.value = config.openrouter_base_url || "https://openrouter.ai/api/v1";

    geminiKey.value = config.gemini_api_key || "";
    if (config.gemini_model) geminiModel.value = config.gemini_model;

    ollamaUrl.value = config.ollama_base_url || "http://localhost:11434";
    ollamaModel.value = config.ollama_model || "llava";
    ollamaKey.value = config.ollama_api_key || "";

    qwenKey.value = config.qwen_api_key || "";
    qwenUrl.value = config.qwen_base_url || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
    qwenModel.value = config.qwen_model || "qwen-vl-max";

    openaiKey.value = config.openai_api_key || "";
    openaiUrl.value = config.openai_base_url || "https://api.openai.com/v1";
    openaiModel.value = config.openai_model || "gpt-4o-mini";

    prefAutoCopy.checked = !!config.auto_copy;
    prefGhost.checked = !!config.ghost_mode;

    const op = Math.round((config.opacity || 0.9) * 100);
    prefOpacity.value = op;
    prefOpacityDisplay.textContent = `${op}%`;

    const fs = config.font_size || 13;
    prefFontSize.value = fs;
    prefFontDisplay.textContent = `${fs}px`;
  });

  function buildConfigUpdates(overrideProvider) {
    return {
      provider: overrideProvider || activeProvider,
      grok_api_key: grokKey ? grokKey.value.trim() : "",
      grok_model: grokModel ? grokModel.value : "grok-4",
      grok_base_url: grokUrl ? grokUrl.value.trim() : "https://api.x.ai/v1",
      groq_api_key: groqKey ? groqKey.value.trim() : "",
      groq_model: (groqModel && groqModel.value && !groqModel.value.includes("[object")) ? groqModel.value : "qwen/qwen3.8-27b",
      groq_base_url: groqUrl ? groqUrl.value.trim() : "https://api.groq.com/openai/v1",
      openrouter_api_key: openrouterKey ? openrouterKey.value.trim() : "",
      openrouter_model: (openrouterModel && openrouterModel.value && !openrouterModel.value.includes("[object")) ? openrouterModel.value : "google/gemma-4-31b-it:free",
      openrouter_base_url: openrouterUrl ? openrouterUrl.value.trim() : "https://openrouter.ai/api/v1",
      gemini_api_key: geminiKey.value.trim(),
      gemini_model: geminiModel.value,
      ollama_base_url: ollamaUrl.value.trim(),
      ollama_model: ollamaModel.value.trim(),
      ollama_api_key: ollamaKey.value.trim(),
      qwen_api_key: qwenKey.value.trim(),
      qwen_base_url: qwenUrl.value.trim(),
      qwen_model: qwenModel.value.trim(),
      openai_api_key: openaiKey.value.trim(),
      openai_base_url: openaiUrl.value.trim(),
      openai_model: openaiModel.value.trim(),
      auto_copy: prefAutoCopy.checked,
      ghost_mode: prefGhost.checked,
      opacity: parseFloat(prefOpacity.value) / 100,
      font_size: parseInt(prefFontSize.value, 10)
    };
  }

  function saveAllSettings({ silent = false, overrideProvider = null } = {}) {
    const updates = buildConfigUpdates(overrideProvider);
    chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates }, (res) => {
      if (!silent) {
        if (res && res.success) {
          showAlert("Settings saved successfully!");
        } else {
          showAlert("Failed to save settings.", false);
        }
      }
    });
  }

  // Auto-save API keys when entered/changed so keys are never lost if user forgets to click Save
  [
    [grokKey, "grok"],
    [groqKey, "groq"],
    [openrouterKey, "openrouter"],
    [geminiKey, "gemini"],
    [qwenKey, "qwen"],
    [openaiKey, "openai"]
  ].forEach(([el, prov]) => {
    if (!el) return;
    let inputSaveTimer = null;
    const triggerAutoSave = () => {
      const val = el.value.trim();
      if (val) {
        saveAllSettings({ silent: true, overrideProvider: prov });
      }
    };
    el.addEventListener("change", triggerAutoSave);
    el.addEventListener("input", () => {
      if (inputSaveTimer) clearTimeout(inputSaveTimer);
      inputSaveTimer = setTimeout(triggerAutoSave, 300);
    });
  });

  // Save Settings
  saveBtn.addEventListener("click", () => saveAllSettings({ silent: false }));

  // Test Buttons
  if (testGrokBtn) {
    testGrokBtn.addEventListener("click", () => {
      grokFeedback.textContent = "Testing xAI Grok connection...";
      grokFeedback.className = "test-feedback";
      chrome.runtime.sendMessage({
        action: "TEST_CONNECTION",
        provider: "grok",
        config: {
          grok_api_key: grokKey.value.trim(),
          grok_model: grokModel.value,
          grok_base_url: grokUrl.value.trim()
        }
      }, (res) => {
        grokFeedback.textContent = res.message;
        grokFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
        if (res.success) {
          if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
            const chosen = res.detectedModel || grokModel.value;
            grokModel.innerHTML = "";
            res.availableModels.forEach(m => {
              const opt = document.createElement("option");
              opt.value = m;
              opt.textContent = m + (m === chosen ? " (⚡ Active)" : "");
              grokModel.appendChild(opt);
            });
            grokModel.value = chosen;
          } else if (res.detectedModel) {
            grokModel.value = res.detectedModel;
          }
          saveAllSettings({ silent: true, overrideProvider: "grok" });
          showAlert("xAI Grok connected & saved!");
        }
      });
    });
  }

  if (testGroqBtn) {
    testGroqBtn.addEventListener("click", () => {
      groqFeedback.textContent = "Testing Groq Cloud connection...";
      groqFeedback.className = "test-feedback";
      chrome.runtime.sendMessage({
        action: "TEST_CONNECTION",
        provider: "groq",
        config: {
          groq_api_key: groqKey.value.trim(),
          groq_model: groqModel.value,
          groq_base_url: groqUrl.value.trim()
        }
      }, (res) => {
        groqFeedback.textContent = res.message;
        groqFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
        if (res.success) {
          if (res.detectedVisionModel && typeof res.detectedVisionModel === "string" && !res.detectedVisionModel.includes("[object")) {
            let exists = Array.from(groqModel.options).some(o => o.value === res.detectedVisionModel);
            if (!exists) {
              const opt = document.createElement("option");
              opt.value = res.detectedVisionModel;
              opt.textContent = `${res.detectedVisionModel} (⚡ Active Vision)`;
              groqModel.prepend(opt);
            }
            groqModel.value = res.detectedVisionModel;
          }
          saveAllSettings({ silent: true, overrideProvider: "groq" });
          showAlert("Groq connected & saved!");
        }
      });
    });
  }

  if (testOpenrouterBtn) {
    testOpenrouterBtn.addEventListener("click", () => {
      openrouterFeedback.textContent = "Testing OpenRouter connection...";
      openrouterFeedback.className = "test-feedback";
      chrome.runtime.sendMessage({
        action: "TEST_CONNECTION",
        provider: "openrouter",
        config: {
          openrouter_api_key: openrouterKey.value.trim(),
          openrouter_model: openrouterModel.value,
          openrouter_base_url: openrouterUrl.value.trim()
        }
      }, (res) => {
        openrouterFeedback.textContent = res.message;
        openrouterFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
        if (res.success) {
          if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
            const chosen = res.detectedModel || openrouterModel.value;
            openrouterModel.innerHTML = "";
            res.availableModels.forEach(m => {
              const opt = document.createElement("option");
              opt.value = m;
              opt.textContent = m + (m === chosen ? " (⚡ Active Free)" : "");
              openrouterModel.appendChild(opt);
            });
            openrouterModel.value = chosen;
          } else if (res.detectedModel) {
            openrouterModel.value = res.detectedModel;
          }
          saveAllSettings({ silent: true, overrideProvider: "openrouter" });
          showAlert("OpenRouter connected & saved!");
        }
      });
    });
  }

  testGeminiBtn.addEventListener("click", () => {
    geminiFeedback.textContent = "Testing Gemini connection...";
    geminiFeedback.className = "test-feedback";
    chrome.runtime.sendMessage({
      action: "TEST_CONNECTION",
      provider: "gemini",
      config: {
        gemini_api_key: geminiKey.value.trim(),
        gemini_model: geminiModel.value
      }
    }, (res) => {
      geminiFeedback.textContent = res.message;
      geminiFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
      
      if (res.success) {
        if (Array.isArray(res.availableModels) && res.availableModels.length > 0) {
          // Keep current selection or detected
          const chosen = res.detectedModel || geminiModel.value;
          geminiModel.innerHTML = "";
          res.availableModels.forEach(m => {
            const opt = document.createElement("option");
            opt.value = m;
            opt.textContent = m + (m.includes("flash") ? " (⚡ Recommended)" : "");
            geminiModel.appendChild(opt);
          });
          geminiModel.value = chosen;
        } else if (res.detectedModel) {
          geminiModel.value = res.detectedModel;
        }
        saveAllSettings({ silent: true, overrideProvider: "gemini" });
        showAlert("Gemini connected & saved!");
      }
    });
  });

  testOllamaBtn.addEventListener("click", () => {
    ollamaFeedback.textContent = "Testing Ollama server...";
    ollamaFeedback.className = "test-feedback";
    chrome.runtime.sendMessage({
      action: "TEST_CONNECTION",
      provider: "ollama",
      config: {
        ollama_base_url: ollamaUrl.value.trim(),
        ollama_model: ollamaModel.value.trim()
      }
    }, (res) => {
      ollamaFeedback.textContent = res.message;
      ollamaFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
      if (res.success) {
        saveAllSettings({ silent: true, overrideProvider: "ollama" });
        showAlert("Ollama connected & saved!");
      }
    });
  });

  testQwenBtn.addEventListener("click", () => {
    qwenFeedback.textContent = "Testing Qwen connection...";
    qwenFeedback.className = "test-feedback";
    chrome.runtime.sendMessage({
      action: "TEST_CONNECTION",
      provider: "qwen",
      config: {
        qwen_api_key: qwenKey.value.trim(),
        qwen_base_url: qwenUrl.value.trim(),
        qwen_model: qwenModel.value.trim()
      }
    }, (res) => {
      qwenFeedback.textContent = res.message;
      qwenFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
      if (res.success) {
        saveAllSettings({ silent: true, overrideProvider: "qwen" });
        showAlert("Qwen connected & saved!");
      }
    });
  });

  testOpenaiBtn.addEventListener("click", () => {
    openaiFeedback.textContent = "Testing OpenAI connection...";
    openaiFeedback.className = "test-feedback";
    chrome.runtime.sendMessage({
      action: "TEST_CONNECTION",
      provider: "openai",
      config: {
        openai_api_key: openaiKey.value.trim(),
        openai_base_url: openaiUrl.value.trim(),
        openai_model: openaiModel.value.trim()
      }
    }, (res) => {
      openaiFeedback.textContent = res.message;
      openaiFeedback.className = `test-feedback ${res.success ? "success" : "error"}`;
      if (res.success) {
        saveAllSettings({ silent: true, overrideProvider: "openai" });
        showAlert("OpenAI connected & saved!");
      }
    });
  });
});
