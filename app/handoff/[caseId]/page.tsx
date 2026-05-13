"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import type {
  CaseChatState,
  CaseFile,
  CaseReport,
  ChatMessage,
  ChatRole,
  InputLanguage,
  OfficerBrief,
} from "@/lib/types";

// LocalStorage keys
const INTAKE_KEY = "butler:state:v2";
const caseKey = (caseId: string) => `butler-a:case:${caseId}`;

type IntakePersisted = {
  caseFile: CaseFile | null;
  officerBrief: OfficerBrief | null;
  inputLanguage: InputLanguage;
  plan?: Array<{ scheme_id: string }>;
};

function readIntake(): IntakePersisted | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(INTAKE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<IntakePersisted>;
    return {
      caseFile: parsed.caseFile ?? null,
      officerBrief: parsed.officerBrief ?? null,
      inputLanguage: (parsed.inputLanguage as InputLanguage) ?? "auto",
      plan: parsed.plan,
    };
  } catch {
    return null;
  }
}

function readCaseState(caseId: string): CaseChatState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(caseKey(caseId));
    if (!raw) return null;
    return JSON.parse(raw) as CaseChatState;
  } catch {
    return null;
  }
}

function writeCaseState(caseId: string, state: CaseChatState) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(caseKey(caseId), JSON.stringify(state));
  } catch {
    // quota — ignore for V0
  }
}

function seedCaseReport(
  caseFile: CaseFile | null,
  brief: OfficerBrief | null,
  intake: IntakePersisted | null,
): CaseReport {
  const r: CaseReport = {};
  if (caseFile?.senior?.name) r.senior_name = caseFile.senior.name;
  if (typeof caseFile?.senior?.age === "number") r.senior_age = caseFile.senior.age;
  if (caseFile?.senior?.conditions?.length) {
    r.condition_summary = caseFile.senior.conditions.join(", ");
  }
  if (caseFile?.care_needs?.length) {
    r.adl_summary = caseFile.care_needs
      .map((c) => c.description)
      .filter(Boolean)
      .join("; ");
  }
  if (caseFile?.income?.estimate) {
    r.household_income_band = caseFile.income.estimate;
  } else if (typeof caseFile?.income?.per_month_sgd === "number") {
    r.household_income_band = `~SGD ${caseFile.income.per_month_sgd}/mo`;
  }
  if (caseFile?.household?.caregivers?.length) {
    r.household_size = caseFile.household.caregivers.length + 1; // caregivers + senior, rough
  }
  if (intake?.plan?.length) {
    r.recommended_schemes = intake.plan.map((p) => p.scheme_id);
  }
  if (brief?.urgency) r.urgency = brief.urgency;
  if (brief?.caregiver_state) r.caregiver_concerns = brief.caregiver_state;
  const has = (k: keyof CaseReport) => r[k] !== undefined && r[k] !== "";
  const outstanding: string[] = [];
  if (!has("senior_nric")) outstanding.push("Senior NRIC");
  if (!has("senior_age")) outstanding.push("Senior age");
  if (!has("household_size")) outstanding.push("Household size");
  if (!has("household_income_band")) outstanding.push("Household income band");
  if (!has("far_status")) outstanding.push("FAR status");
  if (!has("adl_summary")) outstanding.push("ADL summary");
  r.outstanding_items = outstanding;
  return r;
}

function mergeReport(prev: CaseReport, patch: Partial<CaseReport>): CaseReport {
  const next: CaseReport = { ...prev };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    (next as Record<string, unknown>)[k] = v;
  }
  // Recompute outstanding_items unless the patch explicitly set it.
  if (patch.outstanding_items === undefined) {
    const need: Array<keyof CaseReport> = [
      "senior_nric",
      "senior_age",
      "household_size",
      "household_income_band",
      "far_status",
      "adl_summary",
    ];
    const outstanding: string[] = [];
    for (const k of need) {
      const v = next[k];
      if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) {
        const label: Record<string, string> = {
          senior_nric: "Senior NRIC",
          senior_age: "Senior age",
          household_size: "Household size",
          household_income_band: "Household income band",
          far_status: "FAR status",
          adl_summary: "ADL summary",
        };
        outstanding.push(label[k]);
      }
    }
    next.outstanding_items = outstanding;
  }
  return next;
}

