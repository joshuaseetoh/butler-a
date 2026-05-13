# Butler A — Handover

For a fresh terminal (or fresh Claude session) picking up Butler A cold. Pair this with the project-wide `../CONTEXT.md` for the broader caregiver-butler context.

---

## TL;DR

Butler A is the **"after-journey" track**: post-handoff group chat where the caregiver, an AI agent, an AIC case officer, and a community volunteer collaboratively close any information gaps and ready a case for submission. Reuses the existing voice-first intake (Welcome → Voice → Review → Multi-turn → Plan) — only the *post-plan* experience is new.

- Runs on **http://localhost:4042** (moved from 4040 — port 4040 is still held by the original `butler/`)
- Sister track: `butler-b/` on port 4041 = self-help walkthrough + vault (different problem)
- Reference / source-of-truth: `butler/` on port 4040 — **do not edit**, that's the unmodified V0

---

## Start fresh

```bash
export PATH="/opt/homebrew/bin:$PATH"    # node/npm not in default PATH
cd /Users/joshuaseetoh/Desktop/GovTech-Hackathon/butler-a
npm run dev    # → http://localhost:4042
```

`.env.local` is already populated (same `OPENAI_API_KEY` as the other butlers).

Don't run `npm run build` while `npm run dev` is running — they share `.next/`.

---

## Architecture: 4 roles, two panes, one source of truth

```
┌──────────── Group chat thread (60%) ────────────┬─── Case report (40%) ───┐
│  [Agent]    AI Agent draft brief                │  Senior name      ✓     │
│  [Officer]  Mdm Tan — "What's mom's exact NRIC?"│  Senior NRIC      ✓     │
│  [User]     Caregiver — "S1234567A"             │  Condition        ✓     │
│  [Agent]    Got it. Auntie, can you also …      │  Household income —     │
│  [Volunteer] Auntie Lim — moral support / jargon│  FAR status       —     │
│                                                 │  Readiness: 60%         │
└─────────────────────────────────────────────────┴─────────────────────────┘
[ Ask Officer ] [ Ask Volunteer ]      Compose box                Viewing as: ▾
```

| Role | Who | Driven by |
|---|---|---|
| **AI Agent** | "AI Agent" | Real GPT-4o, JSON-mode. Drafts the brief, asks for missing info, **emits `caseReportPatch` to update the right pane**. Always auto-replies after every other role's turn. |
| **Caregiver** | "Caregiver (Lily)" | The demo user, typing as themselves |
| **Officer** | "Mdm Tan, AIC" | LLM-simulated (separate persona prompt, terse, professional). The demo user can also play this via role-switcher. |
| **Volunteer** | "Auntie Lim" | LLM-simulated (warm, jargon-translator) |

`grep -n ROLE_NAMES` in `app/handoff/[caseId]/page.tsx` to find/edit the persona display names.

### State

Persistent storage: `localStorage` key `butler-a:case:{caseId}` holds the entire chat state — `{ chatHistory, caseReport, viewingAs, caseFile, officerBrief, language }`. Survives reload. "Start over" in the chat header clears just that case.

The existing intake state at `butler:state:v2` is untouched.

---

## File map (only what's new vs. the original `butler/`)

```
butler-a/
├── HANDOVER.md                              # ← you are here
├── app/
│   ├── page.tsx                             # MODIFIED — see "What changed" below
│   ├── handoff/[caseId]/page.tsx            # NEW — the group chat surface
│   └── api/
│       └── chat/
│           ├── agent/route.ts               # NEW — AI Agent (JSON-mode)
│           ├── officer-sim/route.ts         # NEW — Mdm Tan persona
│           └── volunteer-sim/route.ts       # NEW — Auntie Lim persona
└── lib/
    └── types.ts                             # MODIFIED — added ChatRole, ChatMessage,
                                             #            CaseReport, CaseChatState
```

### What changed in `app/page.tsx`

1. **`processHandoff` now routes** to `/handoff/{case_id}` via `router.push(...)` instead of showing the old `HandoffSentView`. The old view component is left in place but unreachable (intentional — easy one-line revert if needed for the demo).
2. **The handoff CTA appears across all dispositions** (not just `action_ready`). The existing intake prompt is tuned to bias toward `resolved` / `needs_support`, so without this change most demos never see the CTA. Each disposition footer now has its own CTA copy:
   - `action_ready` → "Hand off to AIC officer →"
   - `needs_support` → "Bring in an AIC officer →" (helplines preserved above)
   - `resolved` → "Continue with an AIC officer →"
   - `incomplete` (default) → "Hand off to AIC officer →"

---

## End-to-end demo (5 steps)

1. **Open** http://localhost:4042. Run intake — speak (or type) about an elderly relative needing care. Get to the plan screen.
2. **Tap the teal CTA** in the disposition footer — its label depends on the disposition GPT-4o chose, but they all fire the same `processHandoff`.
3. **Land on `/handoff/CB-2026-XXXXXX`** — AI Agent posts an opening message with the brief, then Mdm Tan (Officer) auto-replies with her first question. Right pane shows seeded case report + readiness %.
4. **Switch role** via header dropdown (Caregiver / Officer / Volunteer). Type a reply. AI Agent auto-replies and may emit a `caseReportPatch` that visibly fills fields and bumps readiness. Use **"Ask Officer"** or **"Ask Volunteer"** to nudge them when it's their turn.
5. **Reload the page** — chat history, case report, and current viewing role persist. "Start over" wipes that one case.

