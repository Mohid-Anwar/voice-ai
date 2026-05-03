# Aria — Voice AI Configuration & Prompt Guide

## Architecture Overview

```
User Input (voice/text)
    ↓
Browser Speech Recognition (Web Speech API)
    ↓
POST /api/chat { message, sessionId }
    ↓
Ollama (llama3) — generates response with [TONE:x] tags + v3 audio tags
    ↓
Server extracts tone → maps to voice settings
Server splits: speechText (keeps audio tags) vs displayText (strips them)
    ↓
ElevenLabs TTS (eleven_v3) — generates audio with audio tags for expression
    ↓
Audio plays in browser, UI shows displayText (audio tags stripped)
```

---

## Tone Detection System

The LLM labels every response with a tone tag on the first line. The server extracts it and maps to different ElevenLabs voice settings.

| Tone Tag            | Trigger                     | Voice Behavior                                       |
| ------------------- | --------------------------- | ---------------------------------------------------- |
| `[TONE:empathetic]` | User is frustrated or angry | Lower stability (0.5) — softer, more varied delivery |
| `[TONE:gentle]`     | User is sad or distressed   | Low stability (0.45) — most emotionally open         |
| `[TONE:warm]`       | User is excited or happy    | Moderate stability (0.55) — upbeat, energetic        |
| `[TONE:clear]`      | User is confused            | Higher stability (0.6) — steady, articulate          |
| `[TONE:neutral]`    | Default/casual              | Balanced stability (0.55) — natural baseline         |

### Voice Settings (Eleven v3)

With v3, expressiveness is primarily driven by **audio tags** embedded in the text, not parameter sliders.

- **Stability** (0.0–1.0): Lower = more variation. v3 handles this well with audio tags for fine control.
- **Similarity Boost** (0.0–1.0): How closely to match the voice. Keep at 0.75.
- **Style / Speaker Boost**: Not used with v3 — audio tags replace these.

---

## Audio Tags System (Eleven v3)

Audio tags are embedded directly in the LLM response and passed through to ElevenLabs v3.

### Fillers & Hesitations
| Tag     | Effect                  | Usage                       |
| ------- | ----------------------- | --------------------------- |
| `[uhm]` | Natural thinking filler | Before answering a question |
| `[hmm]` | Contemplative sound     | When considering something  |
| `[ah]`  | Realisation moment      | When something clicks       |
| `[uh]`  | Slight hesitation       | When shifting gears         |

### Emotional Expression
| Tag               | Effect                    | Usage                        |
| ----------------- | ------------------------- | ---------------------------- |
| `[laughs]`        | Genuine laugh             | Amusement, shared jokes      |
| `[sighs]`         | Sigh (relief/resignation) | Empathy, exhaustion, relief  |
| `[gasps]`         | Surprise/shock            | Unexpected news              |
| `[clears throat]` | Throat clear              | Topic transitions, composure |
| `[sniffles]`      | Emotional sound           | Sad or touching moments      |

### Pauses & Pacing
| Tag             | Effect                | Usage                          |
| --------------- | --------------------- | ------------------------------ |
| `[short pause]` | Brief beat (~0.5s)    | Between thoughts, after commas |
| `[long pause]`  | Reflective beat (~1s) | Before reveals, heavy moments  |
| `...`           | Trailing thought      | Uncertainty, trailing off      |

### Notes
- Audio tags are **stripped from display text** but kept in the text sent to ElevenLabs
- 2-4 audio tags per response is the sweet spot — more causes instability
- Fillers should go at the START of thoughts, not mid-sentence
- v3 interprets punctuation naturally (commas, periods, ellipses create organic pauses)

---

## System Prompt Design

### Key Principles

1. **Few-shot examples are essential** — Local models (llama3) follow format-by-example far better than instructions alone. 3 examples (empathetic, warm, neutral) cover the key patterns.

2. **Prompt size matters for speed** — Large prompts drastically slow Ollama (llama3). We trimmed from 6 examples to 3, cutting response time significantly. The model generalizes gentle/clear tones from the empathetic/warm patterns.

