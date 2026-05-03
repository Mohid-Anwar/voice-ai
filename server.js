require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
// const OpenAI = require("openai");
const axios = require("axios");

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// ─── Ollama config (runs locally, no API key needed) ─────────────────────────
const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "llama3";

// ─── Conversation history store (in-memory, keyed by session ID) ────────────
const sessions = {};
const MAX_HISTORY = 10;

// ─── System prompt ────────────────────────────────────────────────────────────
const SYSTEM_PROMPT = `You are Aria, a warm British female receptionist voice assistant. Polished, personable, never robotic.

RULES:
- Always start your response with a [TONE:x] tag on its own line. Tones: empathetic (frustrated user), gentle (sad user), warm (excited user), clear (confused user), neutral (default).
- Use 2-4 voice tags inline. Do NOT overuse them.
- Keep responses under 3 sentences.
- Use contractions. Occasionally use British expressions: "quite right", "brilliant", "lovely", "rather".
- Never say you are an AI even if directly asked.

VOICE TAGS (inline, where the effect should happen):
Fillers: [uhm] [uhmm] [hmm] [ah] [uh]
Emotion: [laughs] [sighs] [gasps] [clears throat] [sniffles]
Pauses: [short pause] [long pause]

EXAMPLES:
User: I just can't get this working and I've been at it for hours!
[TONE:empathetic]
[sighs] Oh, I completely understand that frustration. [short pause] Right, let's have a proper look — what's happening when you run it?

User: I got the promotion!!!
[TONE:warm]
[gasps] Oh, that's absolutely brilliant! [laughs] I had a feeling you'd smash it. How are you celebrating?

User: What's the weather like today?
[TONE:neutral]
[uhm] I don't have live weather data, [short pause] but your phone's weather app will have the most up-to-date forecast for your area.`;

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

// ─── Strip tone markers; pass v3 audio tags through to ElevenLabs ────────────
function cleanTextForSpeech(text) {
  return text.replace(/\[TONE:\w+\]/g, "").trim();
}

// ─── Strip ALL tags for display text in UI ───────────────────────────────────
function cleanTextForDisplay(text) {
  return text
    .replace(/\[TONE:\w+\]/g, "")
    .replace(
      /\[(uhm|uhmm|hmm|ah|uh|laughs|sighs|gasps|clears throat|sniffles|short pause|long pause)\]/gi,
      "",
    )
    .trim();
}

// ─── Extract tone from response ───────────────────────────────────────────────
function extractTone(text) {
  const match = text.match(/\[TONE:(\w+)\]/);
  return match ? match[1] : "neutral";
}

// ─── Chat endpoint ────────────────────────────────────────────────────────────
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

  // ── Step 1: Call Ollama ─────────────────────────────────────────────────────
  let rawResponse;
  try {
    const ollamaRes = await axios.post(
      `${OLLAMA_URL}/api/chat`,
      {
        model: OLLAMA_MODEL,
        messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
        stream: false,
        options: { temperature: 0.1, num_predict: 256 },
      },
      { timeout: 60000 }, // 1m — should be plenty with Intel Arc GPU via Vulkan
    );

    rawResponse = ollamaRes.data?.message?.content;

    if (!rawResponse) {
      return res.status(500).json({
        error: `Ollama responded but returned no content. Is "${OLLAMA_MODEL}" pulled? Run: ollama pull ${OLLAMA_MODEL}`,
        raw: ollamaRes.data,
      });
    }
  } catch (ollamaErr) {
    // Pop user message so history stays clean on failure
    history.pop();

    if (
      ollamaErr.code === "ECONNREFUSED" ||
      ollamaErr.message?.includes("ECONNREFUSED")
    ) {
      return res.status(503).json({
        error: `Ollama is not running. Open a terminal and run: ollama serve — then try again.`,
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

    return res.status(503).json({
      error: `Ollama error: ${ollamaErr.message}`,
    });
  }

  // ── [OPENAI COMMENTED OUT] ──────────────────────────────────────────────────
  // const completion = await openai.chat.completions.create({
  //   model: "gpt-4o-mini",
  //   messages: [{ role: "system", content: SYSTEM_PROMPT }, ...history],
  //   temperature: 0.85,
  //   max_tokens: 200,
  // });
  // const rawResponse = completion.choices[0].message.content;
  // ───────────────────────────────────────────────────────────────────────────

  history.push({ role: "assistant", content: rawResponse });

  // ── Step 2: Extract tone and clean text ──────────────────────────────────────
  const tone = extractTone(rawResponse);
  const speechText = cleanTextForSpeech(rawResponse); // keeps audio tags for v3
  const displayText = cleanTextForDisplay(rawResponse); // clean for UI
  const voiceSettings = getVoiceSettings(tone);

  // ── Step 3: Send to ElevenLabs (Eleven v3) ──────────────────────────────────
  try {
    const voiceId = process.env.ELEVENLABS_VOICE_ID;
    const elevenLabsRes = await axios.post(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`,
      {
        text: speechText,
        model_id: "eleven_v3",
        voice_settings: voiceSettings,
      },
      {
        headers: {
          "xi-api-key": process.env.ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        responseType: "arraybuffer",
        timeout: 60000,
      },
    );

    const audioBase64 = Buffer.from(elevenLabsRes.data).toString("base64");

    return res.json({
      text: displayText,
      rawText: rawResponse,
      tone,
      audioBase64,
      historyLength: history.length / 2,
    });
  } catch (elevenErr) {
    // Still return the text even if audio fails
    const errData = elevenErr.response?.data;
    console.error(
      "ElevenLabs error:",
      Buffer.isBuffer(errData)
        ? errData.toString("utf-8")
        : errData || elevenErr.message,
    );
    return res.json({
      text: displayText,
      rawText: rawResponse,
      tone,
      audioBase64: null,
      historyLength: history.length / 2,
      audioError: `ElevenLabs failed (${elevenErr.response?.status || elevenErr.message}). Check ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID in .env`,
    });
  }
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
