import { NextRequest, NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import os from "os";
import type {
  CaseFile,
  PlanStep,
  HandoffResult,
  OfficerBrief,
} from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type HandoffBody = {
  case_file: CaseFile;
  plan: PlanStep[];
  officer_brief?: OfficerBrief | null;
  step_progress?: Record<string, { done: boolean; completed_at?: string }>;
  caregiver_note?: string;
};

// Where we persist handoff records for the demo. On Railway / Vercel this
// filesystem is ephemeral — handoffs survive within a deploy but not across
// redeploys. For production this would be a database (Postgres, etc.).
const LOG_PATH = path.join(os.tmpdir(), "butler-handoffs.jsonl");

function generateCaseId(): string {
  const year = new Date().getFullYear();
  const random = Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase();
  return `CB-${year}-${random}`;
}

export async function POST(req: NextRequest) {
  let body: HandoffBody;
  try {
    body = (await req.json()) as HandoffBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!body.case_file || !body.plan) {
    return NextResponse.json(
      { error: "case_file and plan are required" },
      { status: 400 },
    );
  }

  const caseId = generateCaseId();
  const receivedAt = new Date().toISOString();

  const record = {
    case_id: caseId,
    received_at: receivedAt,
    case_file: body.case_file,
    plan: body.plan,
    officer_brief: body.officer_brief ?? null,
    step_progress: body.step_progress ?? {},
    caregiver_note: body.caregiver_note ?? null,
  };

  try {
    await fs.appendFile(LOG_PATH, JSON.stringify(record) + "\n", "utf-8");
    console.log(`[handoff] persisted case ${caseId} to ${LOG_PATH}`);
  } catch (err) {
    console.error("[handoff] failed to persist:", err);
    // Don't fail the request — the case ID is still valid for the demo.
  }

  const result: HandoffResult = {
    case_id: caseId,
    status: "ok",
    eta_message: "An AIC officer will be in touch within 2 working days.",
    received_at: receivedAt,
  };

  return NextResponse.json(result);
}

export async function GET() {
  // Useful during demo: see all handoffs received this deploy.
  try {
    const content = await fs.readFile(LOG_PATH, "utf-8");
    const lines = content
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    return NextResponse.json({ count: lines.length, handoffs: lines });
  } catch {
    return NextResponse.json({ count: 0, handoffs: [] });
  }
}
