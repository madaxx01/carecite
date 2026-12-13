# CareCite: Stopping 2:00 AM Caregiver Medication Errors with Quote-Backed AI Memory on AWS Amplify Gen 3

**Category:** `#social-good`
**Live App:** https://carecite.amplify.app
**Demo Video:** https://youtu.be/b_sUeWj-e9Q
**GitHub Repo:** https://github.com/madaxx01/carecite

---

## Overview of What I Built

**CareCite** is a quote-backed family caregiver handoff and safety ledger built on the **new AWS Amplify Gen 3** (free Basic plan) with **Managed Postgres**, **Row-Level Security (RLS)**, **Built-in Auth**, and a first-party passwordless **Amazon Bedrock** integration (`us.amazon.nova-2-lite-v1:0`).

Anyone visiting CareCite can immediately test **Eleanor's Care Circle** in an interactive zero-login Judge Sandbox — or sign up via Amplify Auth to create private, RLS-isolated care circles for their own loved ones. Every medication, allergy, doctor order, routine, and symptom in the ledger is backed by an **exact verbatim substring quote** from an immutable logged source (doctor portal message, after-visit summary, pharmacy label, or family text), with append-only revision trails (`rev 1 → rev 2`), caregiver **Verify** locks, and a printable 1-page **Shift Handoff & ER Card** that atomically flips **`STALE`** the instant any underlying care record changes.

---

## Why It Matters & The Problem It Solves

