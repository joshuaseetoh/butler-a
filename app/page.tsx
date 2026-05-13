"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  CaseFile,
  PlanStep,
  AnalyzeResult,
  Disposition,
  HandoffResult,
  ConversationTurn,
  OfficerBrief,
  InputLanguage,
} from "@/lib/types";
import { SCHEMES, type Scheme } from "@/lib/schemes";
import { SUPPORT_RESOURCES } from "@/lib/support-resources";

type Stage =
  | "welcome"
  | "recording"
  | "review-transcript"
  | "text-input"
  | "processing"
  | "intake"
  | "confirm"
  | "result"
  | "handoff-sent"
  | "error";
type Tab = "case" | "plan";

const STORAGE_KEY = "butler:state:v2";

const INITIAL_BUTLER_TURN: ConversationTurn = {
  role: "butler",
  content:
    "Hi. Let's start simple — who are you caring for? Just tell me a bit about them in your own words.",
};

type StepProgress = Record<string, { done: boolean; completed_at?: string }>;

type Persisted = {
  conversation: ConversationTurn[];
  caseFile: CaseFile | null;
  plan: PlanStep[];
  butlerMessage: string;
  disposition: Disposition | null;
  nextQuestion: string;
  summaryBullets: string[];
  stepProgress: StepProgress;
  officerBrief: OfficerBrief | null;
  muted: boolean;
  inputLanguage: InputLanguage;
};

function emptyPersisted(): Persisted {
  return {
    conversation: [],
    caseFile: null,
    plan: [],
    butlerMessage: "",
    disposition: null,
    nextQuestion: "",
    summaryBullets: [],
    stepProgress: {},
    officerBrief: null,
    muted: false,
    inputLanguage: "auto",
  };
}

function loadPersisted(): Persisted {
  if (typeof window === "undefined") return emptyPersisted();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyPersisted();
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    return {
      conversation: parsed.conversation ?? [],
      caseFile: parsed.caseFile ?? null,
      plan: parsed.plan ?? [],
      butlerMessage: parsed.butlerMessage ?? "",
      disposition: parsed.disposition ?? null,
      nextQuestion: parsed.nextQuestion ?? "",
      summaryBullets: parsed.summaryBullets ?? [],
      stepProgress: parsed.stepProgress ?? {},
      officerBrief: parsed.officerBrief ?? null,
      muted: parsed.muted ?? false,
      inputLanguage: parsed.inputLanguage ?? "auto",
    };
  } catch {
    return emptyPersisted();
  }
}

function savePersisted(p: Persisted) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    // quota exceeded — ignore for V0
  }
}

function findScheme(id: string): Scheme | undefined {
  return SCHEMES.find((s) => s.id === id);
}

// Server-side TTS via /api/tts — fetches an MP3 of the spoken text from
// OpenAI's TTS API and plays it through HTML5 Audio. Replaces the
// browser-native SpeechSynthesisUtterance which proved unreliable across
// Chrome/Mac configurations.
async function fetchTTSBlob(text: string): Promise<Blob | null> {
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      console.warn(`[TTS] /api/tts returned ${res.status}`);
      return null;
    }
    return await res.blob();
  } catch (err) {
    console.warn("[TTS] fetch failed:", err);
    return null;
  }
}