---

## What works today

- Full intake flow (unchanged from V0)
- Handoff CTA reachable from **every** disposition
- Two-pane group chat with role-switcher
- AI Agent reads chat history + case file + officer brief; replies in user's language; emits `caseReportPatch` deltas
- Officer (Mdm Tan) + Volunteer (Auntie Lim) LLM-driven — distinct personas, language-aware
- "Ask Officer" / "Ask Volunteer" buttons trigger an out-of-turn reply
- Live readiness bar on the case-report pane (counts 11 tracked fields)
- Outstanding-items list auto-recomputes on every patch merge
- LocalStorage persistence across reloads
- Type-check clean

---

## Known limitations & open issues

| Issue | Severity | Notes |
|---|---|---|
| Composer is **text-only** — no voice input | High | Voice is the product premise (per AAC field research — see project memory). Lily should be able to speak into the chat. Reuse pattern from butler-b's `/api/transcribe` voice button. |
| Opening AI-Agent message in Mandarin wraps English `brief.situation` content verbatim | Medium | Officer brief is generated in English. Either translate at composition or generate brief in user's language. |
| "I've submitted it" / submission action doesn't exist in the chat | Medium | The case report pane shows readiness % but there's no "submit" or "export" CTA. For demo, just talk it through — for product, add a "Mark submitted" button that emits a JSONL handoff record (like the existing `/api/handoff`). |
| Dead `HandoffSentView` code in `app/page.tsx` | Low | Subagent left it for easy revert. Can be removed if you want. |
| Officer + Volunteer are LLM-simulated | By design | V0 demo scope. For real product, swap to real WhatsApp group bridge or a queue-based handoff to actual AIC officers. |
| Readiness % uses 11 fields, `outstanding_items` lists 6 | Low | Two different denominators. Counts are accurate; just slightly confusing if you stare at both. |
| No request-throttling on the chat APIs | Low | Each chat turn fires GPT-4o. If a user spams Send, you'll burn tokens. Add debouncing later. |

---

## Recent design-audit fixes (don't unwind)

Applied 2026-05-12 after user-test pass:

- Role label **"User"** → **"Caregiver"** (in chat badges + composer placeholder)
- **"Nudge Officer / Nudge Volunteer"** → **"Ask Officer / Ask Volunteer"** (clearer to non-engineers; tooltips spell out who replies)
- Composer placeholder lost its "Cmd/Ctrl + Enter to send" hint (confusing for elderly users)
- Role-switcher dropdown options gained their personas: "Caregiver (Lily)", "Officer (Mdm Tan)", "Volunteer (Auntie Lim)"
- Handoff CTA extended across all dispositions (was `action_ready` only — fixed because the user reported "after diagnosing me with the plan, there are no more followups")

---

## Don't break these

1. **`butler-a:case:{caseId}` localStorage key** — schema is `{ chatHistory, caseReport, viewingAs, caseFile, officerBrief, language }`. Keep separate from `butler:state:v2` (the intake store).
2. **Handoff CTA must remain reachable from every disposition.** Don't reintroduce the `action_ready`-only gate.
3. **Persona display names** (Mdm Tan, Auntie Lim) are SG-authentic — keep them.
4. **AI Agent's opening message is deterministic client-side** (built from the brief in `buildOpeningMessage`). Don't re-route this through GPT-4o — saves a model call and guarantees a clean first paint even offline.
5. **JSON-mode response_format** on `/api/chat/agent` — needed because the agent emits `{ reply, caseReportPatch }`. Don't switch to free-form text or you'll have to re-parse.
6. **Officer + Volunteer prompts** stay English-first but match the user's language. Mdm Tan's professional terse register vs Auntie Lim's warm tone — these are deliberate, don't mash them together.
7. **Mirror-the-channel principle** when voice is added to the chat composer: voice in → voice out, text in → text out. Same pattern as the WhatsApp port in `butler-b/`.

---

## Quick verification when picking up cold

```bash
cd /Users/joshuaseetoh/Desktop/GovTech-Hackathon/butler-a
npm run type-check                    # should pass clean
curl -s -o /dev/null -w "/: %{http_code}\n" http://localhost:4042/
curl -s -o /dev/null -w "/handoff/CB-TEST: %{http_code}\n" http://localhost:4042/handoff/CB-TEST
```

Both should return 200.

---

## Helpful pointers

- Project-wide context: `../CONTEXT.md` — covers the original `butler/`, persona pivot, schemes KB, prompt-engineering tunes
- Sister track (self-help + vault): `../butler-b/` — uses the same `lib/grant-forms.ts` schema-driven approach. The vault concept (auto-fill from prior answers) could be ported back into Butler A's chat in V0.5.
- WhatsApp port (for butler-b, but architecture is reusable): `../butler-b/TWILIO_SETUP.md`
- Field research memory: `/Users/joshuaseetoh/.claude/projects/-Users-joshuaseetoh-Desktop-GovTech-Hackathon/memory/` — voice-is-essential and don't-scope-cut-voice are saved there
