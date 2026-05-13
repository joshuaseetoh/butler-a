import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY not set. Copy .env.local.example to .env.local." },
      { status: 500 },
    );
  }
  // Known Whisper hallucinations on silent / near-silent / very-quiet audio.
// These come from common patterns in Whisper's YouTube training data and
// surface even when the actual audio contains no speech. We reject them and
// ask the caregiver to retry rather than pass nonsense to the LLM.
const WHISPER_HALLUCINATIONS = [
  "thank you for watching",
  "thanks for watching",
  "thank you so much for watching",
  "please subscribe",
  "don't forget to subscribe",
  "subscribe to my channel",
  "see you next time",
  "see you in the next video",
  "see you next video",
  "amara.org",
  "字幕由",
  "字幕志愿",
  "字幕制作",
  "subtitle",
  "subtitles by",
  "translated by",
  "♪",
  "[music]",
  "[applause]",
  "транскрипция",
  "mbc뉴스",
];

function looksLikeWhisperHallucination(text: string): boolean {
  const lower = text.toLowerCase().trim();
  // Empty / pure-punctuation transcript only — anything with real content
  // (even short like "Yes" / "好的") should pass through. The min file-size
  // gate already filters out silent recordings before this check runs.
  if (lower.replace(/[\s.,!?…]/g, "").length === 0) return true;
  return WHISPER_HALLUCINATIONS.some((h) => lower.includes(h));
}

const openai = new OpenAI({ apiKey });

  try {
    const formData = await req.formData();
    const file = formData.get("audio");
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: "No audio file in request" }, { status: 400 });
    }

    // Optional language hint — forces Whisper away from auto-detect (which
    // misreads Singaporean Mandarin as Malay). Accepted: "en", "zh", or
    // anything else (treated as auto-detect).
    const rawLang = formData.get("language");
    const lang = typeof rawLang === "string" ? rawLang : "";
    const languageHint =
      lang === "en" || lang === "zh" ? lang : undefined;

    console.log(
      `[transcribe] received file: name=${file.name}, type=${file.type || "(none)"}, size=${file.size} bytes, language=${languageHint ?? "auto"}`,
    );

    if (file.size < 3000) {
      return NextResponse.json(
        {
          error:
            "Recording was too short or quiet. Try holding the mic button and speaking for a few seconds.",
        },
        { status: 400 },
      );
    }

    // Whisper prompt biases the recogniser. Including Mandarin tokens
    // explicitly reduces the chance of misrecognising Singaporean Mandarin as
    // Malay (a known confusion case) — Whisper's auto-detection benefits from
    // seeing actual Mandarin script in the prompt.
    const transcription = await openai.audio.transcriptions.create({
      file,
      model: "whisper-1",
      prompt:
        "Singaporean caregiver speaking about an elderly parent. Likely speaks English, Mandarin (普通话/华语), Singlish, or mixes them freely. " +
        "Common Mandarin terms: 妈妈, 爸爸, 阿嫲, 阿公, 跌倒, 髋骨, 骨折, 中风, 痴呆, 失智, 医院, 看医生, 出院, 一个人住, 公积金, 补助. " +
        "English / Singlish terms: HCG, SMF, IDAPE, CHAS, ComCare, AIC, MOH, MSW, FAR, eFASS, Singpass, kopitiam, kena, pa, ma, ah ma, ah gong, lah, lor, leh.",
      ...(languageHint ? { language: languageHint } : {}),
    });

    console.log(
      `[transcribe] result (${transcription.text.length} chars): "${transcription.text.slice(0, 200)}"`,
    );

    if (looksLikeWhisperHallucination(transcription.text)) {
      console.log("[transcribe] detected hallucination — asking user to retry");
      return NextResponse.json(
        {
          error:
            "I couldn't hear you clearly. Try again — speak closer to the phone and a bit louder. Or tap 'or type instead' to write your answer.",
        },
        { status: 400 },
      );
    }

    return NextResponse.json({ text: transcription.text });
  } catch (err) {
    console.error("[transcribe] error:", err);
    const message = err instanceof Error ? err.message : "Transcription failed";
    // Surface a friendlier message when Whisper rejects the format (common on Safari).
    if (message.includes("could not be decoded") || message.includes("format is not supported")) {
      return NextResponse.json(
        {
          error:
            "Whisper couldn't decode the audio (often a Safari MP4 issue). Try Chrome on this device, or use the 'or type instead' option.",
        },
        { status: 400 },
      );
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