export default function Home() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("welcome");
  const [tab, setTab] = useState<Tab>("plan");

  const [conversation, setConversation] = useState<ConversationTurn[]>([]);
  const [caseFile, setCaseFile] = useState<CaseFile | null>(null);
  const [plan, setPlan] = useState<PlanStep[]>([]);
  const [butlerMessage, setButlerMessage] = useState("");
  const [disposition, setDisposition] = useState<Disposition | null>(null);
  const [nextQuestion, setNextQuestion] = useState("");
  const [summaryBullets, setSummaryBullets] = useState<string[]>([]);

  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [hasReturning, setHasReturning] = useState(false);
  const [handoffResult, setHandoffResult] = useState<HandoffResult | null>(null);
  const [lastTranscript, setLastTranscript] = useState("");
  const [stepProgress, setStepProgress] = useState<StepProgress>({});
  const [officerBrief, setOfficerBrief] = useState<OfficerBrief | null>(null);
  const [muted, setMuted] = useState(false);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const lastSpokenRef = useRef<string>("");
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const [inputLanguage, setInputLanguage] = useState<InputLanguage>("auto");
  const [retryHint, setRetryHint] = useState<string>("");

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Hydrate from LocalStorage on mount.
  useEffect(() => {
    const p = loadPersisted();
    if (p.conversation.length > 0 || p.plan.length > 0) {
      setConversation(p.conversation);
      setCaseFile(p.caseFile);
      setPlan(p.plan);
      setButlerMessage(p.butlerMessage);
      setDisposition(p.disposition);
      setNextQuestion(p.nextQuestion);
      setSummaryBullets(p.summaryBullets);
      setStepProgress(p.stepProgress);
      setOfficerBrief(p.officerBrief);
      console.log(`[TTS] hydrate: setting muted from localStorage = ${p.muted}`);
      setMuted(p.muted);
      setInputLanguage(p.inputLanguage);
      setHasReturning(true);
      // Decide which stage to land on based on what's saved
      if (p.plan.length > 0) {
        setStage("result");
        setTab("plan");
      } else if (p.summaryBullets.length > 0) {
        setStage("confirm");
      } else if (p.conversation.length > 0) {
        setStage("intake");
      }
    }
  }, []);

  // Persist on changes — also persist inputLanguage even before any
  // conversation exists, so a fresh-but-previously-set language pref carries.
  useEffect(() => {
    if (conversation.length > 0 || caseFile || plan.length > 0 || inputLanguage !== "auto") {
      savePersisted({
        conversation,
        caseFile,
        plan,
        butlerMessage,
        disposition,
        nextQuestion,
        summaryBullets,
        stepProgress,
        officerBrief,
        muted,
        inputLanguage,
      });
    }
  }, [
    conversation,
    caseFile,
    plan,
    butlerMessage,
    disposition,
    nextQuestion,
    summaryBullets,
    stepProgress,
    officerBrief,
    muted,
    inputLanguage,
  ]);

  // TTS via OpenAI — fetches MP3 of butler messages, plays via HTML5 Audio.
  useEffect(() => {
    if (!butlerMessage) return;
    if (!audioUnlocked) {
      console.log("[TTS] skip — audio not unlocked yet");
      return;
    }
    if (muted) {
      console.log("[TTS] skip — muted");
      // Stop any in-flight playback when muting
      if (audioElRef.current) {
        audioElRef.current.pause();
      }
      return;
    }
    if (lastSpokenRef.current === butlerMessage) return;
    lastSpokenRef.current = butlerMessage;

    let cancelled = false;

    (async () => {
      console.log(
        `[TTS] fetching audio for message (${butlerMessage.length} chars)`,
      );
      const blob = await fetchTTSBlob(butlerMessage);
      if (!blob || cancelled) return;

      // Tear down previous playback + URL
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.src = "";
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }

      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioElRef.current = audio;

      audio.onended = () => {
        console.log("[TTS] playback ended");
        if (audioUrlRef.current === url) {
          URL.revokeObjectURL(url);
          audioUrlRef.current = null;
        }
        if (audioElRef.current === audio) audioElRef.current = null;
      };
      audio.onerror = (e) => {
        console.warn("[TTS] audio.onerror", e);
      };

      try {
        await audio.play();
        console.log("[TTS] playing");
      } catch (err) {
        console.warn("[TTS] audio.play() rejected (autoplay policy?)", err);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [butlerMessage, muted, audioUnlocked]);

  function toggleMute() {
    setMuted((m) => {
      const next = !m;
      console.log(`[TTS] toggleMute: ${m} → ${next}`);
      if (next && audioElRef.current) {
        audioElRef.current.pause();
      }
      return next;
    });
  }

  function resetEverything() {
    if (typeof window !== "undefined") {
      localStorage.removeItem(STORAGE_KEY);
    }
    setConversation([]);
    setCaseFile(null);
    setPlan([]);
    setButlerMessage("");
    setDisposition(null);
    setNextQuestion("");
    setSummaryBullets([]);
    setStepProgress({});
    setOfficerBrief(null);
    setHasReturning(false);
    setHandoffResult(null);
    setStage("welcome");
  }

  function toggleStepDone(schemeId: string) {
    setStepProgress((prev) => {
      const cur = prev[schemeId];
      if (cur?.done) {
        // Un-mark
        const next = { ...prev };
        delete next[schemeId];
        return next;
      }
      return {
        ...prev,
        [schemeId]: { done: true, completed_at: new Date().toISOString() },
      };
    });
  }

  async function startRecording() {
    setErrorMessage("");
    setRetryHint(""); // clear any previous "try again" banner
    // First user interaction unlocks audio. We previously did a silent
    // warm-up utterance here for Safari, but that confused Chrome's engine
    // into a never-actually-speaking state — removed.
    setAudioUnlocked(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const candidates = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/ogg;codecs=opus",
        "audio/mp4",
      ];
      const mime =
        candidates.find((c) =>
          typeof MediaRecorder !== "undefined" &&
          MediaRecorder.isTypeSupported &&
          MediaRecorder.isTypeSupported(c),
        ) ?? "";

      const recorder = mime
        ? new MediaRecorder(stream, { mimeType: mime })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        await processAudio(blob, recorder.mimeType || "audio/webm");
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setStage("recording");

      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : "Could not access the microphone. Check browser permissions.";
      setErrorMessage(message);
      setStage("error");
    }
  }

  function stopRecording() {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    const r = mediaRecorderRef.current;
    if (r && r.state !== "inactive") r.stop();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setStage("processing");
  }

  async function processAudio(blob: Blob, mime: string) {
    try {
      const ext = mime.includes("webm")
        ? "webm"
        : mime.includes("ogg")
          ? "ogg"
          : mime.includes("mp4") || mime.includes("aac") || mime.includes("mpeg")
            ? "m4a"
            : "webm";
      const fd = new FormData();
      fd.append("audio", blob, `recording.${ext}`);
      fd.append("language", inputLanguage);

      const tRes = await fetch("/api/transcribe", { method: "POST", body: fd });
      const tJson = (await tRes.json()) as { text?: string; error?: string };
      if (!tRes.ok || !tJson.text) {
        const errMsg = tJson.error || "Transcription failed";
        // Recoverable: short / quiet / unclear recording. Don't bounce them
        // to the error screen — bring them back to the interactive stage
        // with an inline "try again" banner.
        if (tRes.status === 400) {
          setRetryHint(errMsg);
          setStage(conversation.length === 0 ? "welcome" : "intake");
          return;
        }
        throw new Error(errMsg);
      }
      setLastTranscript(tJson.text.trim());
      setStage("review-transcript");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong";
      setErrorMessage(message);
      setStage("error");
    }
  }

  async function processText(typed: string) {
    const trimmed = typed.trim();
    if (!trimmed) return;
    // Tapping "Send" via text counts as a user gesture — unlock audio.
    setAudioUnlocked(true);
    setStage("processing");
    try {
      await sendCaregiverAnswer(trimmed);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong";
      setErrorMessage(message);
      setStage("error");
    }
  }

  // Single entry point for "the caregiver just answered something" — works
  // identically for voice or text. Builds the conversation array, calls the
  // analyze API, and routes the UI based on next_action.
  async function sendCaregiverAnswer(answer: string) {
    setStage("processing");
    // Build conversation: prepend the initial butler turn on first interaction.
    const convo: ConversationTurn[] =
      conversation.length === 0
        ? [INITIAL_BUTLER_TURN, { role: "caregiver", content: answer }]
        : [...conversation, { role: "caregiver", content: answer }];

    setConversation(convo);

    const aRes = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversation: convo }),
    });
    const aJson = (await aRes.json()) as
      | (AnalyzeResult & { _usage?: unknown })
      | { error: string; raw_preview?: string };
    if (!aRes.ok || "error" in aJson) {
      const msg = "error" in aJson ? aJson.error : "Analysis failed";
      throw new Error(msg);
    }

    if (aJson.case_file) setCaseFile(aJson.case_file);
    if (aJson.butler_message) setButlerMessage(aJson.butler_message);

    const action = aJson.next_action;

    if (action === "ask") {
      const q = aJson.next_question || aJson.butler_message || "";
      setNextQuestion(q);
      setSummaryBullets([]);
      setConversation((prev) => [
        ...prev,
        { role: "butler", content: aJson.butler_message || q },
      ]);
      setStage("intake");
    } else if (action === "confirm") {
      setSummaryBullets(aJson.summary_bullets ?? []);
      setNextQuestion("");
      setConversation((prev) => [
        ...prev,
        { role: "butler", content: aJson.butler_message },
      ]);
      setStage("confirm");
    } else if (action === "deliver") {
      setPlan(aJson.plan ?? []);
      setDisposition(aJson.disposition ?? "incomplete");
      setOfficerBrief(aJson.officer_brief ?? null);
      setSummaryBullets([]);
      setNextQuestion("");
      setConversation((prev) => [
        ...prev,
        { role: "butler", content: aJson.butler_message },
      ]);
      setHasReturning(true);
      setTab("plan");
      setStage("result");
    } else {
      throw new Error(`Unknown next_action: ${action}`);
    }
  }

  function confirmYes() {
    sendCaregiverAnswer("Yes, that's right. Please go ahead with the plan.").catch(
      (err) => {
        const message = err instanceof Error ? err.message : "Something went wrong";
        setErrorMessage(message);
        setStage("error");
      },
    );
  }

  function confirmAdd() {
    // Caregiver wants to add/correct. Send them to recording — their next
    // answer will append to the conversation, and the LLM will handle the
    // correction (typically re-confirming with updated info).
    startRecording();
  }

  async function processHandoff() {
    if (!caseFile) return;
    setStage("processing");
    setErrorMessage("");
    try {
      const res = await fetch("/api/handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          case_file: caseFile,
          plan,
          officer_brief: officerBrief,
          step_progress: stepProgress,
        }),
      });
      const json = (await res.json()) as HandoffResult | { error: string };
      if (!res.ok || "error" in json) {
        const msg = "error" in json ? json.error : "Handoff failed";
        throw new Error(msg);
      }
      setHandoffResult(json);
      // Persist intake state immediately so the new /handoff/[caseId] page can
      // pick up caseFile + officerBrief + inputLanguage from localStorage.
      savePersisted({
        conversation,
        caseFile,
        plan,
        butlerMessage,
        disposition,
        nextQuestion,
        summaryBullets,
        stepProgress,
        officerBrief,
        muted,
        inputLanguage,
      });
      // Route to the post-handoff group chat surface (Butler A).
      router.push(`/handoff/${json.case_id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Handoff failed";
      setErrorMessage(message);
      setStage("error");
    }
  }

  return (
    <main className="min-h-screen flex items-start justify-center p-4 sm:p-8">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-xl shadow-stone-300/40 overflow-hidden border border-stone-200 min-h-[640px] flex flex-col">
        <Header
          onReset={hasReturning ? resetEverything : undefined}
          muted={muted}
          onToggleMute={toggleMute}
          showMuteToggle={audioUnlocked}
        />

        <div className="flex-1 overflow-y-auto no-scrollbar flex flex-col">
          {stage === "welcome" && (
            <WelcomeView
              returning={hasReturning}
              onStartVoice={startRecording}
              onStartText={() => setStage("text-input")}
              inputLanguage={inputLanguage}
              onChangeLanguage={setInputLanguage}
              retryHint={retryHint}
            />
          )}
          {stage === "recording" && (
            <RecordingView
              seconds={recordingSeconds}
              onStop={stopRecording}
              questionHint={nextQuestion}
            />
          )}
          {stage === "review-transcript" && (
            <ReviewTranscriptView
              transcript={lastTranscript}
              questionHint={
                conversation.length === 0 ? INITIAL_BUTLER_TURN.content : nextQuestion
              }
              onSend={(edited) => {
                setLastTranscript(edited);
                processText(edited);
              }}
              onReRecord={startRecording}
            />
          )}
          {stage === "text-input" && (
            <TextInputView
              currentQuestion={
                conversation.length === 0
                  ? INITIAL_BUTLER_TURN.content
                  : nextQuestion
              }
              isFirst={conversation.length === 0}
              onSubmit={processText}
              onCancel={() => {
                if (conversation.length === 0) setStage("welcome");
                else if (summaryBullets.length > 0) setStage("confirm");
                else setStage("intake");
              }}
              onSwitchToVoice={() => {
                if (conversation.length === 0) setStage("welcome");
                else if (summaryBullets.length > 0) setStage("confirm");
                else setStage("intake");
                startRecording();
              }}
            />
          )}
          {stage === "processing" && <ProcessingView />}
          {stage === "intake" && (
            <IntakeView
              conversation={conversation}
              nextQuestion={nextQuestion}
              butlerMessage={butlerMessage}
              onMic={startRecording}
              onText={() => setStage("text-input")}
              retryHint={retryHint}
            />
          )}
          {stage === "confirm" && (
            <ConfirmView
              butlerMessage={butlerMessage}
              summary={summaryBullets}
              onConfirm={confirmYes}
              onAdd={confirmAdd}
              onText={() => setStage("text-input")}
            />
          )}
          {stage === "result" && (
            <ResultView
              tab={tab}
              setTab={setTab}
              caseFile={caseFile}
              plan={plan}
              butlerMessage={butlerMessage}
              conversation={conversation}
              disposition={disposition}
              stepProgress={stepProgress}
              onToggleStepDone={toggleStepDone}
              onAddVoice={startRecording}
              onAddText={() => setStage("text-input")}
              onHandoff={processHandoff}
            />
          )}
          {stage === "handoff-sent" && handoffResult && (
            <HandoffSentView
              result={handoffResult}
              caseFile={caseFile}
              plan={plan}
              stepProgress={stepProgress}
              officerBrief={officerBrief}
              onBack={() => setStage("result")}
            />
          )}
          {stage === "error" && (
            <ErrorView
              message={errorMessage}
              onRetry={() => {
                if (plan.length > 0) setStage("result");
                else if (summaryBullets.length > 0) setStage("confirm");
                else if (lastTranscript) setStage("review-transcript");
                else if (conversation.length > 0) setStage("intake");
                else setStage("welcome");
              }}
            />
          )}
        </div>
      </div>
    </main>
  );
}

function Header({
  onReset,
  muted,
  onToggleMute,
  showMuteToggle,
}: {
  onReset?: () => void;
  muted: boolean;
  onToggleMute: () => void;
  showMuteToggle: boolean;
}) {
  return (
    <header className="px-5 pt-5 pb-3 flex items-center justify-between border-b border-stone-100 flex-shrink-0">
      <div className="flex items-center gap-2.5">
        <div className="w-8 h-8 rounded-lg bg-teal-600 flex items-center justify-center text-white">
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"
            />
          </svg>
        </div>
        <div>
          <p className="text-sm font-semibold text-stone-900 leading-tight">Caregiver Butler</p>
          <p className="text-[10px] text-stone-500 leading-tight">V0 · Singapore</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        {showMuteToggle && (
          <button
            onClick={onToggleMute}
            aria-label={muted ? "Unmute butler voice" : "Mute butler voice"}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-stone-500 hover:text-stone-700 hover:bg-stone-100 transition"
          >
            {muted ? (
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" />
              </svg>
            ) : (
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />
              </svg>
            )}
          </button>
        )}
        {onReset && (
          <button
            onClick={onReset}
            className="text-xs text-stone-500 hover:text-stone-700 underline underline-offset-2"
          >
            Start over
          </button>
        )}
      </div>
    </header>
  );
}

function WelcomeView({
  returning,
  onStartVoice,
  onStartText,
  inputLanguage,
  onChangeLanguage,
  retryHint,
}: {
  returning: boolean;
  onStartVoice: () => void;
  onStartText: () => void;
  inputLanguage: InputLanguage;
  onChangeLanguage: (l: InputLanguage) => void;
  retryHint?: string;
}) {
  return (
    <div className="px-7 pt-10 pb-10 flex flex-col items-center text-center fade-in min-h-full">
      <div className="w-14 h-14 rounded-2xl bg-teal-600 flex items-center justify-center text-white mb-6 shadow-lg shadow-teal-600/30">
        <svg className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"
          />
        </svg>
      </div>

      {returning ? (
        <>
          <h1 className="text-2xl font-semibold text-stone-900 leading-tight mb-3">Welcome back.</h1>
          <p className="text-sm text-stone-600 leading-relaxed mb-8 max-w-[280px]">
            Tap the mic to update me on what&apos;s changed.
          </p>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold text-stone-900 leading-tight mb-3">
            Who are you caring for?
          </h1>
          <p className="text-sm text-stone-600 leading-relaxed mb-7 max-w-[280px]">
            Just tell me a bit about them — name, age, what&apos;s been happening. I&apos;ll ask a few short follow-ups.
          </p>
        </>
      )}

      {/* Language picker — locks Whisper to the right language so Singaporean
          Mandarin doesn't get misread as Malay. */}
      <div className="mb-6">
        <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-2">
          I&apos;ll speak in
        </p>
        <div className="inline-flex rounded-xl bg-stone-100 p-1 gap-1">
          <LangPill
            label="English"
            selected={inputLanguage === "en"}
            onClick={() => onChangeLanguage("en")}
          />
          <LangPill
            label="中文"
            selected={inputLanguage === "zh"}
            onClick={() => onChangeLanguage("zh")}
          />
          <LangPill
            label="Mix"
            selected={inputLanguage === "auto"}
            onClick={() => onChangeLanguage("auto")}
          />
        </div>
      </div>

      {retryHint && <RetryBanner message={retryHint} />}

      <button
        onClick={onStartVoice}
        className="mic-btn-bg w-20 h-20 rounded-full flex items-center justify-center text-white mb-3 active:scale-95 transition"
        aria-label="Start recording"
      >
        <svg className="w-8 h-8" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
        </svg>
      </button>
      <p className="text-sm font-medium text-stone-900">
        {retryHint ? "Try again" : "Tap to answer"}
      </p>
      <p className="text-xs text-stone-500 mt-1 max-w-[260px]">
        Speak naturally — short answers are fine.
      </p>

      <button
        onClick={onStartText}
        className="mt-7 text-sm text-teal-700 font-medium underline underline-offset-2 hover:text-teal-800"
      >
        or type instead
      </button>
    </div>
  );
}

function RetryBanner({ message }: { message: string }) {
  return (
    <div className="mb-5 px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 max-w-[320px]">
      <p className="text-xs uppercase tracking-wider text-amber-800 font-semibold mb-1">
        Didn&apos;t catch that
      </p>
      <p className="text-sm text-stone-800 leading-relaxed">{message}</p>
    </div>
  );
}

function LangPill({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-4 py-2 rounded-lg text-sm font-medium transition ${
        selected
          ? "bg-white text-stone-900 shadow-sm border border-stone-200"
          : "text-stone-500 hover:text-stone-700"
      }`}
    >
      {label}
    </button>
  );
}

