import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import { SYSTEM_PROMPT } from "@/lib/prompts";
import type { ConversationTurn } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  conversation: ConversationTurn[];
};

export async function POST(req: NextRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY not set. Copy .env.local.example to .env.local." },
      { status: 500 },
    );
  }
  const openai = new OpenAI({ apiKey });

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const conversation = body.conversation;
  if (!Array.isArray(conversation) || conversation.length === 0) {
    return NextResponse.json(
      { error: "conversation array is required" },
      { status: 400 },
    );
  }

  // The latest message in the conversation should be the caregiver's most
  // recent answer. We map butler turns → assistant role, caregiver turns →
  // user role. The system prompt + earlier conversation cache together; only
  // the new tail differs each request.
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...conversation.map((t) => ({
      role: t.role === "butler" ? ("assistant" as const) : ("user" as const),
      content: t.content,
    })),
  ];

  const model = process.env.OPENAI_MODEL || "gpt-4o";

  try {
    const response = await openai.chat.completions.create({
      model,
      messages,
      response_format: { type: "json_object" },
      max_tokens: 4096,
    });

    const text = response.choices[0]?.message?.content;
    if (!text) {
      return NextResponse.json(
        { error: "Butler returned no content" },
        { status: 502 },
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (parseErr) {
      console.error("[analyze] JSON parse error:", parseErr);
      console.error("[analyze] Raw response (first 500 chars):", text.slice(0, 500));
      return NextResponse.json(
        {
          error: "Butler response was not valid JSON",
          raw_preview: text.slice(0, 500),
        },
        { status: 502 },
      );
    }

    return NextResponse.json({
      ...(parsed as object),
      _usage: {
        model,
        input_tokens: response.usage?.prompt_tokens,
        output_tokens: response.usage?.completion_tokens,
        cached_input_tokens: response.usage?.prompt_tokens_details?.cached_tokens,
      },
    });
  } catch (err) {
    console.error("[analyze] error:", err);
    const message = err instanceof Error ? err.message : "Analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
