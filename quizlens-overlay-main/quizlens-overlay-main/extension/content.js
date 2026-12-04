/**
 * QuizLens Chrome Extension - Content Script
 * Injects Shadow DOM isolated HUD overlay, Snip Selector, and handles in-page interactions.
 */

(() => {
  // Prevent duplicate injection while still allowing recovery after extension reload
  const isTopFrame = window === window.top;
  if (
    window.__QUIZLENS_INITIALIZED__ &&
    typeof chrome !== "undefined" &&
    chrome.runtime?.id &&
    (!isTopFrame || document.getElementById("quizlens-extension-host"))
  ) {
    return;
  }
  window.__QUIZLENS_INITIALIZED__ = true;

  // Anti-Paste Blocker Neutralizer:
  // Assessment portals block Ctrl+V using capture phase listeners or element.onpaste.
  // We intercept paste, copy, cut, and contextmenu at window capture phase so paste is NEVER denied!
  ['paste', 'copy', 'cut'].forEach(evt => {
    window.addEventListener(evt, (e) => {
      e.stopImmediatePropagation();
    }, true);
    document.addEventListener(evt, (e) => {
      e.stopImmediatePropagation();
    }, true);
  });

  const unblockPaste = () => {
    if (typeof chrome === "undefined" || !chrome.runtime?.id) {
      clearInterval(unblockInterval);
      return;
    }
    try {
      document.onpaste = null;
      document.oncopy = null;
      document.oncut = null;
      if (document.body) {
        document.body.onpaste = null;
        document.body.oncopy = null;
      }
      document.querySelectorAll('[onpaste], [oncopy], [oncut]').forEach(el => {
        el.removeAttribute('onpaste');
        el.removeAttribute('oncopy');
        el.removeAttribute('oncut');
        el.onpaste = null;
        el.oncopy = null;
      });
    } catch (e) {}
  };
  const unblockInterval = setInterval(unblockPaste, 2500);
  unblockPaste();

  // State
  let armedForClickInjection = false;
  let codeToInject = "";

  function cleanCodeSnippet(code) {
    if (!code) return "";
    let s = String(code).trim();
    if (s.startsWith("```")) {
      s = s.replace(/^```[a-zA-Z0-9_+-]*\n?/, "").replace(/\n?```$/, "").trim();
    }
    return s;
  }

  function injectCodeIntoElement(targetEl, code) {
    if (!code) return false;
    let inserted = false;
    const cleanCode = cleanCodeSnippet(code);

    if (!targetEl) return false;

    // 1. Focus the target element
    try { targetEl.focus(); } catch(e) {}

    // 2. Monaco / CodeMirror hidden textarea DataTransfer paste event
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', cleanCode);
      const pasteEvt = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      });
      targetEl.dispatchEvent(pasteEvt);
    } catch(e) {}

    // 3. Native execCommand insertText
    try {
      document.execCommand('selectAll', false, null);
      if (document.execCommand('insertText', false, cleanCode)) {
        inserted = true;
      }
    } catch(e) {}

    // 4. Synthetic beforeinput + input event pipeline
    try {
      const beforeEvt = new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertFromPaste',
        data: cleanCode
      });
      targetEl.dispatchEvent(beforeEvt);
    } catch(e) {}

    // 5. React & HTMLTextAreaElement prototype value setter
    try {
      if (targetEl.tagName === 'TEXTAREA' || targetEl.tagName === 'INPUT') {
        const proto = targetEl.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        const setMethod = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const start = targetEl.selectionStart || 0;
        const end = targetEl.selectionEnd || 0;
        const currentVal = targetEl.value || "";
        const newVal = currentVal.substring(0, start) + cleanCode + currentVal.substring(end);

        if (setMethod) {
          setMethod.call(targetEl, newVal);
        } else {
          targetEl.value = newVal;
        }

        targetEl.selectionStart = targetEl.selectionEnd = start + cleanCode.length;
        targetEl.dispatchEvent(new Event('input', { bubbles: true }));
        targetEl.dispatchEvent(new Event('change', { bubbles: true }));
        inserted = true;
      }
    } catch(e) {}

    // 6. ContentEditable elements
    try {
      if (targetEl.isContentEditable) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount) {
          const range = sel.getRangeAt(0);
          range.deleteContents();
          range.insertNode(document.createTextNode(cleanCode));
          targetEl.dispatchEvent(new Event('input', { bubbles: true }));
          inserted = true;
        }
      }
    } catch(e) {}

    return inserted;
  }

  // Intercept click on editor when armed (active in ALL frames)
  document.addEventListener('click', async (e) => {
    if (!armedForClickInjection || !codeToInject) return;
    if (e.target && e.target.closest && e.target.closest('#quizlens-extension-host')) return;

    armedForClickInjection = false;
    let clickedTarget = e.target;

    // Direct background MAIN world injection (handles Monaco, CodeMirror, Ace in page context)
    let bgSuccess = false;
    try {
      const res = await chrome.runtime.sendMessage({
        action: "INJECT_CODE_MAIN_WORLD",
        code: codeToInject
      });
      if (res && res.success) bgSuccess = true;
    } catch(err) {}

    // If clicked on an element inside a Monaco editor or CodeMirror container, resolve to textarea
    const container = clickedTarget.closest('.monaco-editor, .CodeMirror, .ace_editor');
    if (container) {
      const innerEditor = container.querySelector('textarea, .inputarea');
      if (innerEditor) clickedTarget = innerEditor;
    }

    const localSuccess = injectCodeIntoElement(clickedTarget, codeToInject);

    if (bgSuccess || localSuccess) {
      if (typeof showToast === 'function') {
        showToast("✅ Code auto-typed successfully!");
      }
    } else {
      if (typeof showToast === 'function') {
        showToast("📋 Code in clipboard! Anti-paste bypassed — press Ctrl+V / Cmd+V");
      }
    }
  }, true);

  const isMacPlatform = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
  const MOD_SHORTCUT_PREFIX = isMacPlatform ? "Cmd+Shift" : "Ctrl+Shift";
  const SNIP_SHORTCUT_LABEL = `${MOD_SHORTCUT_PREFIX}+S`;
  const FULL_SHORTCUT_LABEL = `${MOD_SHORTCUT_PREFIX}+F`;
  const TOGGLE_SHORTCUT_LABEL = `${MOD_SHORTCUT_PREFIX}+H`;
  const AUTOTYPE_SHORTCUT_LABEL = "Alt+Shift+V";
  const PLACEHOLDER_ANSWER_TEXT = `Press ${SNIP_SHORTCUT_LABEL} to snip a question`;

  function matchShortcutCommand(e) {
    if (e.repeat) return null;
    if (typeof e.getModifierState === "function" && e.getModifierState("AltGraph")) {
      return null;
    }

    const code = e.code || "";
    const key = (e.key || "").toLowerCase();
    const hasAlt = e.altKey;
    const hasShift = e.shiftKey;
    const hasCmdOrCtrl = e.metaKey || e.ctrlKey;
    const isCmdOrCtrlOnly = hasCmdOrCtrl && !hasAlt;
    const isPureAlt = hasAlt && !hasCmdOrCtrl;
    const noModifiers = !hasCmdOrCtrl && !hasAlt && !hasShift;

    const isKey = (expectedCode, expectedChar) => code === expectedCode || key === expectedChar;

    // Toggle HUD:
    // 1. Ctrl+Shift+H (Windows/Linux) / Cmd+Shift+H (Mac)
    // 2. Alt+Shift+H / Alt+H / Alt+Z / Alt+` (or Option+... on Mac)
    // 3. F2 (unmodified single key)
    if (
      (isCmdOrCtrlOnly && hasShift && isKey("KeyH", "h")) ||
      (isPureAlt && (isKey("KeyH", "h") || isKey("KeyZ", "z") || code === "Backquote")) ||
      (noModifiers && code === "F2")
    ) {
      return "toggle_hud";
    }

    // Snip Region:
    // Ctrl+Shift+S (Windows/Linux) / Cmd+Shift+S (Mac), or Alt+Shift+S / Alt+S
    if (
      (isCmdOrCtrlOnly && hasShift && isKey("KeyS", "s")) ||
      (isPureAlt && isKey("KeyS", "s"))
    ) {
      return "snip_solve";
    }

    // Fullscreen / Visible Page Solve:
    // Ctrl+Shift+F (Windows/Linux) / Cmd+Shift+F (Mac), or Alt+Shift+F / Alt+F
    if (
      (isCmdOrCtrlOnly && hasShift && isKey("KeyF", "f")) ||
      (isPureAlt && isKey("KeyF", "f"))
    ) {
      return "fullscreen_solve";
    }

    // Auto-Type Code:
    // Alt+Shift+V / Alt+V, or Ctrl+Shift+V / Cmd+Shift+V
    if (
      (isPureAlt && isKey("KeyV", "v")) ||
      (isCmdOrCtrlOnly && hasShift && isKey("KeyV", "v"))
    ) {
      return "auto_type";
    }

    return null;
  }

  if (!isTopFrame) {
    // Forward shortcuts pressed inside iframes (e.g. embedded quiz/code editors) to background
    const handleSubframeKeydown = (e) => {
      const cmd = matchShortcutCommand(e);
      if (!cmd) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      try {
        const res = chrome.runtime.sendMessage({ action: "TRIGGER_COMMAND", command: cmd });
        if (res && typeof res.catch === "function") res.catch(() => {});
      } catch (_) {}
      return false;
    };
    window.addEventListener("keydown", handleSubframeKeydown, true);
    document.addEventListener("keydown", handleSubframeKeydown, true);

    // Child iframe listener for injected code from top frame HUD
    chrome.runtime.onMessage.addListener((message) => {
      if (message.action === "EXECUTE_CODE_INJECTION" && message.code) {
        codeToInject = cleanCodeSnippet(message.code);
        armedForClickInjection = true;
        const ed = document.querySelector('.monaco-editor textarea, .CodeMirror textarea, .ace_text-input, textarea:focus, [contenteditable="true"]:focus, textarea');
        if (ed) injectCodeIntoElement(ed, codeToInject);
      }
    });
    return; // Sub-frames handle injection and shortcut forwarding but do not render duplicate HUD
  }

  let config = {
    opacity: 0.9,
    font_size: 13,
    auto_copy: true,
    ghost_mode: false,
    compact_mode: false
  };

  let historyStack = [];
  let currentHistoryIdx = 0;
  let isHudVisible = false;
  let isMinimized = false;
  let isSnapping = false;

  // Remove any stale orphaned HUD host left over from a previous extension reload
  document.querySelectorAll("#quizlens-extension-host").forEach((el) => el.remove());

  // Create isolated Host & Shadow Root
  const host = document.createElement("div");
  host.id = "quizlens-extension-host";
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });

  // Inject Styles into Shadow Root
  const style = document.createElement("style");
  style.textContent = `
    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      user-select: none;
    }

    /* Floating HUD Window */
    .ql-hud {
      position: fixed;
      top: 30px;
      right: 30px;
      width: 320px;
      min-height: 200px;
      max-height: 80vh;
      display: flex;
      flex-direction: column;
      background: rgba(15, 23, 42, 0.88);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 14px;
      box-shadow: 0 16px 36px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.05);
      color: #f1f5f9;
      pointer-events: auto;
      z-index: 2147483647;
      transition: opacity 0.15s ease, transform 0.15s ease, border-color 0.2s ease, background 0.2s ease;
      overflow: hidden;
    }

    /* Ghost Mode */
    .ql-hud.ghost-mode {
      background: rgba(10, 15, 29, 0.12) !important;
      backdrop-filter: none !important;
      -webkit-backdrop-filter: none !important;
      border-color: rgba(255, 255, 255, 0.08) !important;
      box-shadow: none !important;
    }

    .ql-hud.ghost-mode .ql-header {
      opacity: 0.15;
      transition: opacity 0.2s;
    }
    .ql-hud.ghost-mode:hover .ql-header {
      opacity: 0.9;
    }

    /* Minimized Micro Pill */
    .ql-hud.minimized {
      min-height: unset;
      height: 38px;
      width: 140px;
      border-radius: 20px;
      overflow: hidden;
    }
    .ql-hud.minimized .ql-body,
    .ql-hud.minimized .ql-footer {
      display: none !important;
    }

    /* Header Bar */
    .ql-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 12px;
      background: rgba(255, 255, 255, 0.04);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      cursor: grab;
    }
    .ql-header:active {
      cursor: grabbing;
    }

    .ql-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.5px;
      color: #93c5fd;
      text-transform: uppercase;
    }

    .ql-sparkle {
      width: 8px;
      height: 8px;
      background: #34d399;
      border-radius: 50%;
      box-shadow: 0 0 8px #34d399;
    }

    .ql-actions {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .ql-btn-icon {
      background: transparent;
      border: none;
      color: #94a3b8;
      width: 24px;
      height: 24px;
      border-radius: 6px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 13px;
      transition: all 0.15s ease;
    }
    .ql-btn-icon:hover {
      background: rgba(255, 255, 255, 0.1);
      color: #ffffff;
    }
    .ql-btn-icon.active {
      color: #34d399;
      background: rgba(52, 211, 153, 0.15);
    }

    /* Body */
    .ql-body {
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      overflow-y: auto;
      max-height: calc(80vh - 80px);
    }

    /* Tag & Status Row */
    .ql-meta-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .ql-badge {
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.6px;
      padding: 2px 7px;
      border-radius: 6px;
      text-transform: uppercase;
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .ql-badge.mcq {
      background: rgba(56, 189, 248, 0.18);
      color: #38bdf8;
      border: 1px solid rgba(56, 189, 248, 0.35);
    }
    .ql-badge.typing {
      background: rgba(168, 85, 247, 0.18);
      color: #c084fc;
      border: 1px solid rgba(168, 85, 247, 0.35);
    }
    .ql-badge.coding {
      background: rgba(16, 185, 129, 0.22);
      color: #34d399;
      border: 1px solid rgba(52, 211, 153, 0.45);
    }
    .ql-badge.idle {
      background: rgba(148, 163, 184, 0.15);
      color: #94a3b8;
      border: 1px solid rgba(148, 163, 184, 0.25);
    }

    .ql-status {
      font-size: 11px;
      color: #94a3b8;
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .ql-spinner {
      width: 12px;
      height: 12px;
      border: 2px solid rgba(255, 255, 255, 0.2);
      border-top-color: #38bdf8;
      border-radius: 50%;
      animation: ql-spin 0.8s linear infinite;
    }
    @keyframes ql-spin {
      to { transform: rotate(360deg); }
    }

    /* Question Summary */
    .ql-summary {
      font-size: 12px;
      color: #cbd5e1;
      line-height: 1.4;
      font-weight: 400;
      opacity: 0.9;
    }

    /* Correct Answer Box */
    .ql-answer-card {
      background: rgba(16, 185, 129, 0.12);
      border: 1px solid rgba(52, 211, 153, 0.35);
      border-radius: 8px;
      padding: 10px 12px;
      cursor: pointer;
      position: relative;
      transition: background 0.15s, border-color 0.15s, transform 0.05s;
    }
    .ql-answer-card:hover {
      background: rgba(16, 185, 129, 0.2);
      border-color: rgba(52, 211, 153, 0.6);
    }
    .ql-answer-card:active {
      transform: scale(0.99);
    }

    .ql-answer-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: #6ee7b7;
      font-weight: 700;
      margin-bottom: 4px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .ql-answer-text {
      font-weight: 700;
      color: #ffffff;
      line-height: 1.35;
      word-break: break-word;
      user-select: text;
      white-space: pre-wrap;
    }
    .ql-answer-text.is-code {
      font-family: ui-monospace, "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
      font-weight: 500;
      font-size: 11px;
      line-height: 1.45;
      background: rgba(0, 0, 0, 0.4);
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      max-height: 260px;
      overflow-y: auto;
      overflow-x: auto;
      tab-size: 4;
    }

    .ql-copy-hint {
      font-size: 9px;
      color: #34d399;
      opacity: 0.8;
      font-weight: normal;
    }

    /* Explanation */
    .ql-explanation-box {
      font-size: 11px;
      color: #94a3b8;
      line-height: 1.45;
      padding: 6px 8px;
      background: rgba(0, 0, 0, 0.2);
      border-radius: 6px;
      user-select: text;
      border-left: 2px solid #38bdf8;
    }

    /* Quick Toolbar */
    .ql-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-top: 4px;
      border-top: 1px solid rgba(255, 255, 255, 0.06);
    }

    .ql-tool-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .ql-btn-tool {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: #e2e8f0;
      font-size: 11px;
      padding: 4px 8px;
      border-radius: 6px;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 4px;
      transition: all 0.15s ease;
    }
    .ql-btn-tool:hover {
      background: rgba(255, 255, 255, 0.15);
      border-color: rgba(255, 255, 255, 0.2);
    }
    .ql-btn-tool.ql-btn-autotype {
      background: rgba(16, 185, 129, 0.2) !important;
      color: #34d399 !important;
      border-color: rgba(52, 211, 153, 0.45) !important;
      font-weight: 700;
    }
    .ql-btn-tool.ql-btn-autotype:hover {
      background: rgba(16, 185, 129, 0.35) !important;
      border-color: rgba(52, 211, 153, 0.8) !important;
    }

    /* Inline API Key Quick-Setup (no tab switch needed) */
    .ql-key-setup {
      display: none;
      flex-direction: column;
      gap: 6px;
      padding: 8px;
      background: rgba(15, 23, 42, 0.75);
      border: 1px solid rgba(56, 189, 248, 0.35);
      border-radius: 8px;
    }
    .ql-key-setup-label {
      font-size: 10px;
      color: #93c5fd;
      font-weight: 600;
    }
    .ql-key-setup-row {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .ql-key-input {
      flex: 1;
      min-width: 0;
      background: rgba(2, 6, 23, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.35);
      border-radius: 6px;
      color: #f8fafc;
      font-size: 11px;
      padding: 5px 8px;
      outline: none;
      user-select: text !important;
      pointer-events: auto !important;
    }
    .ql-key-input:focus {
      border-color: #38bdf8;
    }

    /* Footer: History & Controls */
    .ql-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 6px 12px;
      background: rgba(0, 0, 0, 0.25);
      border-top: 1px solid rgba(255, 255, 255, 0.06);
      font-size: 11px;
      color: #94a3b8;
    }

    .ql-hist-nav {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .ql-btn-nav {
      background: transparent;
      border: none;
      color: #94a3b8;
      cursor: pointer;
      font-size: 12px;
      padding: 2px 4px;
      border-radius: 4px;
    }
    .ql-btn-nav:hover:not(:disabled) {
      color: #ffffff;
      background: rgba(255, 255, 255, 0.1);
    }
    .ql-btn-nav:disabled {
      opacity: 0.3;
      cursor: default;
    }

    .ql-slider-container {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .ql-slider {
      width: 55px;
      height: 4px;
      accent-color: #38bdf8;
      cursor: pointer;
    }

    /* Snip Selector Overlay */
    .ql-snip-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100vw;
      height: 100vh;
      background: rgba(0, 0, 0, 0.35);
      cursor: crosshair;
      z-index: 2147483646;
      pointer-events: auto;
    }

    .ql-snip-box {
      position: absolute;
      border: 2px dashed #38bdf8;
      background: rgba(56, 189, 248, 0.12);
      box-shadow: 0 0 0 99999px rgba(0, 0, 0, 0.45);
      pointer-events: none;
    }

    .ql-snip-dimensions {
      position: absolute;
      top: -24px;
      left: 0;
      background: #0f172a;
      color: #38bdf8;
      font-size: 10px;
      padding: 2px 6px;
      border-radius: 4px;
      border: 1px solid #38bdf8;
      font-family: monospace;
      white-space: nowrap;
    }

    /* Toast Notification */
    .ql-toast {
      position: absolute;
      bottom: 12px;
      left: 50%;
      transform: translateX(-50%);
      background: #10b981;
      color: #ffffff;
      font-size: 11px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 20px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .ql-toast.show {
      opacity: 1;
      transform: translateX(-50%) translateY(-6px);
    }
  `;
  shadow.appendChild(style);

  // Build HUD HTML structure (hidden by default until triggered via shortcut/popup/menu)
  const hud = document.createElement("div");
  hud.className = "ql-hud";
  hud.style.display = "none";
  hud.innerHTML = `
    <!-- Header -->
    <div class="ql-header" id="ql-drag-handle">
      <div class="ql-title">
        <span class="ql-sparkle"></span>
        <span>QuizLens</span>
      </div>
      <div class="ql-actions">
        <button class="ql-btn-icon" id="ql-btn-snip" title="Snip Question (${SNIP_SHORTCUT_LABEL})">✂</button>
        <button class="ql-btn-icon" id="ql-btn-full" title="Solve Visible Page (${FULL_SHORTCUT_LABEL})">🖥</button>
        <button class="ql-btn-icon" id="ql-btn-ghost" title="Toggle Ghost Mode">👻</button>
        <button class="ql-btn-icon" id="ql-btn-min" title="Minimize/Restore">_</button>
        <button class="ql-btn-icon" id="ql-btn-close" title="Close HUD (${TOGGLE_SHORTCUT_LABEL})">✕</button>
      </div>
    </div>

    <!-- Body -->
    <div class="ql-body" id="ql-body-content">
      <div class="ql-meta-row">
        <span class="ql-badge idle" id="ql-type-badge">IDLE</span>
        <div class="ql-status" id="ql-status-text">Ready</div>
      </div>

      <div class="ql-summary" id="ql-summary-text">
        Snip any quiz area with <b>${SNIP_SHORTCUT_LABEL}</b>, capture page with <b>${FULL_SHORTCUT_LABEL}</b>, or highlight text.
      </div>

      <div class="ql-answer-card" id="ql-answer-card">
        <div class="ql-answer-label">
          <span>Correct Answer</span>
          <span class="ql-copy-hint" id="ql-copy-hint">Click to copy</span>
        </div>
        <div class="ql-answer-text" id="ql-answer-text">${PLACEHOLDER_ANSWER_TEXT}</div>
      </div>

      <div class="ql-key-setup" id="ql-key-setup">
        <div class="ql-key-setup-label">Paste API Key (Free Groq gsk_... or xAI Grok xai-...)</div>
        <div class="ql-key-setup-row">
          <input type="password" class="ql-key-input" id="ql-inline-key" placeholder="gsk_... or xai-..." autocomplete="off" />
          <button class="ql-btn-tool ql-btn-autotype" id="ql-inline-save">Save & Solve</button>
        </div>
      </div>

      <div class="ql-explanation-box" id="ql-explanation-box" style="display: none;">
        <span id="ql-explanation-text"></span>
      </div>

      <div class="ql-toolbar">
        <div class="ql-tool-group">
          <button class="ql-btn-tool" id="ql-btn-tool-snip">✂ Snip</button>
          <button class="ql-btn-tool" id="ql-btn-tool-full">🖥 Full Page</button>
          <button class="ql-btn-tool ql-btn-autotype" id="ql-btn-tool-autotype" title="Bypasses paste blocking by directly typing code into editor (${AUTOTYPE_SHORTCUT_LABEL})">⌨️ Auto-Type</button>
        </div>
        <div class="ql-tool-group">
          <button class="ql-btn-icon" id="ql-font-dec" title="Smaller font">A-</button>
          <button class="ql-btn-icon" id="ql-font-inc" title="Larger font">A+</button>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="ql-footer">
      <div class="ql-hist-nav">
        <button class="ql-btn-nav" id="ql-hist-prev" title="Previous question" disabled>‹</button>
        <span id="ql-hist-counter">0 / 0</span>
        <button class="ql-btn-nav" id="ql-hist-next" title="Next question" disabled>›</button>
      </div>
      <div class="ql-slider-container">
        <span style="font-size: 10px;">Opacity</span>
        <input type="range" class="ql-slider" id="ql-opacity-slider" min="10" max="100" value="90" />
      </div>
    </div>

    <!-- Toast -->
    <div class="ql-toast" id="ql-toast">Copied to clipboard!</div>
  `;
  shadow.appendChild(hud);

  // Element References
  const dragHandle = shadow.getElementById("ql-drag-handle");
  const typeBadge = shadow.getElementById("ql-type-badge");
  const statusText = shadow.getElementById("ql-status-text");
  const summaryText = shadow.getElementById("ql-summary-text");
  const answerCard = shadow.getElementById("ql-answer-card");
  const answerText = shadow.getElementById("ql-answer-text");
  const copyHint = shadow.getElementById("ql-copy-hint");
  const keySetupBox = shadow.getElementById("ql-key-setup");
  const inlineKeyInput = shadow.getElementById("ql-inline-key");
  const inlineSaveBtn = shadow.getElementById("ql-inline-save");
  const explanationBox = shadow.getElementById("ql-explanation-box");
  const explanationText = shadow.getElementById("ql-explanation-text");
  const opacitySlider = shadow.getElementById("ql-opacity-slider");
  const histPrevBtn = shadow.getElementById("ql-hist-prev");
  const histNextBtn = shadow.getElementById("ql-hist-next");
  const histCounter = shadow.getElementById("ql-hist-counter");
  const toast = shadow.getElementById("ql-toast");
  const ghostBtn = shadow.getElementById("ql-btn-ghost");
  const minBtn = shadow.getElementById("ql-btn-min");
  const closeBtn = shadow.getElementById("ql-btn-close");
  const snipBtn = shadow.getElementById("ql-btn-snip");
  const fullBtn = shadow.getElementById("ql-btn-full");
  const toolSnipBtn = shadow.getElementById("ql-btn-tool-snip");
  const toolFullBtn = shadow.getElementById("ql-btn-tool-full");
  const toolAutoTypeBtn = shadow.getElementById("ql-btn-tool-autotype");
  const fontIncBtn = shadow.getElementById("ql-font-inc");
  const fontDecBtn = shadow.getElementById("ql-font-dec");

  // Show Toast
  let toastTimer = null;
  function showToast(msg = "Copied to clipboard!") {
    toast.textContent = msg;
    toast.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1800);
  }

  // Copy text to clipboard
  async function copyToClipboard(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied to clipboard!");
    } catch (e) {
      // Fallback
      const input = document.createElement("textarea");
      input.value = text;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      showToast("Copied to clipboard!");
    }
  }

  // Set HUD Status
  let statusWatchdog = null;
  function clearStatusWatchdog() {
    if (statusWatchdog) {
      clearTimeout(statusWatchdog);
      statusWatchdog = null;
    }
  }

  function setStatus(status, detail) {
    clearStatusWatchdog();
    if (status === "capturing") {
      typeBadge.className = "ql-badge idle";
      typeBadge.textContent = "CAPTURING";
      statusText.innerHTML = `<span class="ql-spinner"></span> Capturing...`;
      summaryText.textContent = "Capturing visible screen...";
      answerText.classList.remove("is-code");
      answerText.textContent = "Freezing view...";
      if (keySetupBox) keySetupBox.style.display = "none";
      explanationBox.style.display = "none";
      statusWatchdog = setTimeout(() => {
        renderResult({ success: false, error: "Capture timed out. Click Snip or Full Page to retry." });
      }, 25000);
    } else if (status === "solving") {
      typeBadge.className = "ql-badge idle";
      typeBadge.textContent = "SOLVING";
      statusText.innerHTML = `<span class="ql-spinner"></span> Analyzing AI...`;
      summaryText.textContent = detail || "Analyzing question with AI...";
      answerText.classList.remove("is-code");
      answerText.textContent = detail ? "Retrying automatically..." : "Determining answer...";
      if (keySetupBox) keySetupBox.style.display = "none";
      explanationBox.style.display = "none";
      statusWatchdog = setTimeout(() => {
        renderResult({ success: false, error: "AI request timed out. Check your API key or network and retry." });
      }, 45000);
    } else if (status === "ready") {
      statusText.textContent = "Ready";
    } else if (status === "error") {
      typeBadge.className = "ql-badge idle";
      typeBadge.textContent = "ERROR";
      statusText.textContent = "Error";
      answerText.classList.remove("is-code");
      answerText.textContent = detail || "Failed to solve.";
    }
  }

  // Render Solved Result on HUD
  let lastResultWasKeyError = false;
  let lastSolveRequest = null;

  function detectProviderFromKey(rawKey) {
    const k = (rawKey || "").trim();
    if (k.startsWith("xai-")) return { provider: "grok", updates: { provider: "grok", grok_api_key: k } };
    if (k.startsWith("sk-or-")) return { provider: "openrouter", updates: { provider: "openrouter", openrouter_api_key: k } };
    if (k.startsWith("AIza")) return { provider: "gemini", updates: { provider: "gemini", gemini_api_key: k } };
    return { provider: "groq", updates: { provider: "groq", groq_api_key: k } };
  }

  function renderResult(result, { skipAutoCopy = false } = {}) {
    clearStatusWatchdog();
    if (!result) return;
    if (!result.success) {
      const errMsg = result.error || "Solving failed.";
      lastResultWasKeyError = /api key|forbidden|unauthorized|401|403/i.test(errMsg);
      setStatus("error", errMsg);
      summaryText.textContent = errMsg;
      answerText.textContent = lastResultWasKeyError ? "Paste your API key below (or click to open Settings)" : "No answer available";
      if (copyHint) copyHint.textContent = lastResultWasKeyError ? "Open Settings" : "Click to copy";
      if (keySetupBox) keySetupBox.style.display = lastResultWasKeyError ? "flex" : "none";
      explanationBox.style.display = "none";
      return;
    }
    lastResultWasKeyError = false;
    if (keySetupBox) keySetupBox.style.display = "none";
    if (copyHint) copyHint.textContent = "Click to copy";

    statusText.textContent = result.provider ? `Solved via ${result.provider}` : "Solved";
    const qType = (result.type || "MCQ").toUpperCase();
    const ans = result.correct_answer || "";
    const isCode = qType === "CODING" || ans.includes("#include") || ans.includes("class Solution") || ans.includes("int main") || ans.includes("std::") || ans.includes("vector<") || ans.includes("def ");

    if (isCode) {
      typeBadge.className = "ql-badge coding";
      typeBadge.textContent = ans.includes("#include") || ans.includes("std::") || ans.includes("cout") ? "[C++ CODE]" : "[CODING]";
      answerText.classList.add("is-code");
    } else {
      typeBadge.className = `ql-badge ${qType === "MCQ" ? "mcq" : "typing"}`;
      typeBadge.textContent = `[${qType}]`;
      answerText.classList.remove("is-code");
    }

    summaryText.textContent = result.question_summary || "Quiz Question";
    answerText.textContent = ans || "No answer extracted";

    if (result.explanation) {
      explanationText.textContent = result.explanation;
      explanationBox.style.display = "block";
    } else {
      explanationBox.style.display = "none";
    }

    // Auto copy if enabled
    if (!skipAutoCopy && config.auto_copy && result.copy_text) {
      copyToClipboard(result.copy_text);
    }
  }

  // Update History Display
  function updateHistoryNav() {
    if (!historyStack.length) {
      histCounter.textContent = "0 / 0";
      histPrevBtn.disabled = true;
      histNextBtn.disabled = true;
      return;
    }
    histCounter.textContent = `${currentHistoryIdx + 1} / ${historyStack.length}`;
    histPrevBtn.disabled = currentHistoryIdx >= historyStack.length - 1;
    histNextBtn.disabled = currentHistoryIdx <= 0;
  }

  // Load and apply initial config & history
  chrome.runtime.sendMessage({ action: "GET_CONFIG" }, (cfg) => {
    if (cfg) {
      config = { ...config, ...cfg };
      applyAppearance();
    }
  });

  chrome.runtime.sendMessage({ action: "GET_HISTORY" }, (history) => {
    const cleanHistory = Array.isArray(history) ? history.filter(item => item && item.success) : [];
    if (cleanHistory.length > 0) {
      historyStack = cleanHistory;
      currentHistoryIdx = 0;
      renderResult(historyStack[0], { skipAutoCopy: true });
      updateHistoryNav();
    }
  });

  // Apply appearance (opacity, font size, ghost mode)
  function applyAppearance() {
    hud.style.opacity = config.opacity;
    opacitySlider.value = Math.round(config.opacity * 100);
    answerText.style.fontSize = `${config.font_size}px`;
    summaryText.style.fontSize = `${Math.max(10, config.font_size - 1)}px`;
    explanationText.style.fontSize = `${Math.max(10, config.font_size - 2)}px`;

    if (config.ghost_mode) {
      hud.classList.add("ghost-mode");
      ghostBtn.classList.add("active");
    } else {
      hud.classList.remove("ghost-mode");
      ghostBtn.classList.remove("active");
    }
  }

  // Drag & Move HUD Handling
  let isDragging = false;
  let dragStartX, dragStartY, initialLeft, initialTop;

  dragHandle.addEventListener("mousedown", (e) => {
    if (e.target.closest(".ql-actions")) return;
    isDragging = true;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    const rect = hud.getBoundingClientRect();
    initialLeft = rect.left;
    initialTop = rect.top;

    hud.style.right = "auto";
    hud.style.left = `${initialLeft}px`;
    hud.style.top = `${initialTop}px`;

    const onMouseMove = (ev) => {
      if (!isDragging) return;
      const dx = ev.clientX - dragStartX;
      const dy = ev.clientY - dragStartY;
      const newLeft = Math.max(10, Math.min(window.innerWidth - hud.offsetWidth - 10, initialLeft + dx));
      const newTop = Math.max(10, Math.min(window.innerHeight - hud.offsetHeight - 10, initialTop + dy));
      hud.style.left = `${newLeft}px`;
      hud.style.top = `${newTop}px`;
    };

    const onMouseUp = () => {
      isDragging = false;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  });

  // Snip Tool Selector Implementation
  function startSnipTool() {
    if (isSnapping) return;
    isSnapping = true;

    // Temporarily hide HUD during snipping
    const prevDisplay = hud.style.display;
    hud.style.display = "none";

    const overlay = document.createElement("div");
    overlay.className = "ql-snip-overlay";

    const snipBox = document.createElement("div");
    snipBox.className = "ql-snip-box";
    snipBox.style.display = "none";

    const dimLabel = document.createElement("div");
    dimLabel.className = "ql-snip-dimensions";
    snipBox.appendChild(dimLabel);

    overlay.appendChild(snipBox);
    shadow.appendChild(overlay);

    let startX = 0;
    let startY = 0;
    let drawing = false;

    const onMouseDown = (e) => {
      drawing = true;
      startX = e.clientX;
      startY = e.clientY;
      snipBox.style.left = `${startX}px`;
      snipBox.style.top = `${startY}px`;
      snipBox.style.width = `0px`;
      snipBox.style.height = `0px`;
      snipBox.style.display = "block";
    };

    const onMouseMove = (e) => {
      if (!drawing) return;
      const currentX = e.clientX;
      const currentY = e.clientY;

      const left = Math.min(startX, currentX);
      const top = Math.min(startY, currentY);
      const width = Math.abs(currentX - startX);
      const height = Math.abs(currentY - startY);

      snipBox.style.left = `${left}px`;
      snipBox.style.top = `${top}px`;
      snipBox.style.width = `${width}px`;
      snipBox.style.height = `${height}px`;

      dimLabel.textContent = `${width} × ${height}`;
    };

    const cleanup = () => {
      isSnapping = false;
      window.removeEventListener("keydown", onKeyDown, true);
      overlay.remove();
      hud.style.display = prevDisplay;
    };

    const onMouseUp = (e) => {
      if (!drawing) return;
      drawing = false;

      const endX = e.clientX;
      const endY = e.clientY;
      const left = Math.min(startX, endX);
      const top = Math.min(startY, endY);
      const width = Math.abs(endX - startX);
      const height = Math.abs(endY - startY);

      cleanup();

      if (width < 15 || height < 15) {
        return; // Selection too small / accidental click
      }

      showHud();
      setStatus("capturing");

      // Send to background service worker for cropping and AI solving
      const snipRect = {
        x: left,
        y: top,
        width,
        height,
        devicePixelRatio: window.devicePixelRatio || 1
      };
      lastSolveRequest = { type: "snip", rect: snipRect };
      try {
        const msgPromise = chrome.runtime.sendMessage({
          action: "CAPTURE_AND_CROP",
          rect: snipRect
        });
        if (msgPromise && typeof msgPromise.then === "function") {
          msgPromise
            .then((res) => {
              if (res && res.success === false && res.error) {
                renderResult({ success: false, error: res.error });
              }
            })
            .catch((err) => {
              renderResult({ success: false, error: err?.message || "Extension disconnected. Reload the tab and try again." });
            });
        }
      } catch (err) {
        renderResult({ success: false, error: err?.message || "Extension reloaded. Refresh this tab to continue." });
      }
    };

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cleanup();
      }
    };

    overlay.addEventListener("mousedown", onMouseDown);
    overlay.addEventListener("mousemove", onMouseMove);
    overlay.addEventListener("mouseup", onMouseUp);
    window.addEventListener("keydown", onKeyDown, true);
  }

  // Click on Answer Card -> Open Settings on key error, or Copy to Clipboard
  answerCard.addEventListener("click", () => {
    if (lastResultWasKeyError) {
      try {
        const p = chrome.runtime.sendMessage({ action: "OPEN_OPTIONS" });
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_) {}
      return;
    }
    const textToCopy = answerText.textContent.trim();
    if (textToCopy && textToCopy !== PLACEHOLDER_ANSWER_TEXT && textToCopy !== "No answer available") {
      copyToClipboard(textToCopy);
    }
  });

  // Handle HTML5 Fullscreen Exam Environments
  // In fullscreen mode, the browser hides all elements NOT inside document.fullscreenElement!
  let hostInterval = null;
  let domObserver = null;
  const ensureHostInTopLayer = () => {
    if (typeof chrome === "undefined" || !chrome.runtime?.id) {
      if (hostInterval) clearInterval(hostInterval);
      if (domObserver) domObserver.disconnect();
      return;
    }
    try {
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement || document.msFullscreenElement;
      const targetParent = fsEl || document.body || document.documentElement;
      if (targetParent && host.parentNode !== targetParent) {
        targetParent.appendChild(host);
      }
    } catch(e) {}
  };

  document.addEventListener("fullscreenchange", ensureHostInTopLayer, true);
  document.addEventListener("webkitfullscreenchange", ensureHostInTopLayer, true);
  window.addEventListener("resize", ensureHostInTopLayer, { passive: true });
  hostInterval = setInterval(ensureHostInTopLayer, 1000);

  // Protect against exam scripts removing foreign DOM nodes
  try {
    domObserver = new MutationObserver(() => {
      if (typeof chrome === "undefined" || !chrome.runtime?.id) {
        domObserver.disconnect();
        return;
      }
      if (!document.contains(host)) {
        ensureHostInTopLayer();
      }
    });
    domObserver.observe(document.documentElement, { childList: true, subtree: true });
  } catch(e) {}

  // Show/Hide HUD logic
  function showHud() {
    ensureHostInTopLayer();
    isHudVisible = true;
    hud.style.display = "flex";
    if (isMinimized) {
      isMinimized = false;
      hud.classList.remove("minimized");
      minBtn.textContent = "_";
    }
    // Reposition back into screen view if outside viewport
    const rect = hud.getBoundingClientRect();
    if (rect.right < 50 || rect.bottom < 50 || rect.left > window.innerWidth - 50 || rect.top > window.innerHeight - 50) {
      hud.style.right = "30px";
      hud.style.left = "auto";
      hud.style.top = "30px";
    }
  }

  function toggleHud() {
    ensureHostInTopLayer();
    if (!isHudVisible || hud.style.display === "none") {
      showHud();
      showToast("QuizLens HUD Visible");
    } else {
      isHudVisible = false;
      hud.style.display = "none";
    }
  }

  function triggerFullscreenSolve() {
    lastSolveRequest = { type: "fullscreen" };
    showHud();
    if (typeof chrome === "undefined" || !chrome.runtime?.id) {
      renderResult({ success: false, error: "Extension reloaded. Refresh this tab once to reconnect." });
      return;
    }
    setStatus("capturing");
    try {
      const p = chrome.runtime.sendMessage({ action: "CAPTURE_FULLSCREEN" });
      if (p && typeof p.then === "function") {
        p.then((res) => {
          if (res && res.success === false && res.error) {
            renderResult({ success: false, error: res.error });
          }
        }).catch((err) => {
          renderResult({ success: false, error: err?.message || "Extension disconnected. Refresh this tab and try again." });
        });
      }
    } catch (err) {
      renderResult({ success: false, error: err?.message || "Extension reloaded. Refresh this tab to continue." });
    }
  }

  // Inline API Key Save & Retry (works inside proctored pages with zero tab switches)
  async function saveInlineApiKey() {
    if (!inlineKeyInput) return;
    const raw = inlineKeyInput.value.trim();
    if (!raw) {
      showToast("Paste your gsk_... or xai-... key first!");
      return;
    }
    const { provider, updates } = detectProviderFromKey(raw);
    try {
      await chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates });
      inlineKeyInput.value = "";
      if (keySetupBox) keySetupBox.style.display = "none";
      showToast(`Saved ${provider.toUpperCase()} key! Solving...`);

      if (lastSolveRequest && lastSolveRequest.type === "snip" && lastSolveRequest.rect) {
        setStatus("capturing");
        chrome.runtime.sendMessage({ action: "CAPTURE_AND_CROP", rect: lastSolveRequest.rect })
          .then((res) => {
            if (res && res.success === false && res.error) {
              renderResult({ success: false, error: res.error });
            }
          })
          .catch((err) => renderResult({ success: false, error: err?.message || "Solve failed." }));
      } else {
        triggerFullscreenSolve();
      }
    } catch (err) {
      renderResult({ success: false, error: err?.message || "Failed to save key. Refresh tab after reloading extension." });
    }
  }

  if (inlineKeyInput) {
    ["keydown", "keyup", "keypress"].forEach((evtName) => {
      inlineKeyInput.addEventListener(evtName, (e) => {
        e.stopPropagation();
        if (evtName === "keydown" && e.key === "Enter") {
          e.preventDefault();
          saveInlineApiKey();
        }
      });
    });
  }
  if (inlineSaveBtn) {
    inlineSaveBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      saveInlineApiKey();
    });
  }

  // Action Buttons
  snipBtn.addEventListener("click", (e) => { e.stopPropagation(); startSnipTool(); });
  toolSnipBtn.addEventListener("click", (e) => { e.stopPropagation(); startSnipTool(); });

  fullBtn.addEventListener("click", (e) => { e.stopPropagation(); triggerFullscreenSolve(); });
  toolFullBtn.addEventListener("click", (e) => { e.stopPropagation(); triggerFullscreenSolve(); });

  // Auto-Typer: Directly inserts code into the portal's active editor
  async function triggerAutoType() {
    let textToType = answerText.textContent.trim();
    if (!textToType || textToType === PLACEHOLDER_ANSWER_TEXT || textToType.startsWith("No answer")) {
      showToast("No answer/code available to type!");
      return;
    }

    codeToInject = cleanCodeSnippet(textToType);

    // Copy clean code to clipboard as safety net
    try {
      await navigator.clipboard.writeText(codeToInject);
    } catch(e) {}

    showToast("⏳ Injecting code into C++ editor...");

    // 1. Direct call to Background MAIN World injector (controls window.monaco / CodeMirror / Ace)
    try {
      const res = await chrome.runtime.sendMessage({
        action: "INJECT_CODE_MAIN_WORLD",
        code: codeToInject
      });

      if (res && res.success) {
        showToast("✅ Code auto-typed into C++ editor!");
        return;
      }
    } catch(e) {}

    // 2. Direct DOM check in current frame (active textarea, Monaco inputarea, etc.)
    const active = document.activeElement;
    const isInsideHud = active && active.closest && active.closest("#quizlens-extension-host");
    const foundEditor = !isInsideHud && active && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable || active.classList.contains('inputarea'));

    if (foundEditor) {
      const ok = injectCodeIntoElement(active, codeToInject);
      if (ok) {
        showToast("✅ Code injected into editor!");
        return;
      }
    }

    const commonEditor = document.querySelector('.monaco-editor textarea, .CodeMirror textarea, .ace_text-input, textarea:focus, [contenteditable="true"]:focus');
    if (commonEditor) {
      const ok = injectCodeIntoElement(commonEditor, codeToInject);
      if (ok) {
        showToast("✅ Code injected into editor!");
        return;
      }
    }

    // 3. Arm one-click capture: The user clicks into their code box and it immediately injects!
    armedForClickInjection = true;
    showToast("👉 Click anywhere inside your code box now!");

    setTimeout(() => {
      armedForClickInjection = false;
    }, 12000);
  }

  if (toolAutoTypeBtn) {
    toolAutoTypeBtn.addEventListener("click", triggerAutoType);
  }

  ghostBtn.addEventListener("click", () => {
    config.ghost_mode = !config.ghost_mode;
    applyAppearance();
    chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates: { ghost_mode: config.ghost_mode } });
  });

  minBtn.addEventListener("click", () => {
    isMinimized = !isMinimized;
    if (isMinimized) {
      hud.classList.add("minimized");
      minBtn.textContent = "+";
    } else {
      hud.classList.remove("minimized");
      minBtn.textContent = "_";
    }
  });

  closeBtn.addEventListener("click", () => {
    isHudVisible = false;
    hud.style.display = "none";
  });

  // Opacity Slider
  opacitySlider.addEventListener("input", (e) => {
    config.opacity = parseFloat(e.target.value) / 100;
    hud.style.opacity = config.opacity;
  });
  opacitySlider.addEventListener("change", (e) => {
    chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates: { opacity: config.opacity } });
  });

  // Font Scaling
  fontIncBtn.addEventListener("click", () => {
    config.font_size = Math.min(22, config.font_size + 1);
    applyAppearance();
    chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates: { font_size: config.font_size } });
  });
  fontDecBtn.addEventListener("click", () => {
    config.font_size = Math.max(9, config.font_size - 1);
    applyAppearance();
    chrome.runtime.sendMessage({ action: "UPDATE_CONFIG", updates: { font_size: config.font_size } });
  });

  // History Navigation
  histPrevBtn.addEventListener("click", () => {
    if (currentHistoryIdx < historyStack.length - 1) {
      currentHistoryIdx++;
      renderResult(historyStack[currentHistoryIdx]);
      updateHistoryNav();
    }
  });
  histNextBtn.addEventListener("click", () => {
    if (currentHistoryIdx > 0) {
      currentHistoryIdx--;
      renderResult(historyStack[currentHistoryIdx]);
      updateHistoryNav();
    }
  });

  // In-Page Keyboard Shortcuts (capture: true ensures running before exam portals can swallow keys)
  const handleKeydown = (e) => {
    const cmd = matchShortcutCommand(e);
    if (!cmd) return;

    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    if (cmd === "toggle_hud") {
      toggleHud();
    } else if (cmd === "snip_solve") {
      startSnipTool();
    } else if (cmd === "fullscreen_solve") {
      triggerFullscreenSolve();
    } else if (cmd === "auto_type") {
      triggerAutoType();
    }
    return false;
  };

  window.addEventListener("keydown", handleKeydown, true);
  document.addEventListener("keydown", handleKeydown, true);

  // Message Listener from Background Worker
  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "START_SNIP") {
      startSnipTool();
    } else if (message.action === "PREPARE_CAPTURE") {
      hud.style.display = "none";
    } else if (message.action === "SET_STATUS") {
      showHud();
      setStatus(message.status, message.detail);
    } else if (message.action === "SOLVE_COMPLETE") {
      showHud();
      renderResult(message.result);
      if (message.result && message.result.success) {
        historyStack.unshift(message.result);
        if (historyStack.length > 20) historyStack.pop();
        currentHistoryIdx = 0;
        updateHistoryNav();
      }
    } else if (message.action === "TOGGLE_HUD") {
      toggleHud();
    } else if (message.action === "TRIGGER_AUTO_TYPE") {
      triggerAutoType();
    }
  });
})();