function RecordingView({
  seconds,
  onStop,
  questionHint,
}: {
  seconds: number;
  onStop: () => void;
  questionHint?: string;
}) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return (
    <div className="px-6 pt-8 pb-6 flex flex-col fade-in min-h-full">
      <div className="flex items-center gap-2 mb-6">
        <div className="w-2.5 h-2.5 rounded-full bg-red-500 pulse-dot"></div>
        <span className="text-sm font-medium text-stone-900">Listening...</span>
        <span className="ml-auto text-xs text-stone-500 tabular-nums">
          {mins}:{secs.toString().padStart(2, "0")}
        </span>
      </div>

      {questionHint && (
        <div className="bg-teal-50 border border-teal-100 rounded-xl p-3 mb-6">
          <p className="text-[10px] uppercase tracking-wider text-teal-700 font-semibold mb-1">
            Answering
          </p>
          <p className="text-sm text-stone-800 leading-relaxed">{questionHint}</p>
        </div>
      )}

      <div className="flex-1 flex flex-col items-center justify-center text-center">
        <div className="w-24 h-24 rounded-full bg-teal-50 flex items-center justify-center mb-6">
          <div className="w-16 h-16 rounded-full bg-teal-100 flex items-center justify-center pulse-dot">
            <svg className="w-8 h-8 text-teal-700" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
            </svg>
          </div>
        </div>
        <p className="text-sm text-stone-700 font-medium mb-1">Take your time.</p>
        <p className="text-xs text-stone-500 max-w-[260px]">
          Short answers are fine. I&apos;ll keep asking until I have enough.
        </p>
      </div>

      <button
        onClick={onStop}
        className="w-full py-3.5 rounded-xl bg-stone-900 text-white text-sm font-semibold mt-6 active:scale-[0.99] transition"
      >
        Done — send this answer
      </button>
    </div>
  );
}

