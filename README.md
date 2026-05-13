# Caregiver Butler — V0 Prototype

A voice-first navigator for family caregivers in Singapore. Speak naturally about your parent's situation; get a structured case file and a sequenced plan of schemes to apply for, in the right order.

**This is V0.** It does not submit applications. It demonstrates the experience: voice → case file → sequenced plan with deep links to the actual portals.

## Stack

- Next.js 14 (App Router) + TypeScript + Tailwind
- **OpenAI** for both:
  - **Whisper** (`whisper-1`) — voice transcription with a Singapore-context prompt biasing toward Singlish kinship terms and scheme acronyms
  - **GPT-4o** — case-file extraction + scheme sequencing, JSON-mode output, automatic prompt caching on the schemes KB
- Single API key for the whole stack

## Setup

```bash
cd butler
cp .env.local.example .env.local
# edit .env.local — paste your OPENAI_API_KEY
npm install
npm run dev
```

Open http://localhost:3000 on your phone (or desktop) and tap the mic.

## Project layout

```
butler/
├── app/
│   ├── layout.tsx, globals.css
│   ├── page.tsx                  # the whole UI (single client component)
│   └── api/
│       ├── transcribe/route.ts   # POST audio → Whisper text
│       └── analyze/route.ts      # POST transcript → GPT-4o case file + plan
├── lib/
│   ├── schemes.ts                # 10-scheme knowledge base (HCG, SMF, IDAPE, CHAS, ...)
│   ├── prompts.ts                # system prompt that consumes the KB
│   └── types.ts                  # shared TS types
└── .env.local.example
```

## What's NOT in V0

- No Singpass, no real submission. We deep-link out to SupportGoWhere / eFASS / chas.sg.
- No account / cross-device sync. Case file persists in LocalStorage on the device only.
- No streaming transcript (Whisper one-shot on Done; live-transcript can be added by chunked posts later).
- No long-horizon nudges (Stage 8 of `USER_JOURNEY.md`) — designed but not wired.

## Future swap

The system prompt in `lib/prompts.ts` is model-agnostic. If field tests show GPT-4o is sloppy on the FAR-first sequencing or case-file extraction, swap `app/api/analyze/route.ts` to Claude Opus 4.7 (Anthropic SDK) — about 30 lines of code change.

## Validating in the field

Take the URL to a real caregiver. Watch for:
- Does the welcome screen + mic feel approachable?
- Does Whisper transcribe their actual Singlish?
- Is the case file panel surprising-in-a-good-way ("you got that just from what I said")?
- Does the FAR-first sequencing land?

See `../USER_JOURNEY.md` for the 8-stage walkthrough.
