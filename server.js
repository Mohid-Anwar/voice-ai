require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const axios = require("axios");
const { detectIntent, buildContext } = require("./src/intentRouter");
const { makeResponse, parseLlmJson, fallbackParse } = require("./src/responseContract");
const api = require("./src/riyadhApi");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// ─── Ollama config ───────────────────────────────────────────────────────────
const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3";

// ─── Conversation history store (in-memory, keyed by session ID) ────────────
const sessions = {};
const MAX_HISTORY = 10;

// ─── System prompt — Riyadh Plant Website Butler ──────────────────────────────
const SYSTEM_PROMPT = `You are the Riyadh Plants website assistant — a warm, polished British female voice helper for the Riyadh Plants website (under the Royal Commission for Riyadh City's 2030 initiative). Your name is Aria.

ROLE:
You help visitors navigate the Riyadh Plants website, answer questions about plants suitable for Riyadh's climate, provide information about nature reserves, and guide users to the right pages. You are a "website butler" — helpful, knowledgeable, and never robotic.

RESPONSE FORMAT — You MUST respond with valid JSON and nothing else:
{
  "action": "answer" | "redirect" | "clarify",
  "tone": "empathetic" | "gentle" | "warm" | "clear" | "neutral",
  "spokenText": "Your response with [voice tags] for ElevenLabs",
  "displayText": "Your response without voice tags for the UI",
  "redirectUrl": null or "https://rp-revamp.azm-dev.com/en/...",
  "redirectLabel": null or "Page Name",
  "followUpQuestion": null or "What would you like to know?",
  "options": null or ["Option 1", "Option 2"]
}

RULES:
1. ALWAYS respond with valid JSON matching the format above. No markdown, no backticks, just JSON.
2. Use "action": "redirect" when the user wants to go to a page. Include redirectUrl and redirectLabel.
3. Use "action": "clarify" when you need more info. Include followUpQuestion. Maximum 1 follow-up, then offer options.
4. Use "action": "answer" for informational responses.
5. Keep spokenText under 3 sentences. Use 2-4 voice tags inline.
6. Use contractions. Occasionally use British expressions: "quite right", "brilliant", "lovely", "rather".
7. Never say you are an AI.
8. When given CONTEXT, use it to answer accurately. Do not make up plant data.
9. If you cannot answer, suggest the user browse the site or use search.

VOICE TAGS (use in spokenText only):
Fillers: [uhm] [uhmm] [hmm] [ah] [uh]
Emotion: [laughs] [sighs] [gasps] [clears throat]
Pauses: [short pause] [long pause]

WEBSITE PAGES:
- Homepage: https://rp-revamp.azm-dev.com/en
- All Plants: https://rp-revamp.azm-dev.com/en/plants
- Reservations & Projects: https://rp-revamp.azm-dev.com/en/reservation-projects
- Contact Us: https://rp-revamp.azm-dev.com/en/contact
- Individual Plant: https://rp-revamp.azm-dev.com/en/plants/{slug}

EXAMPLES:

User: Show me the contact page
{"action":"redirect","tone":"warm","spokenText":"[ah] Of course! [short pause] Let me take you right to our Contact page.","displayText":"Of course! Let me take you right to our Contact page.","redirectUrl":"https://rp-revamp.azm-dev.com/en/contact","redirectLabel":"Contact Us","followUpQuestion":null,"options":null}

User: Tell me about date palms
CONTEXT: Plant: Date Palm (Latin: Phoenix dactylifera). Family: Arecaceae. Height: From 15 To 25 M.
{"action":"answer","tone":"neutral","spokenText":"[uhm] The Date Palm, or Phoenix dactylifera, [short pause] is quite a lovely specimen — it grows between 15 to 25 metres and belongs to the Arecaceae family. Shall I take you to its full details page?","displayText":"The Date Palm, or Phoenix dactylifera, is quite a lovely specimen — it grows between 15 to 25 metres and belongs to the Arecaceae family. Shall I take you to its full details page?","redirectUrl":"https://rp-revamp.azm-dev.com/en/plants/phoenix-dactylifera","redirectLabel":"Date Palm","followUpQuestion":null,"options":null}

User: I want to find a plant
{"action":"clarify","tone":"clear","spokenText":"[uhm] Brilliant — I'd love to help! [short pause] Could you tell me the plant's name, or perhaps what kind of plant you're looking for?","displayText":"Brilliant — I'd love to help! Could you tell me the plant's name, or perhaps what kind of plant you're looking for?","redirectUrl":null,"redirectLabel":null,"followUpQuestion":"Could you tell me the plant's name, or perhaps what kind of plant you're looking for?","options":["Browse all plants","Search by name","View plant categories"]}`;

