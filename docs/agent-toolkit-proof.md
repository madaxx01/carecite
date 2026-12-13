# AWS Agent Toolkit + Amplify Skill Proof (CareCite)

This document verifies that the official **AWS Amplify (`aws-amplify` v3)** skill was installed via the **AWS Agent Toolkit** (`aws-cli/2.43.7`) and actively used to scaffold, migrate, verify, integrate Bedrock, and deploy **CareCite**.

## 1. Skill Installation Command

```bash
aws agent-toolkit add-skill --skill-name aws-amplify
```

Verified via `aws agent-toolkit list-installed-skills`:

```text
aws-cli/2.43.7 Python/3.14.10 Windows/11 exe/AMD64

  agent: Universal (Codex, Devin, Gemini CLI, OpenCode, Windsurf)
  name:  aws-amplify (v3)
  path:  C:\Users\peter\.agents\skills\aws-amplify\SKILL.md
```

## 2. Amplify Gen 3 Workflow Executed

1. **Fullstack Init:** `aws amplifygen3 local init --type fullstack --app carecite`
2. **Database Migration + CiteMem Triggers + RLS:**
   `aws amplifygen3 local migration create --description "create carecite ledger"`
   Applied `migrations/20261213140300_create_carecite_ledger.sql` locally and in AWS Amplify Managed Postgres with RLS active on all 5 tables (`care_circles`, `care_sources`, `care_facts`, `handoff_cards`, `guardrail_events`).
3. **Local Stack Verification:** `aws amplifygen3 local run` + `aws amplifygen3 local migration list` + `aws amplifygen3 local db query`
4. **Passwordless Amazon Bedrock Integration:**
   ```bash
   aws amplifygen3 integration connect bedrock \
     --name carecite_ai \
     --app carecite \
     --arn arn:aws:bedrock:us-east-1:510869689456:inference-profile/us.amazon.nova-2-lite-v1:0 \
     --env preview
   ```
   Verified via `aws amplifygen3 integration get --name carecite_ai`:
   - `Type: aws:bedrock:model`
   - `Model: us.amazon.nova-2-lite-v1:0`
   - `BEDROCK_REGION = us-east-1`
   - `BEDROCK_MODEL_ID = us.amazon.nova-2-lite-v1:0`
   - Connected to `preview` and `production`
5. **Cloud Deployment:** `aws amplifygen3 deploy -e production` (live at https://carecite.amplify.app, `db lint` 0 warnings / 0 errors).