function computeReadiness(report: CaseReport): { pct: number; pending: number; total: number } {
  const tracked: Array<keyof CaseReport> = [
    "senior_name",
    "senior_nric",
    "senior_age",
    "condition_summary",
    "adl_summary",
    "household_size",
    "household_income_band",
    "recommended_schemes",
    "far_status",
    "urgency",
    "caregiver_concerns",
  ];
  let filled = 0;
  for (const k of tracked) {
    const v = report[k];
    if (v === undefined || v === null) continue;
    if (typeof v === "string" && v.trim() === "") continue;
    if (Array.isArray(v) && v.length === 0) continue;
    filled++;
  }
  const total = tracked.length;
  const pct = Math.round((filled / total) * 100);
  return { pct, pending: total - filled, total };
}

function newId(): string {
  return `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatTime(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

const ROLE_NAMES: Record<ChatRole, string> = {
  agent: "AI Agent",
  user: "Caregiver",
  officer: "Mdm Tan, AIC",
  volunteer: "Auntie Lim",
};

const ROLE_BADGES: Record<ChatRole, string> = {
  agent: "bg-teal-100 text-teal-800",
  user: "bg-stone-100 text-stone-800",
  officer: "bg-indigo-100 text-indigo-800",
  volunteer: "bg-amber-100 text-amber-800",
};

const ROLE_LABEL: Record<ChatRole, string> = {
  agent: "AI Agent",
  user: "Caregiver",
  officer: "Officer",
  volunteer: "Volunteer",
};

function buildOpeningMessage(
  brief: OfficerBrief | null,
  caseFile: CaseFile | null,
  caseId: string,
  language: InputLanguage,
): string {
  const seniorName = caseFile?.senior?.name ?? "the senior";
  if (language === "zh") {
    if (!brief) {
      return `大家好，我是AI助理。这是 ${caseId} 的群组讨论。我们一起帮 ${seniorName} 整理申请资料。Mdm Tan 请您看看简报，看看还差什么信息？`;
    }
    return `大家好，我是AI助理。这是 ${caseId} 的群组讨论。\n\n简报：${brief.situation}\n紧迫性：${brief.urgency || "无特别紧迫事项"}\n建议重点：${(brief.recommended_focus ?? []).join("；")}\n\nMdm Tan，请您先看一下，看看还需要补充什么资料？`;
  }
  if (!brief) {
    return `Hi everyone — I'm the AI agent. Welcome to case ${caseId}. We're here to help ${seniorName}'s caregiver complete the application together. Mdm Tan, could you take a look at the brief and tell us what's missing?`;
  }
  return `Hi everyone — I'm the AI agent. Welcome to case ${caseId}.\n\nQuick brief: ${brief.situation}\nUrgency: ${brief.urgency || "nothing especially time-sensitive"}\nRecommended focus: ${(brief.recommended_focus ?? []).join("; ")}\n\nMdm Tan, could you take a look and let us know what's missing or unclear from your side?`;
}

export default function HandoffCasePage() {
  const router = useRouter();
  const params = useParams();
  const rawCaseId = params?.caseId;
  const caseId =
    typeof rawCaseId === "string"
      ? rawCaseId
      : Array.isArray(rawCaseId)
        ? rawCaseId[0] ?? ""
        : "";

  const [hydrated, setHydrated] = useState(false);
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [caseReport, setCaseReport] = useState<CaseReport>({});
  const [viewingAs, setViewingAs] = useState<ChatRole>("user");
  const [caseFile, setCaseFile] = useState<CaseFile | null>(null);
  const [officerBrief, setOfficerBrief] = useState<OfficerBrief | null>(null);
  const [language, setLanguage] = useState<InputLanguage>("auto");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>("");

  const threadRef = useRef<HTMLDivElement | null>(null);
  const initRanRef = useRef(false);

  // Hydrate from localStorage on mount.
  useEffect(() => {
    if (!caseId) return;
    const intake = readIntake();
    const existing = readCaseState(caseId);
    if (existing) {
      setChatHistory(existing.chatHistory ?? []);
      setCaseReport(existing.caseReport ?? {});
      setViewingAs(existing.viewingAs ?? "user");
      setCaseFile(existing.caseFile ?? intake?.caseFile ?? null);
      setOfficerBrief(existing.officerBrief ?? intake?.officerBrief ?? null);
      setLanguage(existing.language ?? intake?.inputLanguage ?? "auto");
    } else {
      setCaseFile(intake?.caseFile ?? null);
      setOfficerBrief(intake?.officerBrief ?? null);
      setLanguage(intake?.inputLanguage ?? "auto");
      setCaseReport(seedCaseReport(intake?.caseFile ?? null, intake?.officerBrief ?? null, intake));
    }
    setHydrated(true);
  }, [caseId]);

  // Persist on changes.
  useEffect(() => {
    if (!hydrated || !caseId) return;
    const state: CaseChatState = {
      chatHistory,
      caseReport,
      viewingAs,
      caseFile,
      officerBrief,
      language,
    };
    writeCaseState(caseId, state);
  }, [hydrated, caseId, chatHistory, caseReport, viewingAs, caseFile, officerBrief, language]);

  // Auto-scroll thread on new messages.
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [chatHistory.length]);

  const caregiverName = caseFile?.household?.caregivers?.[0] ?? "Caregiver";

  // Seed opening message once after hydration, if thread is empty.
  useEffect(() => {
    if (!hydrated || initRanRef.current) return;
    if (chatHistory.length > 0) {
      initRanRef.current = true;
      return;
    }
    initRanRef.current = true;
    const opening: ChatMessage = {
      id: newId(),
      role: "agent",
      senderName: ROLE_NAMES.agent,
      text: buildOpeningMessage(officerBrief, caseFile, caseId, language),
      timestamp: Date.now(),
    };
    setChatHistory([opening]);
    // Trigger first officer turn after a beat.
    setTimeout(() => {
      void requestSimReply("officer", [opening]);
    }, 600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated, caseId, officerBrief, caseFile, language]);

  const callAgent = useCallback(
    async (history: ChatMessage[], report: CaseReport) => {
      const res = await fetch("/api/chat/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId,
          caseFile,
          officerBrief,
          chatHistory: history,
          currentCaseReport: report,
          language,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? `Agent error ${res.status}`);
      }
      return (await res.json()) as {
        reply: string;
        caseReportPatch: Partial<CaseReport>;
      };
    },
    [caseId, caseFile, officerBrief, language],
  );

  const callSim = useCallback(
    async (role: "officer" | "volunteer", history: ChatMessage[], report: CaseReport) => {
      const url =
        role === "officer" ? "/api/chat/officer-sim" : "/api/chat/volunteer-sim";
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          caseId,
          caseFile,
          officerBrief,
          chatHistory: history,
          currentCaseReport: report,
          language,
        }),
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error ?? `${role} error ${res.status}`);
      }
      const data = (await res.json()) as { reply: string };
      return data.reply ?? "";
    },
    [caseId, caseFile, officerBrief, language],
  );

  // Run the AI agent and append its reply + apply patch.
  const requestAgentReply = useCallback(
    async (history: ChatMessage[]): Promise<{ history: ChatMessage[]; report: CaseReport }> => {
      try {
        const { reply, caseReportPatch } = await callAgent(history, caseReport);
        let updatedReport = caseReport;
        if (caseReportPatch && Object.keys(caseReportPatch).length > 0) {
          updatedReport = mergeReport(caseReport, caseReportPatch);
          setCaseReport(updatedReport);
        }
        if (reply.trim()) {
          const msg: ChatMessage = {
            id: newId(),
            role: "agent",
            senderName: ROLE_NAMES.agent,
            text: reply.trim(),
            timestamp: Date.now(),
          };
          const next = [...history, msg];
          setChatHistory(next);
          return { history: next, report: updatedReport };
        }
        return { history, report: updatedReport };
      } catch (err) {
        const message = err instanceof Error ? err.message : "Agent failed";
        setError(message);
        return { history, report: caseReport };
      }
    },
    [callAgent, caseReport],
  );

  // Run a sim (officer/volunteer) and append.
  const requestSimReply = useCallback(
    async (role: "officer" | "volunteer", history: ChatMessage[]): Promise<ChatMessage[]> => {
      try {
        setSending(true);
        const reply = await callSim(role, history, caseReport);
        if (!reply.trim()) return history;
        const msg: ChatMessage = {
          id: newId(),
          role,
          senderName: ROLE_NAMES[role],
          text: reply.trim(),
          timestamp: Date.now(),
        };
        const next = [...history, msg];
        setChatHistory(next);
        // After officer or volunteer speaks, agent reacts.
        setTimeout(() => {
          void requestAgentReply(next);
        }, 400);
        return next;
      } catch (err) {
        const message = err instanceof Error ? err.message : `${role} failed`;
        setError(message);
        return history;
      } finally {
        setSending(false);
      }
    },
    [callSim, caseReport, requestAgentReply],
  );

  const handleSend = useCallback(async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setError("");
    setDraft("");
    setSending(true);
    const senderRole: ChatRole = viewingAs;
    const senderName =
      senderRole === "user"
        ? caregiverName
        : ROLE_NAMES[senderRole];
    const userMsg: ChatMessage = {
      id: newId(),
      role: senderRole,
      senderName,
      text,
      timestamp: Date.now(),
    };
    const nextHistory = [...chatHistory, userMsg];
    setChatHistory(nextHistory);

    try {
      // The AI Agent always auto-replies after a human-driven turn.
      await requestAgentReply(nextHistory);
    } finally {
      setSending(false);
    }
  }, [draft, sending, viewingAs, chatHistory, caregiverName, requestAgentReply]);

  const handleNudge = useCallback(
    async (role: "officer" | "volunteer") => {
      if (sending) return;
      setError("");
      await requestSimReply(role, chatHistory);
    },
    [sending, chatHistory, requestSimReply],
  );

  const handleStartOver = useCallback(() => {
    if (typeof window !== "undefined") {
      try {
        localStorage.removeItem(caseKey(caseId));
      } catch {
        /* ignore */
      }
    }
    router.push("/");
  }, [caseId, router]);

  const readiness = useMemo(() => computeReadiness(caseReport), [caseReport]);

  if (!hydrated) {
    return (
      <main className="min-h-screen flex items-center justify-center p-6 bg-stone-50">
        <p className="text-stone-500 text-sm">Loading case {caseId}…</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-stone-50 flex flex-col">
      {/* Header */}
      <header className="bg-white border-b border-stone-200 px-4 sm:px-6 py-3 flex items-center justify-between flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-teal-600 flex items-center justify-center text-white">
            <svg
              className="w-5 h-5"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M17 8h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2m10 0V6a2 2 0 0 0-2-2H9a2 2 0 0 0-2 2v2m10 0H7"
              />
            </svg>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-stone-500">
              Case
            </p>
            <p className="text-base sm:text-lg font-semibold text-stone-900 leading-tight">
              {caseId}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-stone-700">
            <span className="text-stone-500">Viewing as:</span>
            <select
              value={viewingAs}
              onChange={(e) => setViewingAs(e.target.value as ChatRole)}
              className="rounded-lg border border-stone-300 bg-white px-2 py-1.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500"
              aria-label="Switch viewing role"
            >
              <option value="user">Caregiver (Lily)</option>
              <option value="officer">Officer (Mdm Tan)</option>
              <option value="volunteer">Volunteer (Auntie Lim)</option>
            </select>
          </label>
          <button
            type="button"
            onClick={handleStartOver}
            className="text-sm text-stone-500 hover:text-stone-800 underline underline-offset-2"
          >
            Start over
          </button>
        </div>
      </header>

      {/* Two-pane body */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-5 gap-4 p-4 sm:p-6 max-w-7xl w-full mx-auto">
        {/* Left: chat thread (lg:col-span-3 = 60%) */}
        <section className="lg:col-span-3 bg-white rounded-2xl border border-stone-200 flex flex-col min-h-[60vh] lg:min-h-[calc(100vh-9rem)]">
          <div className="px-5 py-3 border-b border-stone-100 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-stone-800">Group chat</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={sending}
                onClick={() => handleNudge("officer")}
                className="text-xs px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-800 hover:bg-indigo-100 disabled:opacity-50"
                title="Ask Mdm Tan (AIC officer) to reply next"
              >
                Ask Officer
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => handleNudge("volunteer")}
                className="text-xs px-2.5 py-1 rounded-md bg-amber-50 text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                title="Ask Auntie Lim (volunteer) to chime in"
              >
                Ask Volunteer
              </button>
            </div>
          </div>

          <div
            ref={threadRef}
            className="flex-1 overflow-y-auto px-5 py-4 space-y-4"
          >
            {chatHistory.length === 0 && (
              <p className="text-sm text-stone-500">Starting the chat…</p>
            )}
            {chatHistory.map((m) => (
              <MessageBubble key={m.id} msg={m} viewingAs={viewingAs} />
            ))}
            {sending && (
              <div className="flex items-center gap-2 text-xs text-stone-500">
                <span className="inline-block w-2 h-2 rounded-full bg-stone-400 animate-pulse" />
                Thinking…
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="border-t border-stone-100 p-3 sm:p-4">
            {error && (
              <p className="mb-2 text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md px-3 py-1.5">
                {error}
              </p>
            )}
            <div className="flex items-end gap-2">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={`Type your reply as ${ROLE_LABEL[viewingAs]}…`}
                rows={2}
                className="flex-1 resize-none rounded-xl border border-stone-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
                aria-label="Message composer"
                disabled={sending}
              />
              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={sending || !draft.trim()}
                className="rounded-xl bg-teal-600 text-white px-4 py-2.5 text-sm font-semibold hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Send
              </button>
            </div>
          </div>
        </section>

        {/* Right: case report draft (lg:col-span-2 = 40%) */}
        <aside className="lg:col-span-2">
          <div className="bg-white rounded-2xl border border-stone-200 lg:sticky lg:top-6">
            <div className="px-5 py-4 border-b border-stone-100">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-sm font-semibold text-stone-800">
                  Case report (draft)
                </h2>
                <span className="text-[11px] uppercase tracking-wide text-stone-500">
                  Live
                </span>
              </div>
              <div className="mt-3">
                <ReadinessBar pct={readiness.pct} pending={readiness.pending} total={readiness.total} />
              </div>
            </div>
            <div className="px-5 py-4">
              <ReportFields report={caseReport} />
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}

function MessageBubble({
  msg,
  viewingAs,
}: {
  msg: ChatMessage;
  viewingAs: ChatRole;
}) {
  const isSelf = msg.role === viewingAs;
  return (
    <div className={`flex ${isSelf ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[85%] sm:max-w-[80%] ${
          isSelf ? "items-end" : "items-start"
        } flex flex-col gap-1`}
      >
        <div
          className={`flex items-center gap-2 text-xs ${
            isSelf ? "flex-row-reverse" : "flex-row"
          }`}
        >
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
              ROLE_BADGES[msg.role]
            }`}
          >
            {ROLE_LABEL[msg.role]}
          </span>
          <span className="text-stone-700 font-medium">{msg.senderName}</span>
          <span className="text-stone-400">{formatTime(msg.timestamp)}</span>
        </div>
        <div
          className={`rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
            isSelf
              ? "bg-teal-600 text-white"
              : msg.role === "agent"
                ? "bg-teal-50 text-stone-900 border border-teal-100"
                : msg.role === "officer"
                  ? "bg-indigo-50 text-stone-900 border border-indigo-100"
                  : msg.role === "volunteer"
                    ? "bg-amber-50 text-stone-900 border border-amber-100"
                    : "bg-stone-100 text-stone-900"
          }`}
        >
          {msg.text}
        </div>
      </div>
    </div>
  );
}

