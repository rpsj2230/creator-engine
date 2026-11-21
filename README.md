# Creator Engine

An AI-powered creator business engine. Each brand (for example *The NRI Techie*) has its own Brand Brain, content strategy, agent instructions and budget. Nothing about a brand's niche is hard-coded: pillars, shares, languages, agent instructions and model routing are all data that the owner edits in the app.

## Status

| Phase | Scope | State |
|---|---|---|
| 1 | Accounts, multi-brand, Brand Discovery, Brand Brain (versioned Constitution, pillars, personal knowledge, change history), notifications, installable PWA | Built and tested |
| 2 | AI gateway: providers, encrypted keys, model routing and fallback, quota and budget limits, call ledger, 12-agent team with per-brand instructions | Built and tested; live calls need the server key and provider keys below |
| 3 | Research sources (RSS, Atom, news topics), daily collection, trend radar, idea library | Built and tested. AI topic scoring and strategy selection not started |
| 4 | Scriptwriting, fact-checking, quality scoring | Not started |
| 5 | Images and automated video | Not started |
| 6 | Monthly calendar and Approval Centre | Not started |
| 7 | Publishing to social platforms | Not started |
| 8 | Analytics, monetisation, learning | Not started |
| 9 | Hardening and monitoring | Not started |

Screens exist only for what works. Later modules are added when they are functional.

## Stack

- Next.js 16 (App Router, TypeScript, Tailwind), deployed on Vercel in Mumbai (`bom1`, see `vercel.json`)
- Supabase in Mumbai (`ap-south-1`): Postgres with row-level security, Auth, Vault for API keys
- Every AI provider is reached through one OpenAI-compatible client, so adding a provider needs no code

## Setup

1. Copy `.env.example` to `.env.local`. The two public values are already filled in.
2. Add `SUPABASE_SECRET_KEY` (Supabase dashboard → Project Settings → API keys → secret key). It is used only on the server to read provider keys from the vault and to write the AI call ledger. Never expose it to the browser.
3. `npm install`, then `npm run dev`.

On Vercel, set the same three variables for Production and Preview, plus `CRON_SECRET` (any long random string). Vercel sends it when it calls the daily research collection at `/api/cron/research` (see `vercel.json`).

In Supabase → Authentication → URL Configuration, set **Site URL** to the deployed address and add `<address>/auth/callback` to **Redirect URLs**, so the sign-up confirmation email returns to the app.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Local development |
| `npm run build` | Production build |
| `npm run lint` | Lint |
| `npm run typecheck` | Type check |
| `npm test` | Unit tests (routing rules, brand-context completeness, provider client, Constitution proposal, feed parsing) |

## How the pieces fit

- **Brand Brain** (`supabase/migrations/0001`, `src/app/(app)/brain`): the Brand Constitution is a versioned document. Only an owner can approve a version; an approved version cannot be edited, only superseded. Every change is written to `memory_changes`.
- **Brand Discovery** (`src/app/(app)/discovery`): staged questions; any can be skipped. The proposal is assembled only from the owner's answers (`src/lib/constitution.ts`); unanswered questions become open items, never guesses.
- **Brand context** (`src/lib/ai/context.ts`): every agent call starts by loading the approved Constitution, approved pillars and, where the agent needs it, verified personal knowledge. If any essential part is missing the call does not run and the owner is notified.
- **Routing** (`src/lib/ai/router.ts`): providers are tried in priority order; a provider is skipped when disabled, keyless, over its per-minute or per-day quota, or not cleared to receive personal knowledge. Paid models are blocked when no budget remains. A strong-tier task never falls back to a fast model unless the caller allows it. Reviewers can be kept off the writer's model family.
- **Gateway** (`src/lib/ai/gateway.ts`): runs an agent, falls back on failure (at most four attempts) and records every attempt in `ai_calls` with latency, tokens and cost.
- **Keys** (`supabase/migrations/0003`): saved through `set_ai_provider_secret` into Supabase Vault; readable only by the service role.

## Database migrations

SQL lives in `supabase/migrations` and has been applied to the hosted project in order. Apply new files in sequence.
- **Research** (`src/lib/research`, `supabase/migrations/0004`): each brand follows feeds and news topics. Items are collected daily and on demand, de-duplicated by link, and keep their source link and date. Only public https addresses are fetched. Items become ideas in the idea library, tagged with a pillar.
