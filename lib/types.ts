// Shared types for the caregiver butler.

export type Senior = {
  name?: string;
  age?: number;
  living_situation?: string;
  citizenship?: string;
  conditions?: string[];
};

export type CareNeed = {
  description: string;
  duration?: string;
};

export type Income = {
  estimate?: string;
  per_month_sgd?: number;
  confidence?: "stated" | "estimated" | "unknown";
};

export type Household = {
  caregivers?: string[];
  notes?: string;
};

export type CaseFile = {
  senior?: Senior;
  trigger?: string;
  care_needs?: CareNeed[];
  income?: Income;
  household?: Household;
  existing_schemes?: string[];
};

export type PlanStep = {
  order: number;
  scheme_id: string;
  title: string;
  why_now: string;
  key_fact: string;
  documents?: string[];
  processing_time?: string;
  deep_link?: string;
  agency?: string;
  status?: "todo" | "in_progress" | "done";
};

export type Disposition =
  | "action_ready"
  | "needs_support"
  | "incomplete"
  | "resolved";

// Multi-turn intake support.
export type ConversationTurn = {
  role: "butler" | "caregiver";
  content: string;
};

// Caregiver-selected input language. "auto" lets Whisper auto-detect (current
// V0 behavior). "en" or "zh" forces Whisper to transcribe in that language —
// the fix for Singaporean Mandarin getting misread as Malay.
export type InputLanguage = "auto" | "en" | "zh";

export type NextAction = "ask" | "confirm" | "deliver";

// Synthesized 30-second briefing for the AIC officer who picks up the handoff.
// Generated only at deliver time, derived from the conversation + case file.
export type OfficerBrief = {
  situation: string;          // 1-2 sentences: who, what triggered, current status
  urgency: string;            // What's time-sensitive — discharge timing, threshold deadlines
  caregiver_state: string;    // Emotional state, language preference, capability cues
  already_tried: string[];    // What the caregiver has already done / been told
  recommended_focus: string[]; // Top 2-3 things the officer should prioritise
  key_quotes: string[];       // 1-2 direct quotes from the caregiver (verbatim, in their language)
};

export type AnalyzeResult = {
  next_action: NextAction;
  // Populated when next_action === "ask"
  next_question?: string | null;
  // Populated when next_action === "confirm"
  summary_bullets?: string[] | null;
  // Always populated — incrementally built across turns
  case_file: CaseFile;
  // Populated only when next_action === "deliver"
  plan?: PlanStep[];
  // Populated only when next_action === "deliver"
  disposition?: Disposition | null;
  // Populated only when next_action === "deliver" — synthesized briefing for the
  // AIC officer if the caregiver hands off later.
  officer_brief?: OfficerBrief | null;
  // Always populated — caregiver-facing message for this turn
  butler_message: string;
};

export type HandoffResult = {
  case_id: string;
  status: "ok";
  eta_message: string;
  received_at: string;
};

// --- Post-handoff group chat -------------------------------------------------

export type ChatRole = "agent" | "user" | "officer" | "volunteer";

export type ChatMessage = {
  id: string;
  role: ChatRole;
  senderName: string;
  text: string;
  timestamp: number; // Date.now()
};

// Synthesized "officer-ready" version of the case that grows during the chat.
// Initial values come from the OfficerBrief; gaps fill in via the conversation.
export type CaseReport = {
  senior_name?: string;
  senior_nric?: string;
  senior_age?: number;
  condition_summary?: string;
  adl_summary?: string;
  household_size?: number;
  household_income_band?: string;
  recommended_schemes?: string[];
  far_status?: string;
  urgency?: string;
  caregiver_concerns?: string;
  outstanding_items?: string[];
};

// Persisted shape for /handoff/[caseId] page.
export type CaseChatState = {
  chatHistory: ChatMessage[];
  caseReport: CaseReport;
  viewingAs: ChatRole;
  caseFile?: CaseFile | null;
  officerBrief?: OfficerBrief | null;
  language?: InputLanguage;
};