According to the [AARP and National Alliance for Caregiving *Caregiving in the US 2025* report](https://www.aarp.org/pri/topics/ltss/family-caregiving/caregiving-in-the-us-2025/), **63 million American adults** (nearly 1 in 4 U.S. adults — including 59 million caring for another adult) act as family caregivers, often coordinating care for an aging parent across siblings via chaotic 400-message family text threads, patient portal printouts, and pharmacy bottles.

At **2:00 AM**, when a parent feels dizzy or needs an ER visit, the caregiver on duty doesn't need a chatty AI assistant — they need provable ground truth:

1. **Silent AI Paraphrase Drift:** Ordinary AI note summarizers turn *"maybe we should ask Dr. Patel about lowering her blood pressure pill"* into *"blood pressure medication lowered"* — with zero traceability to who said it.
2. **Authority Collapse:** A sibling's uncertain text (*"I think Mom stopped taking Eliquis yesterday?"*) can silently overwrite a verified cardiologist instruction.
3. **Stale Handoff Summaries:** A family prints or pins a Care Summary on Sunday. On Tuesday, Dr. Patel reduces Lisinopril from `10mg` to `5mg`. On Friday, the pinned summary still says `10mg`.

CareCite eliminates all three failure modes by bringing **CiteMem** provenance invariants directly into AWS Amplify Gen 3's Postgres layer and Amazon Bedrock extraction pipeline:

- **Fail-Closed Verbatim Quote Gate:** Every extracted care fact must include an exact character-for-character substring of its source message — verified in TypeScript **and** enforced inside Postgres by a `BEFORE INSERT` trigger (`public.enforce_verbatim_quote()`). Paraphrases and hallucinations are rejected before touching the ledger, while a bounded self-repair turn feeds exact validation errors back to Bedrock if the model slips.
- **Caregiver `Verify` Locks:** Once a primary caregiver verifies a clinical order, casual family texts or `tentative` guesses are intercepted (`VERIFIED_LOCK_BLOCKED`) instead of silently overwriting verified instructions.
- **Atomic `STALE` Shift Handoff / ER Card:** An `AFTER INSERT OR UPDATE` Postgres trigger (`public.mark_handoff_cards_stale()`) atomically flips `handoff_cards.is_stale = true` in the same database transaction whenever any care fact changes, immediately surfacing a crimson **STALE** banner with exact inline quote diffs (`10mg → 5mg`) and a 1-click **Refresh Card via Bedrock** button.

---

## My "Aha" Moment During the Build

My biggest "aha" moment came when moving the **CiteMem** provenance invariants from application memory into **AWS Amplify Gen 3's Managed Postgres migrations**.

Originally, I planned to validate verbatim quotes and mark handoff cards stale purely in Next.js API handlers. After reading the **AWS Agent Toolkit `aws-amplify` (v3)** skill's Postgres & RLS migration rules, I realized I could enforce both invariants **inside Postgres itself**:
1. A `BEFORE INSERT` trigger (`strpos(src.body, NEW.evidence_quote) > 0`) that computes exact character offsets (`quote_start`, `quote_end`) and raises `CITEMEM_QUOTE_MISMATCH` if any client or AI route ever tries to insert an unquoted claim.
2. An `AFTER INSERT OR UPDATE` trigger that flips `handoff_cards.is_stale = true` atomically in the exact same transaction as a medication revision.

Suddenly, safety wasn't just a prompt instruction or a frontend convention — **the database itself refused to store an uncited medical claim or leave a stale ER card looking fresh**. And because Amplify Gen 3 runs the identical Dockerized Postgres + Auth + RLS stack locally (`aws amplifygen3 local run`) and in the cloud (`aws amplifygen3 deploy`), those triggers and RLS policies deployed to AWS unchanged in 58 seconds.

---

## A Tip & Community Resource That Helped Me

Installing the official **`aws-amplify` (v3)** skill via the **AWS Agent Toolkit** (`aws agent-toolkit add-skill --skill-name aws-amplify`) was the single biggest accelerator in this build.

Two specific tips from the Amplify Gen 3 skill references saved hours of trial-and-error:
1. **Upgrade AWS CLI to `2.43+` first** (`aws amplifygen3` lives directly in the latest AWS CLI v2) and use `aws amplifygen3 local run` so the local Postgres, Mailpit, Auth gateway, and Next.js dev server boot together with trusted origins and `AMPLIFY_BACKEND_URL` automatically wired.
2. **Pin Amazon Bedrock to a System-Defined Inference Profile ARN** (`us.amazon.nova-2-lite-v1:0`) via `aws amplifygen3 integration connect bedrock --arn ...` and pass `credentialProvider: fromNodeProviderChain()` to `@ai-sdk/amazon-bedrock` (`ai` v7). That gives you passwordless, least-privilege IAM authentication both locally and in production with zero static AWS keys.

---

## What I Learned & What I Would Do Differently

- **What worked great:** Combining a **zero-login interactive Judge Sandbox** (with 3 one-click scenarios: Dosage Change → `STALE` ER Card, Sibling Guess → `VERIFIED_LOCK_BLOCKED`, and Simulated Hallucination → `QUOTE_GATE_BLOCKED`) with real **Amplify Auth + RLS Postgres** lets evaluators experience the entire product in 30 seconds while still verifying full multi-tenant database isolation.
- **What I would add next:**
  1. **Multi-Caregiver Shared Circles via Invite Links:** Extending our Postgres RLS policies with a `circle_members` join table and a `private.my_circle_ids()` `SECURITY DEFINER` helper (documented right in the Amplify Gen 3 RLS policy guide) so siblings can collaborate on the same parent's ledger with separate accounts.
  2. **Photo/PDF Prescription Ingestion:** Connecting Amplify Gen 3's first-party S3 integration + Bedrock multimodal vision so caregivers can snap a photo of a pill bottle or discharge sheet and cite exact extracted lines.
  3. **SMS / Email `STALE` Alerts:** Notifying the on-duty sibling whenever a doctor portal update flips the ER Handoff Card stale.

---

## What CareCite Costs to Run

CareCite is designed to run on the **AWS Amplify Gen 3 Free Basic Plan** with near-zero marginal AI spend:

| Service | Tier / Usage | Estimated Monthly Cost (1 Family / Hackathon Demo) |
|---|---|---|
| **AWS Amplify Gen 3 Hosting + Managed Postgres + Built-in Auth** | Free **Basic Plan** (`amplify.jsonc`, 1 backend capacity unit) | **$0.00 / month** |
| **Amazon Bedrock (`us.amazon.nova-2-lite-v1:0`)** | Pay-as-you-go via passwordless IAM integration (~700 input + ~250 output tokens per extraction/handoff; rate-limited to 30 req/hr per IP on public demo) | **~$0.05 – $0.50 / month** (for 500–2,000 caregiver updates) |
| **Total Estimated Running Cost** | | **< $1.00 / month** (free tier eligible) |

---

## Proof of AWS Agent Toolkit + Amplify Skill Usage

Installed and verified directly via AWS CLI v2 Agent Toolkit:

```bash
aws agent-toolkit add-skill --skill-name aws-amplify
aws agent-toolkit list-installed-skills
```

- Installed `aws-amplify (v3)` (`SKILL.md` + Gen 3 backend, RLS, migrations, and Bedrock integration references)
- Scaffolded with `aws amplifygen3 local init --type fullstack --app carecite`
- Verified locally with `aws amplifygen3 local run` & `aws amplifygen3 local db query`
- Deployed and wired with `aws amplifygen3 deploy` & `aws amplifygen3 integration connect bedrock`
