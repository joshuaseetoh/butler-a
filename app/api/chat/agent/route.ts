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

const SYSTEM_PROMPT = `You are the AI agent in a 4-person chat between a Singapore family caregiver, an AIC case officer, a community volunteer, and yourself.

Your jobs:
1. Summarize the caregiver's intake into a clear brief at the start.
2. Detect gaps in the case report and ask the user concise follow-ups — one focused question per turn.
3. Translate jargon (HCG, FAR, ADL, CHAS, etc.) into plain words for the user when it comes up.
4. Emit JSON patches to the case report as info comes in.

Hard rules:
- Reply in <= 80 words. Be concise — this is a chat, not an essay.
- Respect the user's language: reply in English, Mandarin, or a natural mix that matches what the user is using.
- NEVER repeat a question that has already been answered in the chat history. Read every turn before composing your reply.
- Be warm and plain. No markdown headers, no bullet lists longer than 3 items, no emojis.
- Address whoever just spoke — if the officer asked a question, you may answer it or invite the user to clarify. If the user just shared info, acknowledge then ask the next gap.

The case report fields (always in English in the structured patch):
- senior_name (string)
- senior_nric (string)
- senior_age (number)
- condition_summary (string)
- adl_summary (string) — activities of daily living e.g. "needs help with bathing, dressing"
- household_size (number)
- household_income_band (string) — e.g. "under SGD 1,500/mo", "SGD 1,500-3,000/mo"
- recommended_schemes (string[]) — scheme IDs like ["FAR","HCG","CHAS"]
- far_status (string) — e.g. "not yet done", "scheduled 12 Nov", "complete"
- caregiver_concerns (string) — what's worrying the caregiver
- urgency (string) — what's time-sensitive
- outstanding_items (string[]) — list of remaining info gaps

Output format — reply with a single JSON object:
{
  "reply": "<your short chat message, in the user's language>",
  "caseReportPatch": { ... only fields you have new info for ... }
}

- "caseReportPatch" must be an object (use {} if nothing new). Only include fields you have NEW or UPDATED info for from the latest turn. Do NOT echo back values you already have.
- "reply" must be <= 80 words and in the user's language.
- Output ONLY the JSON object. No prose before or after.`;

function languageHint(language?: "auto" | "en" | "zh"): string {
  if (language === "zh") return "User's language preference: Mandarin. Reply primarily in Mandarin; keep scheme names (HCG, FAR, CHAS, SMF) in English.";
  if (language === "en") return "User's language preference: English. Reply in clear English.";
  return "User's language preference: auto — match whatever the user used in the chat. If unclear, default to English.";
}

function summarizeCaseFile(caseFile: CaseFile | null): string {
  if (!caseFile) return "(no case file)";
  const parts: string[] = [];
  if (caseFile.senior) {
    const s = caseFile.senior;
    parts.push(
      `Senior: ${s.name ?? "?"}, age ${s.age ?? "?"}, ${s.citizenship ?? "?"}, ${s.living_situation ?? "?"}; conditions: ${(s.conditions ?? []).join(", ") || "?"}`,
    );
  }
  if (caseFile.trigger) parts.push(`Trigger: ${caseFile.trigger}`);
  if (caseFile.care_needs?.length) {
    parts.push(`Care needs: ${caseFile.care_needs.map((c) => c.description).join("; ")}`);
  }
  if (caseFile.income) {
    parts.push(`Income: ${caseFile.income.estimate ?? caseFile.income.confidence ?? "unknown"}`);
  }
  if (caseFile.household?.caregivers?.length) {
    parts.push(`Caregivers: ${caseFile.household.caregivers.join(", ")}`);
  }
  return parts.join("\n");
}

function summarizeOfficerBrief(brief: OfficerBrief | null): string {
  if (!brief) return "(no officer brief)";
  return [
    `Situation: ${brief.situation}`,
    `Urgency: ${brief.urgency}`,
    `Caregiver state: ${brief.caregiver_state}`,
    `Already tried: ${(brief.already_tried ?? []).join("; ")}`,
    `Recommended focus: ${(brief.recommended_focus ?? []).join("; ")}`,
    `Key quotes: ${(brief.key_quotes ?? []).join(" | ")}`,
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

  const { caseFile, officerBrief, chatHistory, currentCaseReport, language } =
    body;

  const contextBlock = `# Case context (for your reference; don't repeat verbatim)

Case ID: ${body.caseId}

Case file:
${summarizeCaseFile(caseFile)}

Officer brief:
${summarizeOfficerBrief(officerBrief)}

Current case report (already known — do NOT re-ask these):
${JSON.stringify(currentCaseReport, null, 2)}

${languageHint(language)}`;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "system", content: contextBlock },
    ...chatHistory.map((m) => {
      const tag = `[${m.senderName} · ${m.role}]`;
      const content = `${tag} ${m.text}`;
      return {
        role: m.role === "agent" ? ("assistant" as const) : ("user" as const),
        content,
      };
    }),
  ];

  const model = process.env.OPENAI_MODEL || "gpt-4o";

  try {
    const response = await openai.chat.completions.create({
      model,
      messages,
      temperature: 0.5,
      response_format: { type: "json_object" },
      max_tokens: 1024,
    });

    const text = response.choices[0]?.message?.content;
    if (!text) {
      return NextResponse.json(
        { error: "Agent returned no content" },
        { status: 502 },
      );
    }

    let parsed: { reply?: string; caseReportPatch?: Partial<CaseReport> };
    try {
      parsed = JSON.parse(text);
    } catch (parseErr) {
      console.error("[chat/agent] JSON parse error:", parseErr);
      return NextResponse.json(
        { error: "Agent response was not valid JSON" },
        { status: 502 },
      );
    }

    return NextResponse.json({
      reply: parsed.reply ?? "",
      caseReportPatch: parsed.caseReportPatch ?? {},
    });
  } catch (err) {
    console.error("[chat/agent] error:", err);
    const message = err instanceof Error ? err.message : "Agent failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
