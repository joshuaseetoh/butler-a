import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Body = {
  text: string;
  voice?: "alloy" | "echo" | "fable" | "nova" | "onyx" | "shimmer";
};

export async function POST(req: NextRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY not set" },
      { status: 500 },
    );
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const text = (body.text ?? "").trim();
  if (!text) {
    return NextResponse.json({ error: "text is required" }, { status: 400 });
  }
  // OpenAI TTS hard-caps input at 4096 characters; truncate defensively.
  const trimmed = text.length > 4000 ? text.slice(0, 4000) : text;

  const voice = body.voice ?? "nova";
  const openai = new OpenAI({ apiKey });

  try {
    const response = await openai.audio.speech.create({
      model: "tts-1",
      voice,
      input: trimmed,
      response_format: "mp3",
      speed: 1.0,
    });

    const buffer = Buffer.from(await response.arrayBuffer());
    console.log(
      `[tts] generated ${buffer.length} bytes for ${trimmed.length} chars (voice=${voice})`,
    );

    return new Response(buffer, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(buffer.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[tts] error:", err);
    const message = err instanceof Error ? err.message : "TTS failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