function ReviewTranscriptView({
  transcript,
  questionHint,
  onSend,
  onReRecord,
}: {
  transcript: string;
  questionHint?: string;
  onSend: (text: string) => void;
  onReRecord: () => void;
}) {
  const [text, setText] = useState(transcript);
  // Re-sync if a new transcript arrives (e.g., re-record then back here).
  useEffect(() => {
    setText(transcript);
  }, [transcript]);

  return (
    <div className="px-6 pt-7 pb-6 flex flex-col fade-in flex-1">
      {questionHint && (
        <div className="bg-stone-50 border border-stone-200 rounded-xl p-3 mb-4">
          <p className="text-[10px] uppercase tracking-wider text-stone-500 font-semibold mb-1">
            Answering
          </p>
          <p className="text-sm text-stone-700 leading-relaxed">{questionHint}</p>
        </div>
      )}

      <p className="text-[11px] uppercase tracking-wider text-teal-700 font-semibold mb-2">
        I heard you say:
      </p>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={6}
        className="w-full p-4 rounded-2xl border border-stone-200 bg-white text-sm text-stone-800 leading-relaxed resize-none focus:outline-none focus:border-teal-500"
      />
      <p className="text-xs text-stone-500 mt-2 mb-5 leading-relaxed">
        Edit anything that came out wrong (especially names, numbers, or if it picked the wrong language). Then send.
      </p>

      <div className="flex flex-col gap-2 mt-auto">
        <button
          onClick={() => onSend(text)}
          disabled={!text.trim()}
          className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.99] transition"
        >
          Looks right — send →
        </button>
        <button
          onClick={onReRecord}
          className="w-full py-3 rounded-xl bg-white border border-stone-200 text-stone-700 text-sm font-medium hover:bg-stone-50 flex items-center justify-center gap-2"
        >
          🎤 Re-record
        </button>
      </div>
    </div>
  );
}

function TextInputView({
  currentQuestion,
  isFirst,
  onSubmit,
  onCancel,
  onSwitchToVoice,
}: {
  currentQuestion: string;
  isFirst: boolean;
  onSubmit: (text: string) => void;
  onCancel: () => void;
  onSwitchToVoice: () => void;
}) {
  const [text, setText] = useState("");
  const placeholder = isFirst
    ? "e.g. My mum is 78. Last week she fell at home and fractured her hip. She lives alone in Bedok..."
    : "Type your answer...";

  return (
    <div className="px-6 pt-7 pb-6 flex flex-col fade-in min-h-full">
      <button
        onClick={onCancel}
        className="text-sm text-stone-500 mb-4 self-start flex items-center gap-1 hover:text-stone-700"
      >
        ← Back
      </button>
      <div className="bg-teal-50 border border-teal-100 rounded-xl p-3 mb-4">
        <p className="text-[10px] uppercase tracking-wider text-teal-700 font-semibold mb-1">
          Answering
        </p>
        <p className="text-sm text-stone-800 leading-relaxed">{currentQuestion}</p>
      </div>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        rows={6}
        className="w-full p-4 rounded-2xl border border-stone-200 bg-stone-50 text-sm text-stone-800 leading-relaxed resize-none focus:outline-none focus:border-teal-500 focus:bg-white placeholder:text-stone-400"
        autoFocus
      />

      <div className="flex flex-col gap-2 mt-4">
        <button
          onClick={() => onSubmit(text)}
          disabled={!text.trim()}
          className="w-full py-3.5 rounded-xl bg-stone-900 text-white text-sm font-semibold active:scale-[0.99] transition disabled:opacity-40 disabled:cursor-not-allowed"
        >
          Send this answer
        </button>
        <button
          onClick={onSwitchToVoice}
          className="w-full py-2.5 text-sm text-teal-700 font-medium hover:underline"
        >
          🎤 Use voice instead
        </button>
      </div>
    </div>
  );
}

function ProcessingView() {
  return (
    <div className="px-7 pt-20 pb-10 flex flex-col items-center text-center fade-in">
      <div className="w-12 h-12 rounded-full border-4 border-stone-200 border-t-teal-600 animate-spin mb-6"></div>
      <p className="text-base font-medium text-stone-900 mb-1">One moment...</p>
      <p className="text-sm text-stone-500 max-w-[260px]">
        I&apos;m taking in what you said and figuring out what to ask next.
      </p>
    </div>
  );
}

