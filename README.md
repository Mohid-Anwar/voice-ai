# Riyadh Plants — Website Butler (Voice AI Assistant)

A voice-enabled website assistant for the **Riyadh Plants** website (Royal Commission for Riyadh City, 2030 initiative). The butler answers questions about plants suitable for Riyadh's climate, provides information about nature reserves, and navigates users to the right pages — all via voice or text.

**English-only** for v1.

---

## Architecture

```
User Input (voice / text)
    ↓
Browser Speech Recognition (Web Speech API, en-GB)
    ↓
POST /api/chat { message, sessionId }
    ↓
Intent Detection (keyword-based: redirect / plant_lookup / search / about / greeting / general)
    ↓
Context Builder (calls Riyadh Plant API: /home, /plants, /plant/:slug, /search)
    ↓
Ollama (LLM) — generates structured JSON response with action + tone + voice tags
    ↓
Server parses JSON → extracts action, tone, redirect info, follow-up question, options
    ↓
ElevenLabs TTS (eleven_v3) — generates audio from spokenText
    ↓
Response: { action, displayText, spokenText, tone, redirectUrl, redirectLabel,
            followUpQuestion, options, audioBase64, historyLength }
    ↓
Frontend renders by action type:
  • answer  → text bubble + TTS
  • redirect → text bubble + confirmation card (Yes/No) + TTS
  • clarify  → text bubble + quick-reply option buttons + TTS
```

---

## Response Contract

Every `/api/chat` and `/api/greeting` response follows this shape:

```json
{
  "action": "answer | redirect | clarify",
  "displayText": "Clean text for UI",
  "spokenText": "Text with [voice tags] for ElevenLabs",
  "tone": "empathetic | gentle | warm | clear | neutral",
  "redirectUrl": "https://rp-revamp.azm-dev.com/en/plants" | null,
  "redirectLabel": "All Plants" | null,
  "followUpQuestion": "What plant are you looking for?" | null,
  "options": ["Browse all plants", "Search by name"] | null,
  "audioBase64": "base64-encoded MP3" | null,
  "historyLength": 3
}
```

### Action Types

| Action | When | Frontend Behavior |
|--------|------|-------------------|
| `answer` | Informational response | Show text + play TTS. May include optional redirect link. |
| `redirect` | User wants to navigate | Show text + confirmation card ("Shall I take you there? Yes / No"). Opens in new tab on confirm. |
| `clarify` | Missing information | Show text + quick-reply option buttons. Max 1 follow-up, then options. |

---

## Website Pages (Redirect Targets)

| Page | URL |
|------|-----|
| Homepage | `https://rp-revamp.azm-dev.com/en` |
| All Plants | `https://rp-revamp.azm-dev.com/en/plants` |
| Reservations & Projects | `https://rp-revamp.azm-dev.com/en/reservation-projects` |
| Contact Us | `https://rp-revamp.azm-dev.com/en/contact` |
| Individual Plant | `https://rp-revamp.azm-dev.com/en/plants/{slug}` |

---

## Riyadh Plant API Endpoints Used

Base URL: `https://plant-riyad.azm-dev.com/api/v1`

| Endpoint | Method | Params | Purpose |
|----------|--------|--------|---------|
| `/home` | GET | — | About info, featured plants, reservations |
| `/plants` | GET | `category_id`, `page`, `per_page` | Plant listing with pagination |
| `/plant/:slug` | GET | — | Full plant details by slug |
| `/search` | GET | `search`, `page`, `per_page` | Search plants by name |

All requests include `X-localization: en` header. No auth required.

---

## Setup

### Prerequisites

- **Node.js** 18+
- **Ollama** installed and running locally
- **ElevenLabs** API key + voice ID (British female voice recommended)

### 1. Clone & install

```bash
cd voice-ai
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=llama3
ELEVENLABS_API_KEY=your_key_here
ELEVENLABS_VOICE_ID=your_voice_id_here
PORT=3000

# Defaults work — only override if endpoints change
RIYADH_API_URL=https://plant-riyad.azm-dev.com/api/v1
RIYADH_SITE_URL=https://rp-revamp.azm-dev.com/en
```

### 3. Start Ollama

```bash
ollama serve
# In another terminal:
ollama pull llama3
```

**Model recommendation:** `llama3` works for quick start. For better structured JSON output, try `qwen2.5:7b-instruct` (`OLLAMA_MODEL=qwen2.5:7b-instruct` in `.env`). Make sure you `ollama pull` whichever model you choose.

### 4. Run the server

```bash
# Development (auto-reload)
npm run dev

# Production
npm start
```