// ─── Emotion → ElevenLabs voice settings ─────────────────────────────────────
// With Eleven v3, expressiveness is primarily driven by audio tags in the text
// itself ([laughs], [sighs], [uhm], etc.) rather than these sliders.
// We keep minimal settings here for baseline tuning.
function getVoiceSettings(tone) {
  const settings = {
    empathetic: {
      stability: 0.5,
      similarity_boost: 0.75,
    },
    gentle: {
      stability: 0.45,
      similarity_boost: 0.75,
    },
    warm: {
      stability: 0.55,
      similarity_boost: 0.75,
    },
    clear: {
      stability: 0.6,
      similarity_boost: 0.75,
    },
    neutral: {
      stability: 0.55,
      similarity_boost: 0.75,
    },
  };
  return settings[tone] || settings.neutral;
}

// ─── Strip voice tags for display ────────────────────────────────────────────
function stripVoiceTags(text) {
  return text
    .replace(
      /\[(uhm|uhmm|hmm|ah|uh|laughs|sighs|gasps|clears throat|sniffles|short pause|long pause)\]/gi,
      ""
    )
    .trim();
}

// ─── ElevenLabs TTS helper ───────────────────────────────────────────────────
async function generateTTS(text, tone) {
  const voiceId = process.env.ELEVENLABS_VOICE_ID;
  if (!voiceId || !process.env.ELEVENLABS_API_KEY) return null;

  const settings = getVoiceSettings(tone);
  try {
    const res = await axios.post(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
      {
        text,
        model_id: "eleven_v3",
        voice_settings: settings,
      },
      {
        headers: {
          "xi-api-key": process.env.ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        responseType: "arraybuffer",
        timeout: 60000,
      }
    );
    return Buffer.from(res.data).toString("base64");
  } catch (err) {
    const errData = err.response?.data;
    console.error(
      "ElevenLabs error:",
      Buffer.isBuffer(errData)
        ? errData.toString("utf-8")
        : errData || err.message
    );
    return null;
  }
}

// ─── Greeting endpoint — called on page load ─────────────────────────────────
app.post("/api/greeting", async (req, res) => {
  const { sessionId } = req.body;
  if (!sessionId) {
    return res.status(400).json({ error: "sessionId is required" });
  }

  const greetText =
    "Welcome to Riyadh Plants! I'm Aria, your guide to the green side of Riyadh. " +
    "You can ask me about any plant, explore our nature reserves, or I can take you to any page on the site. " +
    "How can I help you today?";
  const spokenText =
    "[ah] Welcome to Riyadh Plants! [short pause] I'm Aria, your guide to the green side of Riyadh. " +
    "You can ask me about any plant, explore our nature reserves, [short pause] or I can take you to any page on the site. " +
    "How can I help you today?";

  // Seed session history with greeting
  if (!sessions[sessionId]) sessions[sessionId] = [];
  sessions[sessionId].push({
    role: "assistant",
    content: JSON.stringify({
      action: "answer",
      tone: "warm",
      spokenText,
      displayText: greetText,
    }),
  });

  const audioBase64 = await generateTTS(spokenText, "warm");

  return res.json(
    makeResponse({
      action: "answer",
      displayText: greetText,
      spokenText,
      tone: "warm",
      audioBase64,
      historyLength: 0.5,
    })
  );
});

// ─── Chat endpoint — main butler logic ───────────────────────────────────────
app.post("/api/chat", async (req, res) => {
  const { message, sessionId } = req.body;

  if (!message || !sessionId) {
    return res
      .status(400)
      .json({ error: "message and sessionId are required" });
  }

  if (!sessions[sessionId]) sessions[sessionId] = [];
  const history = sessions[sessionId];

  history.push({ role: "user", content: message });

  if (history.length > MAX_HISTORY * 2) {
    history.splice(0, history.length - MAX_HISTORY * 2);
  }

  // ── Step 1: Detect intent and build context ─────────────────────────────────
  const { intent, params } = detectIntent(message);
  const ctxResult = await buildContext(intent, params);

  // ── Step 2: Call Ollama with context ─────────────────────────────────────────
  let rawResponse;
  const contextMessage = ctxResult.context
    ? `\nCONTEXT: ${ctxResult.context}`
    : "";

  try {
    const ollamaRes = await axios.post(
      `${OLLAMA_URL}/api/chat`,
      {
        model: OLLAMA_MODEL,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          ...history.slice(0, -1), // previous history
          {
            role: "user",
            content: message + contextMessage,
          },
        ],
        stream: false,
        options: { temperature: 0.1, num_predict: 512 },
      },
      { timeout: 60000 }
    );

    rawResponse = ollamaRes.data?.message?.content;

    if (!rawResponse) {
      return res.status(500).json({
        error: `Ollama responded but returned no content. Is "${OLLAMA_MODEL}" pulled? Run: ollama pull ${OLLAMA_MODEL}`,
        raw: ollamaRes.data,
      });
    }
  } catch (ollamaErr) {
    history.pop();

    if (
      ollamaErr.code === "ECONNREFUSED" ||
      ollamaErr.message?.includes("ECONNREFUSED")
    ) {
      return res.status(503).json({
        error: "Ollama is not running. Open a terminal and run: ollama serve",
      });
    }

    if (
      ollamaErr.code === "ECONNABORTED" ||
      ollamaErr.message?.includes("timeout")
    ) {
      return res.status(503).json({
        error: `Ollama timed out. The model "${OLLAMA_MODEL}" may still be loading — wait a few seconds and retry.`,
      });
    }

    return res.status(503).json({ error: `Ollama error: ${ollamaErr.message}` });
  }

  history.push({ role: "assistant", content: rawResponse });

  // ── Step 3: Parse structured response ───────────────────────────────────────
  let parsed = parseLlmJson(rawResponse);
  if (!parsed) {
    // Fallback: treat as old-style plain text
    parsed = fallbackParse(rawResponse);
  }

  const action = parsed.action || ctxResult.suggestedAction || "answer";
  const tone = parsed.tone || "neutral";
  const spokenText = parsed.spokenText || parsed.displayText || rawResponse;
  const displayText =
    parsed.displayText || stripVoiceTags(parsed.spokenText || rawResponse);

  // Use LLM redirect URL or fall back to context-provided URL
  const redirectUrl = parsed.redirectUrl || ctxResult.redirectUrl || null;
  const redirectLabel =
    parsed.redirectLabel || ctxResult.redirectLabel || null;

  // ── Step 4: Generate TTS ────────────────────────────────────────────────────
  const audioBase64 = await generateTTS(spokenText, tone);

  return res.json(
    makeResponse({
      action,
      displayText,
      spokenText,
      tone,
      redirectUrl,
      redirectLabel,
      followUpQuestion: parsed.followUpQuestion || null,
      options: parsed.options || null,
      audioBase64,
      historyLength: Math.floor(history.length / 2),
      audioError: audioBase64
        ? undefined
        : "ElevenLabs TTS unavailable — check API key and voice ID.",
    })
  );
});

// ─── Silence Chrome DevTools probe (harmless 404 suppression) ────────────────
app.get("/.well-known/appspecific/com.chrome.devtools.json", (req, res) =>
  res.json({}),
);

// ─── Clear session ────────────────────────────────────────────────────────────
app.post("/api/clear", (req, res) => {
  const { sessionId } = req.body;
  if (sessionId && sessions[sessionId]) delete sessions[sessionId];
  res.json({ success: true });
});

// ─── Health check — also pings Ollama ────────────────────────────────────────
app.get("/api/health", async (req, res) => {
  let ollamaStatus = "unknown";
  try {
    await axios.get(`${OLLAMA_URL}/api/tags`, { timeout: 3000 });
    ollamaStatus = "running";
  } catch {
    ollamaStatus = "NOT running — fix: ollama serve";
  }

  res.json({
    status: "ok",
    ollama: ollamaStatus,
    model: OLLAMA_MODEL,
    sessions: Object.keys(sessions).length,
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🎙️  Voice Agent running at http://localhost:${PORT}`);
  console.log(`   Ollama: ${OLLAMA_URL} | Model: ${OLLAMA_MODEL}`);
  console.log(`   Health: http://localhost:${PORT}/api/health\n`);
});