function IntakeView({
  conversation,
  nextQuestion,
  butlerMessage,
  onMic,
  onText,
  retryHint,
}: {
  conversation: ConversationTurn[];
  nextQuestion: string;
  butlerMessage: string;
  onMic: () => void;
  onText: () => void;
  retryHint?: string;
}) {
  return (
    <div className="flex flex-col fade-in flex-1">
      <div className="px-5 py-4 flex-1 space-y-4">
        {conversation.map((turn, i) => (
          <ChatBubble key={i} role={turn.role} text={turn.content} />
        ))}
      </div>

      <div className="px-5 pt-4 pb-5 border-t border-stone-100 bg-white flex-shrink-0">
        {retryHint && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-amber-50 border border-amber-200">
            <p className="text-[10px] uppercase tracking-wider text-amber-800 font-semibold mb-0.5">
              Didn&apos;t catch that
            </p>
            <p className="text-xs text-stone-700 leading-relaxed">{retryHint}</p>
          </div>
        )}
        <p className="text-[10px] uppercase tracking-wider text-teal-700 font-semibold mb-1">
          Your turn
        </p>
        <p className="text-sm text-stone-800 leading-relaxed mb-3">
          {nextQuestion || butlerMessage}
        </p>
        <button
          onClick={onMic}
          className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 active:scale-[0.99] transition"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2" />
          </svg>
          {retryHint ? "Try again" : "Tap to answer"}
        </button>
        <button
          onClick={onText}
          className="w-full py-2 mt-1.5 text-xs text-stone-500 hover:text-stone-700 underline"
        >
          or type instead
        </button>
      </div>
    </div>
  );
}

