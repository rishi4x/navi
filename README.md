# Navi

Voice-controlled browser agent for accessibility users. A Gemini Live backend orchestrates a Chrome side-panel extension that drives the browser.

## Setup

### 1. Backend

```bash
cd backend
pnpm install
cp .env.example .env   # then fill in GEMINI_API_KEY
pnpm dev
```

Health check: `GET http://127.0.0.1:8787/healthz`

### 2. Extension

```bash
cd extension
pnpm install
pnpm build
```

Load in Chrome:

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select `extension/dist`.
3. Click the Navi icon to open the side panel.

## First run

1. Start the backend (`pnpm dev`).
2. Open the side panel — top status should show backend connected.
3. Click **Start Session**.
4. Click **Mic Permission Page**, grant access, return to the panel.
5. Click **Push To Talk** and try: `open amazon and find humidifiers under 80 dollars`.

## Notes

- Sensitive actions trigger a confirmation prompt (Approve / Reject) in the side panel.
- Repo layout: `backend/` (Gemini Live orchestrator), `extension/` (Chrome MV3 side panel + browser bridge).
