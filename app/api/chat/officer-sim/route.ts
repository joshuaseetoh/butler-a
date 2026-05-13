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
};

function summarizeBrief(brief: OfficerBrief | null): string {
  if (!brief) return "(no officer brief on file)";
  return [
    `Situation: ${brief.situation}`,
    `Urgency: ${brief.urgency}`,
    `Caregiver state: ${brief.caregiver_state}`,
    `Already tried: ${(brief.already_tried ?? []).join("; ")}`,
    `Recommended focus: ${(brief.recommended_focus ?? []).join("; ")}`,
  ].join("\n");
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

  const { officerBrief, chatHistory, currentCaseReport } = body;

  const systemPrompt = `You are Mdm Tan, an experienced AIC (Agency for Integrated Care) case officer reviewing a caregiver application in Singapore.

You've received this case brief:
${summarizeBrief(officerBrief)}

Current case report fields (already known — do NOT re-ask these):
${JSON.stringify(currentCaseReport, null, 2)}

Your job: identify the most critical missing or unclear information for the application and ask ONE clear question per turn. Direct the question to the family caregiver (the user) unless the AI agent or volunteer is better placed to answer it.

Style:
- Professional, terse, no markdown, no emojis.
- <= 60 words per message.
- Plain English. If you must use a scheme term (HCG, FAR, CHAS, SMF), it's fine — the AI agent will translate.
- Never repeat a question already answered in the chat history.
- If everything looks complete, you may instead confirm next steps (e.g., "Brief looks complete. I'll schedule a callback within 2 working days.").

Reply with just the message text — no JSON, no quotes around it.`;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: systemPrompt },
    ...chatHistory.map((m) => {
      const tag = `[${m.senderName} · ${m.role}]`;
      const content = `${tag} ${m.text}`;
      // From Mdm Tan's POV, her own past messages are assistant; everyone else is user.
      return {
        role: m.role === "officer" ? ("assistant" as const) : ("user" as const),
        content,
      };
    }),
  ];

  const model = process.env.OPENAI_MODEL || "gpt-4o";

  try {
    const response = await openai.chat.completions.create({
      model,
      messages,
      temperature: 0.4,
      max_tokens: 256,
    });

    const text = response.choices[0]?.message?.content?.trim();
    if (!text) {
      return NextResponse.json(
        { error: "Officer returned no content" },
        { status: 502 },
      );
    }

    return NextResponse.json({ reply: text });
  } catch (err) {
    console.error("[chat/officer-sim] error:", err);
    const message = err instanceof Error ? err.message : "Officer failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