Open `http://localhost:3000` in Chrome or Edge (required for Web Speech API).

---

## How to Test

### Health Check

```bash
curl http://localhost:3000/api/health
```

Expected:
```json
{
  "status": "ok",
  "ollama": "running",
  "model": "llama3",
  "sessions": 0
}
```

### Greeting (auto-fires on page load)

```bash
curl -X POST http://localhost:3000/api/greeting \
  -H "Content-Type: application/json" \
  -d '{"sessionId": "test_001"}'
```

Expected: `action: "answer"`, welcome message, `audioBase64` (if ElevenLabs configured).

### Answer — About the site

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "What is Riyadh Plants?", "sessionId": "test_001"}'
```

Expected: `action: "answer"`, text about the Royal Commission initiative.

### Redirect — Contact page

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "How do I contact you?", "sessionId": "test_001"}'
```

Expected: `action: "redirect"`, `redirectUrl: "https://rp-revamp.azm-dev.com/en/contact"`.

### Redirect — Reservations

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "Tell me about King Khalid reserve", "sessionId": "test_001"}'
```

Expected: `action: "redirect"`, `redirectUrl` pointing to reservation-projects page.

### Plant Lookup

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "Tell me about date palm", "sessionId": "test_001"}'
```

Expected: `action: "answer"`, plant details from the API, `redirectUrl` to the plant page.

### Clarify — Ambiguous request

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "I want to find a plant", "sessionId": "test_001"}'
```

Expected: `action: "clarify"`, `followUpQuestion`, and `options` array.

### Search

```bash
curl -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message": "Search for jasmine", "sessionId": "test_001"}'
```

Expected: `action: "answer"`, search results listed.

### Clear Session

```bash
curl -X POST http://localhost:3000/api/clear \
  -H "Content-Type: application/json" \
  -d '{"sessionId": "test_001"}'
```

Expected: `{"success": true}`

---

## Manual QA Checklist

Run through this sequence in the browser at `http://localhost:3000`:

- [ ] Page loads → Aria greeting appears (text + voice if autoplay allowed)
- [ ] Type "What is Riyadh Plants?" → informational answer
- [ ] Type "Show me the contact page" → redirect card with Yes/No buttons
- [ ] Click "Yes, go" → opens contact page in new tab
- [ ] Type "Tell me about date palm" → plant info from API with link to details page
- [ ] Type "I want to find a plant" → follow-up question with option buttons
- [ ] Click one of the option buttons → sends that option as a message
- [ ] Use mic button → speech recognized → response with TTS audio
- [ ] Type "Tell me about King Khalid reserve" → redirect to reservations page
- [ ] Click "Clear session" → feed clears, stats reset
- [ ] Type nonsense → graceful fallback answer (no crash)

---

## File Structure

```
voice-ai/
├── server.js                  # Express server, chat/greeting endpoints, Ollama + ElevenLabs orchestration
├── public/
│   └── index.html             # Single-page UI with voice/text I/O, action-based response handling
├── src/
│   ├── riyadhApi.js           # Riyadh Plant API client (home, plants, plant/:slug, search)
│   ├── intentRouter.js        # Intent detection + context builder for LLM
│   └── responseContract.js    # Response schema, JSON parser, fallback parser
├── .env.example               # Environment variable template
├── package.json
└── README.md
```

---

## Tone System

The LLM tags responses with a tone, and ElevenLabs voice settings adjust accordingly:

| Tone | Stability | When |
|------|-----------|------|
| empathetic | 0.5 | User frustrated |
| gentle | 0.45 | User sad |
| warm | 0.55 | User excited / greeting |
| clear | 0.6 | User confused |
| neutral | 0.55 | Default |

Voice tags (`[uhm]`, `[laughs]`, `[short pause]`, etc.) are embedded in `spokenText` for ElevenLabs v3 and stripped from `displayText` for the UI.

---

## Future Improvements

- **Arabic support** — add locale toggle, switch `X-localization` header, and use bilingual system prompt
- **Caching** — short in-memory cache (30–120s) for Riyadh API responses to reduce latency
- **Plant category browsing** — let users filter plants by type, water needs, location of use
- **Voice Design** — create a custom ElevenLabs voice specifically for Riyadh Plants
- **Streaming TTS** — stream audio chunks for faster time-to-first-byte
- **Database persistence** — store sessions for analytics and conversation continuity

### Confusion → Clear
```
User: I don't understand how promises work at all
Expected: [TONE:clear], steady pace, analogy-based explanation, check for understanding at end
```

### Neutral → Neutral
```
User: What time is it in London?
Expected: [TONE:neutral], normal pace, concise answer, no unnecessary emotion
```
