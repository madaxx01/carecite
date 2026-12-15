# CareCite

**Live App:** https://carecite.amplify.app  
**Demo Video (2m 17s):** https://youtu.be/b_sUeWj-e9Q

**Quote-Backed Family Caregiver Handoff & Safety Ledger** — built on **AWS Amplify Gen 3** (Managed Postgres + Row-Level Security + Built-in Auth), **Amazon Bedrock** (`us.amazon.nova-2-lite-v1:0` via passwordless IAM integration), and **CiteMem** provenance invariants.

> Built for the **AWS Amplify Your Ideas Hackathon** (`#social-good`).

![CareCite — Eleanor's Care Circle Overview](docs/media/carecite-overview.png)

| Atomic `STALE` ER Handoff Diff | Fail-Closed Verbatim Quote Gate |
|---|---|
| ![Atomic STALE ER Card Diff](docs/media/carecite-stale-diff.png) | ![Fail-Closed Quote Gate](docs/media/carecite-quote-gate.png) |

---

## Why CareCite Exists (The 2:00 AM Handoff Problem)

Millions of families coordinate care for aging parents across scattered group texts, doctor portal messages, pharmacy labels, and hand-written notes. At 2:00 AM during an ER visit or shift handoff, caregivers face three dangerous failure modes with ordinary note apps and AI summaries:

1. **Silent AI Hallucinations & Paraphrase Drift:** An LLM summarizes *"maybe ask Dr. Patel about lowering her pill"* into *"lowered dosage"* with no link back to who said it.
2. **Authority Collapse:** A sibling's casual text (*"I think Mom stopped taking Eliquis?"*) silently overwrites a verified discharge instruction from the cardiologist.
3. **Lethal Stale Summaries:** A family prints or pins a Care Summary on Sunday. On Tuesday, the doctor halves Lisinopril from `10mg` to `5mg`. On Friday, the pinned ER card still says `10mg`.

---

## How CareCite Solves It (CiteMem Invariants in Postgres + Bedrock)

| Safety Invariant | How CareCite Enforces It |
|---|---|
| **Fail-Closed Verbatim Quote Gate** | Every medication, allergy, doctor order, routine, or watch item **must** cite an exact, character-for-character verbatim substring of an immutable source message — enforced in TypeScript (`src/lib/citemem.ts`) **and** at the database layer via a Postgres `BEFORE INSERT` trigger (`public.enforce_verbatim_quote()`). |
| **Bounded Bedrock Self-Repair** | If Amazon Bedrock paraphrases a quote on turn 1, `/api/ai/extract` automatically feeds the exact quote-mismatch validation error back to Bedrock for a bounded self-repair turn so it copies the verbatim substring. |
| **Caregiver `Verify` Lock** | Once a primary caregiver verifies a clinical order, informal sibling texts or `tentative` guesses are intercepted (`VERIFIED_LOCK_BLOCKED`) instead of silently overwriting verified instructions. |
| **Append-Only Revision Trails** | Dosage changes (`10mg → 5mg`) never overwrite history — they append `rev 2` pointing `supersedes_id` to `rev 1` so anyone can inspect the complete timeline and highlighted source quotes. |
| **Atomic `STALE` ER Handoff Card** | The printable 1-page Shift Handoff & Emergency Card stores `based_on_fact_ids`. A Postgres `AFTER INSERT OR UPDATE` trigger (`public.mark_handoff_cards_stale()`) atomically flips `handoff_cards.is_stale = true` in the same transaction whenever any underlying care fact changes — surfacing an unmistakable crimson **STALE** banner with exact inline quote diffs until rebuilt via Bedrock. |
| **Multi-Caregiver Circles & Role-Based RLS** | Private care circles support shared membership (`care_circle_members` + expiring one-time `care_circle_invites` links) with database-enforced RLS roles (`owner`, `primary_caregiver`, `contributor`, `viewer`). Invited caregivers accept the HIPAA Notice & Waiver on join, and `contributor` accounts cannot overwrite `verified` records even at the Postgres RLS layer. The public **Eleanor Vance Judge Sandbox** remains zero-login right on the landing page. |

---

## Architecture

- **Frontend:** Next.js 16 (App Router) + Tailwind CSS v4 + `@aws-amplifygen3/adapter-nextjs`
- **Backend & Database:** AWS Amplify Gen 3 Managed Postgres (`migrations/20261213140300_create_carecite_ledger.sql`) + PostgREST Data API + Built-in Auth (`@aws-amplifygen3/backend-client-js`)
- **AI Extraction & Handoff Synthesis:** First-party passwordless **Amazon Bedrock** integration (`aws amplifygen3 integration connect bedrock`) via Vercel AI SDK (`ai` v7 + `@ai-sdk/amazon-bedrock` + `fromNodeProviderChain()`) pinned to `us.amazon.nova-2-lite-v1:0`
- **Cost & Abuse Guard:** Per-IP server-side sliding-window rate limiter on `/api/ai/*` routes

---

## Run Locally (AWS Amplify Gen 3 Stack)

### Prerequisites
- Node.js 22.12+ and npm
- AWS CLI v2 (`2.43+` with `aws amplifygen3`) signed in via `aws login`
- Docker (for the local Amplify Gen 3 Postgres + Auth stack)
- AWS Agent Toolkit Amplify skill installed:
  ```bash
  aws agent-toolkit add-skill --skill-name aws-amplify
  ```

### Steps

```bash
# 1. Clone and install dependencies
git clone https://github.com/madaxx01/carecite.git
cd carecite
npm install

# 2. Run CiteMem provenance & invariant unit tests
npm test

# 3. Start the full local Amplify Gen 3 stack (Postgres + Auth + Next.js dev server)
#    Automatically applies migrations/20261213140300_create_carecite_ledger.sql
aws amplifygen3 local run
```

Open the printed `http://localhost:3000` URL to explore **Eleanor's Judge Sandbox** immediately or sign up to create private RLS-protected care circles backed by local Postgres.

### Deploy to AWS Amplify Gen 3 (Free Basic Plan)

```bash
# 1. Verify production build
npm run build

# 2. Deploy preview environment (provisions hosting + Managed Postgres + Auth + migrations)
aws amplifygen3 deploy

# 3. Connect passwordless Amazon Bedrock integration (pinned to Nova 2 Lite inference profile)
aws amplifygen3 integration connect bedrock \
  --name carecite_ai \
  --app carecite \
  --arn arn:aws:bedrock:us-east-1:<YOUR_ACCOUNT_ID>:inference-profile/us.amazon.nova-2-lite-v1:0 \
  --env preview

# 4. Redeploy so the environment receives BEDROCK_REGION and BEDROCK_MODEL_ID
aws amplifygen3 deploy
```

---

## Disclaimer & HIPAA Notice

CareCite is a personal family caregiver coordination and provenance tool. It is **not** a HIPAA-covered entity, Business Associate, or official Electronic Health Record (EHR), and does not provide medical advice, diagnosis, or treatment recommendations. Account creation and private care circle setup require acknowledging the in-app **HIPAA Notice & Liability Waiver** (plus caregiver permission/authority attestation for private care circles), recorded in an append-only Postgres `waiver_consents` table. Always verify medication or care changes with a licensed healthcare professional.