function ReadinessBar({
  pct,
  pending,
  total,
}: {
  pct: number;
  pending: number;
  total: number;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between text-xs text-stone-600">
        <span className="font-semibold text-stone-800">{pct}% complete</span>
        <span>
          {pending} of {total} fields pending
        </span>
      </div>
      <div className="mt-1.5 h-2 rounded-full bg-stone-200 overflow-hidden">
        <div
          className="h-full bg-teal-600 transition-all duration-500"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

function ReportFields({ report }: { report: CaseReport }) {
  const fields: Array<{
    label: string;
    value?: string | number | string[];
  }> = [
    { label: "Senior name", value: report.senior_name },
    { label: "Senior NRIC", value: report.senior_nric },
    { label: "Senior age", value: report.senior_age },
    { label: "Condition summary", value: report.condition_summary },
    { label: "ADL summary", value: report.adl_summary },
    { label: "Household size", value: report.household_size },
    { label: "Household income band", value: report.household_income_band },
    { label: "Recommended schemes", value: report.recommended_schemes },
    { label: "FAR status", value: report.far_status },
    { label: "Urgency", value: report.urgency },
    { label: "Caregiver concerns", value: report.caregiver_concerns },
    { label: "Outstanding items", value: report.outstanding_items },
  ];
  return (
    <dl className="divide-y divide-stone-100">
      {fields.map((f) => (
        <div key={f.label} className="py-2.5">
          <dt className="text-[11px] uppercase tracking-wide text-stone-500">
            {f.label}
          </dt>
          <dd className="mt-0.5 text-sm text-stone-900">
            {renderValue(f.value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function renderValue(v: string | number | string[] | undefined) {
  if (v === undefined || v === null) {
    return <span className="text-stone-400 italic">— pending —</span>;
  }
  if (Array.isArray(v)) {
    if (v.length === 0) {
      return <span className="text-stone-400 italic">— pending —</span>;
    }
    return (
      <ul className="flex flex-wrap gap-1.5">
        {v.map((s, i) => (
          <li
            key={i}
            className="inline-block px-2 py-0.5 rounded-md bg-stone-100 text-stone-700 text-xs"
          >
            {s}
          </li>
        ))}
      </ul>
    );
  }
  if (typeof v === "string" && v.trim() === "") {
    return <span className="text-stone-400 italic">— pending —</span>;
  }
  return <span>{String(v)}</span>;
}
