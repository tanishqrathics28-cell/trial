# ✦ QuizLens Chrome Extension: AI Quiz & Exam Solver HUD

Transform QuizLens into an in-browser floating transparent HUD overlay that runs directly inside Google Chrome (and Chromium browsers like Brave, Edge, Opera, and Arc).

---

## ⚡ Key Extension Capabilities

- **🔲 In-Page Transparent HUD Overlay**:
  - Injected directly into the active browser tab using an isolated Shadow DOM (zero style conflicts with test platforms).
  - Draggable anywhere across your screen.
  - Deep transparency slider (from 10% to 100%) and **Ghost Mode** (borderless floating text directly on webpage).
  - Boss key (`Ctrl+Shift+H` on Windows/Linux, `Cmd+Shift+H` on Mac, or `F2`) to instantly hide or reveal the HUD.
- **✂️ Interactive In-Page Snip Tool (`Ctrl+Shift+S` / `Cmd+Shift+S`)**:
  - Darkened crosshair selector to drag a rectangle around any question, diagram, code snippet, or test prompt.
  - Automatically captures the viewport, crops precisely to coordinates, and submits to the AI vision backend.
- **🖥️ Visible Tab Capture (`Ctrl+Shift+F` / `Cmd+Shift+F`)**:
  - 1-click solve for full active browser tab.
- **🧠 Text Selection Solver**:
  - Highlight question text on any page and right-click **"Solve Selected Text"** for sub-second text-only inference.
- **📋 Auto-Copy & 1-Click Clipboard**:
  - The cleanest answer string is automatically placed onto your clipboard upon solve.
  - Clicking directly on the answer card re-copies it with a visual confirmation toast.
- **📜 20-Question Answer History Stack**:
  - Step backwards and forwards (`‹` / `›`) through the last 20 questions solved.
- **🔌 Multi-Engine AI Architecture**:
  - **Groq Cloud (100% Free)**: Zero cost, sub-second LPU speed, no credit card required at [console.groq.com](https://console.groq.com) (`qwen/qwen3.8-27b`).
  - **xAI Grok**: Direct frontier vision API with free credits at [console.x.ai](https://console.x.ai) (`grok-2-vision-1212`, `grok-vision-beta`).
  - **Google Gemini**: Cloud speed (`gemini-1.5-flash`, `gemini-2.0-flash`).
  - **Ollama**: 100% offline local inference via `http://localhost:11434` (`llava`, `llama3.2-vision`, `qwen2.5-vl`).
  - **Alibaba Qwen**: Frontier reasoning via DashScope API (`qwen-vl-max`).
  - **OpenAI / Custom**: Compatible with `gpt-4o-mini`, `gpt-4o`, or private multimodal endpoints.

---

## 🚀 How to Install in Chrome

1. **Open Extension Management in Chrome**:
   - In Chrome's address bar, navigate to:
     ```
     chrome://extensions
     ```
2. **Enable Developer Mode**:
   - Toggle the **Developer mode** switch in the top-right corner of the Extensions page.
3. **Load Unpacked Extension**:
   - Click the **"Load unpacked"** button in the top-left corner.
   - Select the `extension` directory inside this project:
     ```
     quizlens-overlay-main/extension
     ```
4. **Pin to Toolbar**:
   - Click the puzzle piece icon (Extensions) in Chrome's top bar and pin **QuizLens**.

---

## ⚙️ Configuration & API Setup

1. Click the **QuizLens** icon in your Chrome toolbar or right-click it and choose **Options**.
2. Select your preferred engine:
   - **Google Gemini (Recommended for speed & accuracy)**:
     - Paste your API key from [Google AI Studio](https://aistudio.google.com/apikey).
     - Select `gemini-2.5-flash` or `gemini-2.0-flash`.
     - Click **Test Gemini Connection** to verify.
   - **Ollama (Local & Offline)**:
     - Ensure Ollama is running (`ollama serve`) with `ollama pull llava`.
     - Base URL: `http://localhost:11434`.
     - Click **Test Ollama Connection**.
   - **Alibaba Qwen / OpenAI**:
     - Paste your DashScope or OpenAI API key.
3. Set your preferences:
   - **Auto-copy**: Automatically copy answer on solve.
   - **Default opacity**: Set base HUD transparency.
   - **Ghost mode**: Borderless floating text overlay.
4. Click **Save Settings**.

---

## ⌨️ Shortcuts & Hotkeys

| Shortcut | Action | Description |
|---|---|---|
| **`Ctrl+Shift+H`** (Win/Linux) / **`Cmd+Shift+H`** (Mac) / **`F2`** | **Show / Toggle HUD** | Instantly reveals or hides the floating HUD window on your screen (in-page aliases: `Alt+Shift+H`, `Alt+Z`, `Alt+\``). |
| **`Alt+Shift+V`** (or `Alt+V`) | **Auto-Type Code** | Bypasses anti-paste blockers by directly typing code into the editor. |
| **`Ctrl+Shift+S`** (Win/Linux) / **`Cmd+Shift+S`** (Mac) | **Snip Region** | Activates crosshair rectangle selection over any question on the webpage (in-page alias: `Alt+Shift+S`). |
| **`Ctrl+Shift+F`** (Win/Linux) / **`Cmd+Shift+F`** (Mac) | **Solve Page** | Captures the entire visible tab and analyzes the question (in-page alias: `Alt+Shift+F`). |
| **`Esc`** | **Cancel Snip** | Safely exits the snip selection tool without solving. |
| **`Click Answer`**| **Copy Answer** | Click anywhere on the answer card to re-copy to clipboard. |

> **Tip**: You can customize shortcuts anytime by visiting `chrome://extensions/shortcuts` in Chrome. If updating an already-loaded unpacked extension, remove and re-add it in `chrome://extensions` so Chrome picks up the new default `suggested_key` bindings.