function ChatBubble({ role, text }: { role: "butler" | "caregiver"; text: string }) {
  if (role === "butler") {
    return (
      <div className="flex flex-col items-start">
        <span className="text-[9px] uppercase tracking-wider text-teal-700 font-semibold mb-1 ml-1">
          Butler
        </span>
        <div className="bg-teal-50 border border-teal-100 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-sm text-stone-800 leading-relaxed max-w-[85%]">
          {text}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-end">
      <span className="text-[9px] uppercase tracking-wider text-stone-500 font-semibold mb-1 mr-1">
        You
      </span>
      <div className="bg-stone-100 rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-sm text-stone-800 leading-relaxed max-w-[85%]">
        {text}
      </div>
    </div>
  );
}

function ConfirmView({
  butlerMessage,
  summary,
  onConfirm,
  onAdd,
  onText,
}: {
  butlerMessage: string;
  summary: string[];
  onConfirm: () => void;
  onAdd: () => void;
  onText: () => void;
}) {
  return (
    <div className="px-5 pt-6 pb-5 flex flex-col fade-in flex-1">
      <p className="text-[11px] uppercase tracking-wider text-teal-700 font-semibold mb-1">
        Quick check
      </p>
      <h2 className="text-xl font-semibold text-stone-900 leading-tight mb-3">
        Did I get this right?
      </h2>

      {butlerMessage && (
        <div className="bg-teal-50 border border-teal-100 rounded-2xl p-4 mb-4">
          <p className="text-sm text-stone-800 leading-relaxed">{butlerMessage}</p>
        </div>
      )}

      {summary.length > 0 && (
        <ul className="space-y-2.5 mb-6 px-1">
          {summary.map((bullet, i) => (
            <li key={i} className="flex items-start gap-2.5 text-sm text-stone-800 leading-relaxed">
              <span className="text-teal-600 mt-0.5 flex-shrink-0">●</span>
              <span>{bullet}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-col gap-2 mt-auto">
        <button
          onClick={onConfirm}
          className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 active:scale-[0.99] transition"
        >
          Yes, that&apos;s right — show my plan →
        </button>
        <button
          onClick={onAdd}
          className="w-full py-3 rounded-xl bg-white border border-stone-200 text-stone-700 text-sm font-medium hover:bg-stone-50"
        >
          🎤 Let me add or correct something
        </button>
        <button
          onClick={onText}
          className="w-full py-2 text-xs text-stone-500 hover:text-stone-700 underline"
        >
          or type the correction
        </button>
      </div>
    </div>
  );
}

function ResultView({
  tab,
  setTab,
  caseFile,
  plan,
  butlerMessage,
  conversation,
  disposition,
  stepProgress,
  onToggleStepDone,
  onAddVoice,
  onAddText,
  onHandoff,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  caseFile: CaseFile | null;
  plan: PlanStep[];
  butlerMessage: string;
  conversation: ConversationTurn[];
  disposition: Disposition | null;
  stepProgress: StepProgress;
  onToggleStepDone: (schemeId: string) => void;
  onAddVoice: () => void;
  onAddText: () => void;
  onHandoff: () => void;
}) {
  return (
    <div className="flex flex-col fade-in flex-1">
      <div className="flex gap-1 px-4 pt-2 pb-3 border-b border-stone-100 flex-shrink-0">
        <button
          onClick={() => setTab("plan")}
          className={`flex-1 py-2 text-sm font-medium transition ${
            tab === "plan"
              ? "text-stone-900 font-semibold border-b-2 border-teal-600 -mb-[13px]"
              : "text-stone-500"
          }`}
        >
          Your plan
        </button>
        <button
          onClick={() => setTab("case")}
          className={`flex-1 py-2 text-sm font-medium transition ${
            tab === "case"
              ? "text-stone-900 font-semibold border-b-2 border-teal-600 -mb-[13px]"
              : "text-stone-500"
          }`}
        >
          Case file
        </button>
      </div>

      <div className="flex-1">
        {tab === "plan" && (
          <PlanPanel
            plan={plan}
            butlerMessage={butlerMessage}
            stepProgress={stepProgress}
            onToggleStepDone={onToggleStepDone}
          />
        )}
        {tab === "case" && <CaseFilePanel caseFile={caseFile} conversation={conversation} />}
      </div>

      <div className="flex-shrink-0">
        <DispositionFooter
          disposition={disposition}
          onAddVoice={onAddVoice}
          onAddText={onAddText}
          onHandoff={onHandoff}
        />
      </div>
    </div>
  );
}

function DispositionFooter({
  disposition,
  onAddVoice,
  onAddText,
  onHandoff,
}: {
  disposition: Disposition | null;
  onAddVoice: () => void;
  onAddText: () => void;
  onHandoff: () => void;
}) {
  const d = disposition ?? "incomplete";

  if (d === "action_ready") {
    return (
      <div className="px-5 pt-4 pb-5 border-t border-stone-100 bg-teal-50/40">
        <p className="text-[11px] uppercase tracking-wider text-teal-700 font-semibold mb-1.5">
          Ready for the next step?
        </p>
        <p className="text-sm text-stone-700 mb-3 leading-relaxed">
          A real person at AIC can pick this up — they&apos;ll have your case file already.
        </p>
        <button
          onClick={onHandoff}
          className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 active:scale-[0.99] transition"
        >
          Hand off to AIC officer →
        </button>
        <div className="flex gap-2 mt-2">
          <button
            onClick={onAddVoice}
            className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
          >
            Tell me more
          </button>
          <button
            onClick={onAddText}
            className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
          >
            Type
          </button>
        </div>
      </div>
    );
  }

  if (d === "needs_support") {
    return (
      <div className="px-5 pt-4 pb-5 border-t border-stone-100 bg-amber-50/40">
        <p className="text-[11px] uppercase tracking-wider text-amber-800 font-semibold mb-1.5">
          You don&apos;t have to figure this all out alone
        </p>
        <p className="text-sm text-stone-700 mb-3 leading-relaxed">
          Some places that can help — including just to talk:
        </p>
        <div className="space-y-2 mb-3">
          {SUPPORT_RESOURCES.map((r) => (
            <a
              key={r.id}
              href={r.url || "#"}
              target="_blank"
              rel="noopener noreferrer"
              className="block p-3 rounded-xl bg-white border border-stone-200 hover:border-amber-300 transition"
            >
              <div className="flex items-start justify-between gap-2 mb-1">
                <p className="text-sm font-semibold text-stone-900 leading-tight">{r.name}</p>
                <span className="text-xs text-teal-700 font-medium tabular-nums whitespace-nowrap">
                  {r.contact}
                </span>
              </div>
              <p className="text-xs text-stone-600 leading-relaxed">{r.what}</p>
            </a>
          ))}
        </div>
        <button
          onClick={onHandoff}
          className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 active:scale-[0.99] transition mb-2"
        >
          Bring in an AIC officer →
        </button>
        <div className="flex gap-2">
          <button
            onClick={onAddVoice}
            className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
          >
            Tell me more
          </button>
          <button
            onClick={onAddText}
            className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
          >
            Type
          </button>
        </div>
      </div>
    );
  }

  if (d === "resolved") {
    return (
      <div className="px-5 pt-4 pb-5 border-t border-stone-100 bg-stone-50/60">
        <p className="text-sm text-stone-700 mb-3 leading-relaxed">
          Thanks for working through this. Your case file is saved on this device — come back any time and pick up where you left off.
        </p>
        <button
          onClick={onHandoff}
          className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 active:scale-[0.99] transition mb-2"
        >
          Continue with an AIC officer →
        </button>
        <div className="flex gap-2">
          <button
            onClick={onAddVoice}
            className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
          >
            Actually, more to share
          </button>
          <button
            onClick={onAddText}
            className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
          >
            Type
          </button>
        </div>
      </div>
    );
  }

  // Default ("incomplete") — still offer the handoff so the demo can always
  // reach the group chat.
  return (
    <div className="px-5 pt-4 pb-5 border-t border-stone-100 bg-stone-50/40">
      <p className="text-xs text-stone-500 mb-2.5 leading-relaxed">
        Anything else to share — or hand off as-is?
      </p>
      <button
        onClick={onHandoff}
        className="w-full py-3.5 rounded-xl bg-teal-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-md shadow-teal-600/20 active:scale-[0.99] transition mb-2"
      >
        Hand off to AIC officer →
      </button>
      <div className="flex gap-2">
        <button
          onClick={onAddVoice}
          className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
        >
          Tell me more
        </button>
        <button
          onClick={onAddText}
          className="flex-1 py-2.5 rounded-xl bg-white border border-stone-200 text-stone-700 text-xs font-medium hover:bg-stone-50"
        >
          Type
        </button>
      </div>
    </div>
  );
}

function HandoffSentView({
  result,
  caseFile,
  plan,
  stepProgress,
  officerBrief,
  onBack,
}: {
  result: HandoffResult;
  caseFile: CaseFile | null;
  plan: PlanStep[];
  stepProgress: StepProgress;
  officerBrief: OfficerBrief | null;
  onBack: () => void;
}) {
  const fields = buildOfficerFields(caseFile, plan, stepProgress);

  return (
    <div className="px-6 pt-10 pb-8 flex flex-col fade-in flex-1">
      <div className="flex flex-col items-center text-center mb-6">
        <div className="w-16 h-16 rounded-full bg-teal-50 flex items-center justify-center mb-4">
          <svg className="w-9 h-9 text-teal-600" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h2 className="text-2xl font-semibold text-stone-900 mb-2 leading-tight">
          Your case is with AIC.
        </h2>
        <p className="text-sm text-stone-600 leading-relaxed max-w-[280px]">
          {result.eta_message}
        </p>
      </div>

      <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 mb-4">
        <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-1.5">
          Reference
        </p>
        <p className="text-base font-mono font-semibold text-stone-900 tracking-tight">
          {result.case_id}
        </p>
        <p className="text-xs text-stone-500 mt-1">
          Quote this when the officer calls or messages you.
        </p>
      </div>

      {/* Officer brief — synthesized 30-second briefing for the AIC officer. */}
      {officerBrief && (
        <div className="bg-white border-2 border-teal-600 rounded-2xl overflow-hidden mb-4">
          <div className="px-4 py-2.5 bg-teal-600 text-white">
            <p className="text-[11px] uppercase tracking-wider font-semibold">
              Officer brief — what AIC sees in 30 seconds
            </p>
          </div>
          <div className="px-4 py-4 space-y-3.5">
            {officerBrief.situation && (
              <BriefSection label="Situation">
                <p>{officerBrief.situation}</p>
              </BriefSection>
            )}
            {officerBrief.urgency && (
              <BriefSection label="Urgency" emphasis>
                <p>{officerBrief.urgency}</p>
              </BriefSection>
            )}
            {officerBrief.caregiver_state && (
              <BriefSection label="Caregiver state">
                <p>{officerBrief.caregiver_state}</p>
              </BriefSection>
            )}
            {officerBrief.already_tried && officerBrief.already_tried.length > 0 && (
              <BriefSection label="Already tried">
                <ul className="space-y-0.5">
                  {officerBrief.already_tried.map((item, i) => (
                    <li key={i}>• {item}</li>
                  ))}
                </ul>
              </BriefSection>
            )}
            {officerBrief.recommended_focus &&
              officerBrief.recommended_focus.length > 0 && (
                <BriefSection label="Recommended focus" emphasis>
                  <ul className="space-y-0.5">
                    {officerBrief.recommended_focus.map((item, i) => (
                      <li key={i}>{i + 1}. {item}</li>
                    ))}
                  </ul>
                </BriefSection>
              )}
            {officerBrief.key_quotes && officerBrief.key_quotes.length > 0 && (
              <BriefSection label="Direct from caregiver">
                <ul className="space-y-1">
                  {officerBrief.key_quotes.map((q, i) => (
                    <li key={i} className="italic text-stone-700">
                      &ldquo;{q}&rdquo;
                    </li>
                  ))}
                </ul>
              </BriefSection>
            )}
          </div>
        </div>
      )}

      {/* Named-field summary — structured fields for officer's dashboard. */}
      <div className="bg-white border border-stone-200 rounded-2xl overflow-hidden mb-5">
        <div className="px-4 py-2.5 bg-stone-100 border-b border-stone-200">
          <p className="text-[11px] uppercase tracking-wider text-stone-600 font-semibold">
            Structured fields
          </p>
        </div>
        <div className="divide-y divide-stone-100">
          {fields.map((f) => (
            <div key={f.label} className="flex items-baseline gap-3 px-4 py-2.5">
              <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold w-24 flex-shrink-0">
                {f.label}
              </p>
              <p className="text-sm text-stone-800 leading-relaxed flex-1">
                {f.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-stone-500 leading-relaxed mb-2 text-center">
        The officer has the full context — they will not ask you to repeat the intake.
      </p>

      {/* Demoted to a quiet text link — the page is intentionally terminal. */}
      <button
        onClick={onBack}
        className="w-full py-3 mt-auto text-sm text-stone-500 hover:text-stone-700 underline underline-offset-2"
      >
        Keep using the butler →
      </button>
    </div>
  );
}

function BriefSection({
  label,
  emphasis,
  children,
}: {
  label: string;
  emphasis?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p
        className={`text-[10px] uppercase tracking-wider font-semibold mb-0.5 ${
          emphasis ? "text-teal-700" : "text-stone-500"
        }`}
      >
        {label}
      </p>
      <div
        className={`text-sm leading-relaxed ${
          emphasis ? "text-stone-900 font-medium" : "text-stone-800"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

function buildOfficerFields(
  caseFile: CaseFile | null,
  plan: PlanStep[],
  stepProgress: StepProgress,
): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];

  // Senior summary line
  const s = caseFile?.senior;
  const seniorParts: string[] = [];
  if (s?.name) seniorParts.push(s.name);
  if (s?.age != null) seniorParts.push(`${s.age}y`);
  if (s?.citizenship) seniorParts.push(s.citizenship);
  if (seniorParts.length > 0) {
    out.push({ label: "Senior", value: seniorParts.join(" · ") });
  }

  if (caseFile?.trigger) {
    out.push({ label: "Trigger", value: caseFile.trigger });
  }

  if (s?.conditions && s.conditions.length > 0) {
    out.push({ label: "Conditions", value: s.conditions.join(", ") });
  }

  if (s?.living_situation) {
    out.push({ label: "Living", value: s.living_situation });
  }

  if (caseFile?.care_needs && caseFile.care_needs.length > 0) {
    out.push({
      label: "Care needs",
      value: caseFile.care_needs.map((n) => n.description).join("; "),
    });
  }

  const inc = caseFile?.income;
  if (inc && (inc.estimate || inc.per_month_sgd)) {
    const v = inc.estimate || `~S$${inc.per_month_sgd}/mo`;
    const conf =
      inc.confidence && inc.confidence !== "stated" ? ` (${inc.confidence})` : "";
    out.push({ label: "Income", value: `${v}${conf}` });
  }

  if (caseFile?.household?.caregivers && caseFile.household.caregivers.length > 0) {
    out.push({
      label: "Caregivers",
      value: caseFile.household.caregivers.join(", "),
    });
  }

  // Plan summary
  if (plan.length > 0) {
    const doneCount = plan.filter((p) => stepProgress[p.scheme_id]?.done).length;
    const ids = plan.map((p) => p.scheme_id).join(" → ");
    out.push({
      label: "Plan",
      value: `${plan.length} steps (${doneCount} done): ${ids}`,
    });
  }

  return out;
}

function PlanPanel({
  plan,
  butlerMessage,
  stepProgress,
  onToggleStepDone,
}: {
  plan: PlanStep[];
  butlerMessage: string;
  stepProgress: StepProgress;
  onToggleStepDone: (schemeId: string) => void;
}) {
  if (!plan.length) {
    return (
      <div className="px-5 py-12 text-center text-sm text-stone-500">
        No plan yet.
      </div>
    );
  }

  // Find the first not-done step — that gets the "Start here" treatment.
  const firstNotDoneIdx = plan.findIndex(
    (s) => !stepProgress[s.scheme_id]?.done,
  );
  const doneCount = plan.filter((s) => stepProgress[s.scheme_id]?.done).length;

  return (
    <div className="px-5 pt-5 pb-2">
      {butlerMessage && (
        <div className="mb-5 p-4 bg-teal-50 border border-teal-100 rounded-2xl">
          <p className="text-[11px] uppercase tracking-wider text-teal-700 font-semibold mb-1.5">
            Butler
          </p>
          <p className="text-sm text-stone-800 leading-relaxed">{butlerMessage}</p>
        </div>
      )}

      <div className="flex items-baseline justify-between mb-1">
        <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold">Your plan</p>
        {doneCount > 0 && (
          <p className="text-[11px] text-teal-700 font-semibold tabular-nums">
            {doneCount} of {plan.length} done
          </p>
        )}
      </div>
      <h2 className="text-xl font-semibold text-stone-900 leading-tight mb-1">In the right order</h2>
      <p className="text-xs text-stone-500 mb-5">
        Tap any step for the full details. Mark done as you go.
      </p>

      <div className="space-y-3">
        {plan.map((step, i) => (
          <PlanStepCard
            key={`${step.scheme_id}-${i}`}
            step={step}
            isFirstNotDone={i === firstNotDoneIdx}
            isDone={!!stepProgress[step.scheme_id]?.done}
            onToggleDone={() => onToggleStepDone(step.scheme_id)}
          />
        ))}
      </div>
    </div>
  );
}

function PlanStepCard({
  step,
  isFirstNotDone,
  isDone,
  onToggleDone,
}: {
  step: PlanStep;
  isFirstNotDone: boolean;
  isDone: boolean;
  onToggleDone: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const scheme = findScheme(step.scheme_id);

  function toggleExpand() {
    setExpanded((v) => !v);
  }

  function stopProp(e: React.MouseEvent) {
    e.stopPropagation();
  }

  function handleToggleDone(e: React.MouseEvent) {
    e.stopPropagation();
    onToggleDone();
  }

  return (
    <div
      onClick={toggleExpand}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggleExpand();
        }
      }}
      className={`rounded-2xl p-4 cursor-pointer transition ${
        isDone
          ? "border border-stone-200 bg-stone-50/60 opacity-75"
          : isFirstNotDone
            ? "border-2 border-teal-600 bg-teal-50/40"
            : "border border-stone-200 hover:border-stone-300"
      }`}
    >
      <div className="flex items-start gap-3">
        <div
          className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold flex-shrink-0 ${
            isDone
              ? "bg-teal-100 text-teal-700"
              : isFirstNotDone
                ? "bg-teal-600 text-white"
                : "bg-stone-100 text-stone-600"
          }`}
        >
          {isDone ? (
            <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={3} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          ) : (
            step.order
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="flex-1">
              {isDone ? (
                <span className="inline-block text-[10px] uppercase tracking-wider bg-teal-100 text-teal-800 px-2 py-0.5 rounded-full font-semibold mb-1">
                  Done
                </span>
              ) : isFirstNotDone ? (
                <span className="inline-block text-[10px] uppercase tracking-wider bg-teal-600 text-white px-2 py-0.5 rounded-full font-semibold mb-1">
                  Start here
                </span>
              ) : null}
              <p className={`font-semibold leading-tight ${isDone ? "text-stone-500 line-through" : "text-stone-900"}`}>
                {step.title}
              </p>
            </div>
            <ChevronIcon expanded={expanded} />
          </div>

          {scheme && (
            <p className={`text-sm mt-1.5 leading-relaxed ${isDone ? "text-stone-400" : "text-stone-700"}`}>
              {scheme.one_liner}
            </p>
          )}

          {!isDone && step.why_now && (
            <p className="text-xs text-stone-600 mt-2 leading-relaxed italic">
              {step.why_now}
            </p>
          )}

          {!isDone && step.key_fact && (
            <p className="text-sm text-stone-800 mt-2 font-medium">{step.key_fact}</p>
          )}

          <div className="flex items-center gap-3 mt-3 text-xs">
            {!isDone && step.processing_time && (
              <span className="text-stone-500">{step.processing_time}</span>
            )}
            {!isDone && step.deep_link && (
              <a
                onClick={stopProp}
                href={step.deep_link}
                target="_blank"
                rel="noopener noreferrer"
                className="text-teal-700 font-medium hover:underline ml-auto"
              >
                Open portal →
              </a>
            )}
          </div>

          {/* Mark as done / undo toggle — always visible, low-friction */}
          <button
            onClick={handleToggleDone}
            className={`mt-3 w-full py-2 rounded-lg text-xs font-semibold transition ${
              isDone
                ? "bg-white border border-stone-200 text-stone-600 hover:bg-stone-50"
                : "bg-stone-900 text-white hover:bg-stone-800"
            }`}
          >
            {isDone ? "↩ Mark not done" : "✓ Mark this done"}
          </button>

          {expanded && scheme && (
            <div className="mt-4 pt-4 border-t border-stone-200 space-y-4 fade-in">
              {scheme.benefit && (
                <DetailBlock label="Benefit">{scheme.benefit}</DetailBlock>
              )}

              {scheme.eligibility.length > 0 && (
                <DetailBlock label="Who qualifies">
                  <ul className="space-y-1">
                    {scheme.eligibility.map((e, i) => (
                      <li key={i}>• {e}</li>
                    ))}
                  </ul>
                </DetailBlock>
              )}

              {scheme.prerequisites.length > 0 && (
                <DetailBlock label="Prerequisites">
                  {scheme.prerequisites.join(", ")}
                </DetailBlock>
              )}

              {(step.documents && step.documents.length > 0) ||
              scheme.documents.length > 0 ? (
                <DetailBlock label="Bring">
                  <ul className="space-y-1">
                    {(step.documents && step.documents.length > 0
                      ? step.documents
                      : scheme.documents
                    ).map((d, i) => (
                      <li key={i}>• {d}</li>
                    ))}
                  </ul>
                </DetailBlock>
              ) : null}

              {scheme.application_path && (
                <DetailBlock label="How to apply">
                  {scheme.application_path}
                </DetailBlock>
              )}

              {scheme.renewal && (
                <DetailBlock label="Renewal">{scheme.renewal}</DetailBlock>
              )}

              {scheme.agency && (
                <p className="text-xs text-stone-400">Administered by {scheme.agency}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      className={`w-4 h-4 text-stone-400 flex-shrink-0 mt-1 transition-transform ${
        expanded ? "rotate-180" : ""
      }`}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      viewBox="0 0 24 24"
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function DetailBlock({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-1">
        {label}
      </p>
      <div className="text-sm text-stone-800 leading-relaxed">{children}</div>
    </div>
  );
}

function CaseFilePanel({
  caseFile,
  conversation,
}: {
  caseFile: CaseFile | null;
  conversation: ConversationTurn[];
}) {
  if (!caseFile) {
    return (
      <div className="px-5 py-12 text-center text-sm text-stone-500">
        No facts captured yet.
      </div>
    );
  }

  const hasSenior =
    caseFile.senior &&
    (caseFile.senior.name ||
      caseFile.senior.age ||
      caseFile.senior.living_situation ||
      caseFile.senior.citizenship ||
      (caseFile.senior.conditions && caseFile.senior.conditions.length > 0));

  return (
    <div className="px-5 pt-5 pb-2 space-y-3">
      {conversation.length > 0 && (
        <div className="bg-stone-50 rounded-2xl p-4 border border-stone-100">
          <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-1.5">
            Our conversation
          </p>
          <div className="space-y-2">
            {conversation
              .filter((t) => t.role === "caregiver")
              .map((t, i) => (
                <p key={i} className="text-sm text-stone-700 italic leading-relaxed">
                  &ldquo;{t.content}&rdquo;
                </p>
              ))}
          </div>
        </div>
      )}

      {hasSenior && (
        <div className="border border-stone-200 rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-2">
            Profile
          </p>
          <ul className="space-y-1.5 text-sm text-stone-800">
            {caseFile.senior?.name && (
              <li className="flex justify-between">
                <span className="text-stone-500">Name</span>
                <span className="font-medium">{caseFile.senior.name}</span>
              </li>
            )}
            {caseFile.senior?.age != null && (
              <li className="flex justify-between">
                <span className="text-stone-500">Age</span>
                <span className="font-medium">{caseFile.senior.age}</span>
              </li>
            )}
            {caseFile.senior?.living_situation && (
              <li className="flex justify-between">
                <span className="text-stone-500">Living</span>
                <span className="font-medium text-right">{caseFile.senior.living_situation}</span>
              </li>
            )}
            {caseFile.senior?.citizenship && (
              <li className="flex justify-between">
                <span className="text-stone-500">Citizenship</span>
                <span className="font-medium">{caseFile.senior.citizenship}</span>
              </li>
            )}
            {caseFile.senior?.conditions && caseFile.senior.conditions.length > 0 && (
              <li>
                <p className="text-stone-500 mb-1">Conditions</p>
                <ul className="space-y-0.5">
                  {caseFile.senior.conditions.map((c, i) => (
                    <li key={i} className="text-stone-800">• {c}</li>
                  ))}
                </ul>
              </li>
            )}
          </ul>
        </div>
      )}

      {caseFile.trigger && (
        <div className="border border-stone-200 rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-2">
            Trigger
          </p>
          <p className="text-sm text-stone-800">{caseFile.trigger}</p>
        </div>
      )}

      {caseFile.care_needs && caseFile.care_needs.length > 0 && (
        <div className="border border-stone-200 rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-2">
            Care needs
          </p>
          <ul className="space-y-1.5 text-sm text-stone-800">
            {caseFile.care_needs.map((n, i) => (
              <li key={i}>
                • {n.description}
                {n.duration && <span className="text-stone-500"> ({n.duration})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {caseFile.income && (caseFile.income.estimate || caseFile.income.per_month_sgd) && (
        <div className="border border-stone-200 rounded-2xl p-4 bg-amber-50/40">
          <div className="flex items-center justify-between mb-2">
            <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold">
              Income
            </p>
            {caseFile.income.confidence && caseFile.income.confidence !== "stated" && (
              <span className="text-[10px] bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full font-medium capitalize">
                {caseFile.income.confidence}
              </span>
            )}
          </div>
          <p className="text-sm text-stone-800">
            {caseFile.income.estimate ||
              (caseFile.income.per_month_sgd
                ? `~S$${caseFile.income.per_month_sgd}/month`
                : "")}
          </p>
        </div>
      )}

      {caseFile.household && (caseFile.household.caregivers?.length || caseFile.household.notes) && (
        <div className="border border-stone-200 rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-2">
            Household
          </p>
          {caseFile.household.caregivers && caseFile.household.caregivers.length > 0 && (
            <ul className="text-sm text-stone-800 space-y-0.5 mb-1">
              {caseFile.household.caregivers.map((c, i) => (
                <li key={i}>• {c}</li>
              ))}
            </ul>
          )}
          {caseFile.household.notes && (
            <p className="text-sm text-stone-600 mt-1">{caseFile.household.notes}</p>
          )}
        </div>
      )}

      {caseFile.existing_schemes && caseFile.existing_schemes.length > 0 && (
        <div className="border border-stone-200 rounded-2xl p-4">
          <p className="text-[11px] uppercase tracking-wider text-stone-500 font-semibold mb-2">
            Already in place
          </p>
          <ul className="text-sm text-stone-800 space-y-0.5">
            {caseFile.existing_schemes.map((s, i) => (
              <li key={i}>• {s}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ErrorView({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="px-7 pt-16 pb-10 flex flex-col items-center text-center fade-in">
      <div className="w-12 h-12 rounded-2xl bg-red-50 flex items-center justify-center text-red-600 mb-5">
        <svg className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
        </svg>
      </div>
      <h2 className="text-lg font-semibold text-stone-900 mb-2">Something went wrong</h2>
      <p className="text-sm text-stone-600 leading-relaxed max-w-[300px] mb-6">{message}</p>
      <button
        onClick={onRetry}
        className="px-5 py-2.5 rounded-xl bg-stone-900 text-white text-sm font-semibold"
      >
        Back
      </button>
    </div>
  );
}