3. **Rules before examples** — Explicit `RULE:` directives before examples ensures the model treats format as mandatory, not optional.

4. **Natural speech patterns in examples** — The examples themselves model filler words, trailing thoughts ("..."), rhetorical questions ("yeah?"), and varied sentence lengths.

5. **Anger maps to empathetic** — No separate "angry" tone. When users are angry, the correct response is empathy, not matching their energy.

### Adding a New Tone

1. Add the `[TONE:newtone]` tag to the RULE section in the system prompt
2. Add a few-shot example showing that tone in action
3. Add voice settings in `getVoiceSettings()` in server.js
4. The UI auto-displays whatever tone string comes through — no frontend changes needed

---

## Model Selection

### Current: `eleven_v3`

- Most expressive model — supports audio tags (`[laughs]`, `[sighs]`, `[uhm]`, `[whispers]`)
- Fillers and hesitations sound genuinely human
- Emotion is controlled via in-text audio tags rather than parameter sliders
- 70+ languages supported
- 5k character limit per request
- Higher latency than Flash but dramatically better quality

### Previous: `eleven_flash_v2_5`

- Optimized for speed, not expressiveness
- Limited emotional range
- Better for real-time agents where latency matters more than voice quality

### Previous: `eleven_multilingual_v2`

- Good middle ground — supports SSML `<break>` tags
- 29 languages, 10k character limit
- Decent emotional range via stability/style sliders
- Less expressive than v3

---

## Making It Sound More Human

### What's Currently Implemented

1. **Eleven v3 model** — Most expressive TTS model available, with audio tags for human-like delivery
2. **Audio tags for fillers** — `[uhm]`, `[hmm]`, `[ah]` make speech sound naturally hesitant
3. **Audio tags for emotion** — `[laughs]`, `[sighs]`, `[gasps]` express genuine feeling
4. **Audio tags for pacing** — `[short pause]`, `[long pause]` control rhythm naturally
5. **Stability tuning per tone** — Lower stability for emotional moments, higher for clarity
6. **Prompt engineering** — British receptionist persona with natural speech patterns
7. **Separate speech/display text** — Audio tags go to ElevenLabs, clean text shown in UI

### Future Improvements

- **Create custom voice via Voice Design** — Describe a British female receptionist for a unique, project-specific voice
- **Add pronunciation dictionary** for brand names, technical terms that get mispronounced
- **Request stitching** with `previous_request_ids` for multi-part responses that flow naturally
- **Text normalization** — Pre-process numbers, URLs, abbreviations before TTS
- **Seed parameter** for reproducible generations during testing

---

## Nodemon & Caching

### Nodemon watches:
- `server.js` — API logic
- `public/**/*` — HTML, CSS, JS in the frontend

### Cache headers:
```
Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate
Pragma: no-cache
Expires: 0
```

Every static file request gets fresh content. No browser caching.

---

## Environment Variables (.env)

| Variable              | Description                                                    |
| --------------------- | -------------------------------------------------------------- |
| `ELEVENLABS_API_KEY`  | Your ElevenLabs API key                                        |
| `ELEVENLABS_VOICE_ID` | Voice ID from ElevenLabs (use a British female voice for Aria) |
| `OLLAMA_URL`          | Ollama server URL (default: `http://localhost:11434`)          |
| `OLLAMA_MODEL`        | Model name (default: `llama3`)                                 |

---

## Test Scenarios

### Anger → Empathetic
```
User: This is absolutely ridiculous! I've wasted my entire weekend and nothing works!
Expected: [TONE:empathetic], slow delivery, validating language, pause before offering help
```

### Anger → Happy (mid-conversation shift)
```
User: Wait I just figured it out!! It was a typo the whole time!
Expected: [TONE:warm], faster delivery, celebratory language, references the previous frustration
```

### Sadness → Gentle
```
User: My dog passed away yesterday
Expected: [TONE:gentle], slowest delivery, minimal words, long pauses, no advice-giving
```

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
