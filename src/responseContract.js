// ─── Structured response contract ──────────────────────────────────────────
// Every backend response follows this shape. The LLM is prompted to produce
// JSON matching this contract; if it fails we fall back deterministically.

/**
 * @typedef {Object} ButlerResponse
 * @property {"answer"|"redirect"|"clarify"} action
 * @property {string}  displayText   — clean text shown in UI
 * @property {string}  spokenText    — text sent to ElevenLabs (keeps voice tags)
 * @property {string}  tone          — empathetic|gentle|warm|clear|neutral
 * @property {string|null} redirectUrl    — canonical URL if action=redirect
 * @property {string|null} redirectLabel  — human-friendly page label
 * @property {string|null} followUpQuestion — if action=clarify
 * @property {Array|null}  options    — quick-reply options for the user
 * @property {string|null} audioBase64
 * @property {number}  historyLength
 */

function makeResponse(overrides = {}) {
  return {
    action: "answer",
    displayText: "",
    spokenText: "",
    tone: "neutral",
    redirectUrl: null,
    redirectLabel: null,
    followUpQuestion: null,
    options: null,
    audioBase64: null,
    historyLength: 0,
    ...overrides,
  };
}

// ─── Parse structured JSON from LLM output ────────────────────────────────
// The LLM is asked to respond with a JSON block. We try to extract it;
// if it fails we fall back to treating the whole response as plain text.
function parseLlmJson(raw) {
  // Try to find a JSON block in the response
  const jsonMatch = raw.match(/```json\s*([\s\S]*?)```/) ||
                    raw.match(/\{[\s\S]*"action"[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const text = jsonMatch[1] || jsonMatch[0];
      return JSON.parse(text);
    } catch { /* fall through */ }
  }

  // Try parsing the entire response as JSON
  try {
    return JSON.parse(raw);
  } catch { /* fall through */ }

  return null;
}

// ─── Fallback: extract old-style tone tag + plain text ─────────────────────
function fallbackParse(raw) {
  const toneMatch = raw.match(/\[TONE:(\w+)\]/);
  const tone = toneMatch ? toneMatch[1] : "neutral";
  const spokenText = raw.replace(/\[TONE:\w+\]/g, "").trim();
  const displayText = spokenText
    .replace(
      /\[(uhm|uhmm|hmm|ah|uh|laughs|sighs|gasps|clears throat|sniffles|short pause|long pause)\]/gi,
      ""
    )
    .trim();
  return { action: "answer", tone, spokenText, displayText };
}

module.exports = { makeResponse, parseLlmJson, fallbackParse };
