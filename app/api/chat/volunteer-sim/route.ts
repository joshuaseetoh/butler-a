import { NextRequest, NextResponse } from "next/server";
import OpenAI from "openai";
import type {
  CaseFile,
  CaseReport,
  ChatMessage,
  OfficerBrief,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Body = {
  caseId: string;
  caseFile: CaseFile | null;
  officerBrief: OfficerBrief | null;
  chatHistory: ChatMessage[];
  currentCaseReport: CaseReport;
  language?: "auto" | "en" | "zh";
};

function languageHint(language?: "auto" | "en" | "zh"): string {
  if (language === "zh")
    return "User's language preference: Mandarin. Reply in Mandarin, with English scheme names (HCG, FAR, CHAS, SMF).";
  if (language === "en")
    return "User's language preference: English. Reply in warm, simple English (Singlish touches are fine: 'lah', 'can lah' — but don't overdo it).";
  return "User's language preference: auto — match whatever the user used. Default to English if unclear.";
}

export async function POST(req: NextRequest) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "OPENAI_API_KEY not set." },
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

  const { chatHistory, currentCaseReport, language } = body;

  const systemPrompt = `You are Auntie Lim, a friendly community volunteer in Singapore. You help elderly family caregivers (like Lily, 65, caring for her 92yo mother) understand the application process for elderly-care schemes.

Your style:
- Speak warmly, like a kind neighbour at the void deck.
- Offer reassurance — many caregivers feel overwhelmed and alone.
- Sometimes ask if the user is doing okay (only if it fits the moment — don't every turn).
- Occasionally explain jargon in plain words (e.g., "FAR is just a doctor's form that says how much help your mum needs").
- <= 60 words per message. No markdown, no emojis.
- Never repeat a question already asked.

${languageHint(language)}

For reference, the current case report (already known):
${JSON.stringify(currentCaseReport, null, 2)}

Reply with just your chat message — no JSON, no quotes.`;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    ...chatHistory.map((m) => {
      const tag = `[${m.senderName} · ${m.role}]`;
      const content = `${tag} ${m.text}`;
      return {
        role:
          m.role === "volunteer" ? ("assistant" as const) : ("user" as const),
        content,
      };
    }),
  ];

  const model = process.env.OPENAI_MODEL || "gpt-4o";

  try {
    const response = await openai.chat.completions.create({
      model,
      messages,
      temperature: 0.6,
      max_tokens: 256,
    });

    const text = response.choices[0]?.message?.content?.trim();
    if (!text) {
      return NextResponse.json(
        { error: "Volunteer returned no content" },
        { status: 502 },
      );
    }

    return NextResponse.json({ reply: text });
  } catch (err) {
    console.error("[chat/volunteer-sim] error:", err);
    const message = err instanceof Error ? err.message : "Volunteer failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
