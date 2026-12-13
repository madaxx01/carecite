import { generateText } from "ai";
import { z } from "zod";
import { getBedrockModel, getBedrockModelId } from "@/lib/bedrock";
import { evaluateProposals } from "@/lib/citemem";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import type { CareFact, ExtractionApiResponse, ProposedFactChange } from "@/lib/types";

const ExistingFactSchema = z.object({
  id: z.string(),
  circle_id: z.string().default("demo"),
  source_id: z.string().default("demo"),
  fact_key: z.string(),
  category: z.enum(["medication", "allergy", "doctor_order", "routine", "symptom"]),
  revision: z.number().int().min(1),
  title: z.string(),
  value_text: z.string(),
  status: z.enum(["tentative", "active", "verified", "refuted"]),
  evidence_quote: z.string().default(""),
  quote_start: z.number().default(0),
  quote_end: z.number().default(0),
  supersedes_id: z.string().nullable().default(null),
  is_current: z.boolean().default(true),
  verified_by: z.string().nullable().default(null),
  verified_at: z.string().nullable().default(null),
  created_at: z.string().default(""),
});

const ExtractRequestSchema = z.object({
  sourceBody: z.string().min(5).max(4000),
  sourceOrigin: z.enum([
    "doctor_note",
    "pharmacy",
    "caregiver_text",
    "portal_summary",
    "discharge",
  ]),
  authorName: z.string().min(1).max(120),
  existingFacts: z.array(ExistingFactSchema).default([]),
  allowVerifiedOverride: z.boolean().optional().default(false),
});

const RawProposalSchema = z.object({
  fact_key: z.string().min(2),
  category: z.enum(["medication", "allergy", "doctor_order", "routine", "symptom"]),
  title: z.string().min(2),
  value_text: z.string().min(2),
  status: z.enum(["tentative", "active", "verified", "refuted"]),
  evidence_quote: z.string().min(4),
  rationale: z.string().optional(),
});

const ModelOutputSchema = z.object({
  changes: z.array(RawProposalSchema).max(10),
});

function parseJsonFromModelText(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("Model did not return a JSON object.");
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`extract:${ip}`, 30, 60 * 60 * 1000);
  if (!limit.allowed) {
    return Response.json(
      {
        error:
          "Demo AI rate limit reached for this hour (30 requests/hr). Please try again shortly.",
      },
      { status: 429 }
    );
  }

  let parsedBody: z.infer<typeof ExtractRequestSchema>;
  try {
    parsedBody = ExtractRequestSchema.parse(await request.json());
  } catch (err) {
    return Response.json(
      { error: "Invalid extraction request.", details: String(err) },
      { status: 400 }
    );
  }

  const { sourceBody, sourceOrigin, authorName, existingFacts, allowVerifiedOverride } =
    parsedBody;

  const modelId = getBedrockModelId();
  const existingSummary = existingFacts
    .filter((f) => f.is_current)
    .map(
      (f) =>
        `- fact_key: "${f.fact_key}" | category: ${f.category} | title: "${f.title}" | current_value: "${f.value_text}" | status: ${f.status} (rev ${f.revision})`
    )
    .join("\n");

  const instructions = `You are CareCite's clinical-safety provenance extractor.
Extract structured care ledger changes (medications, allergies, doctor orders, routines, symptoms) from ONE newly logged care message.

STRICT RULES (CiteMem Invariants):
1. Return ONLY valid JSON matching: {"changes": [{"fact_key": string, "category": "medication"|"allergy"|"doctor_order"|"routine"|"symptom", "title": string, "value_text": string, "status": "tentative"|"active"|"verified"|"refuted", "evidence_quote": string, "rationale": string}]}
2. EVERY evidence_quote MUST be an EXACT, CHARACTER-FOR-CHARACTER VERBATIM SUBSTRING copied directly from the source message. Do NOT paraphrase, fix typos, add ellipses, or merge distant sentences.
3. Reuse the exact existing fact_key when modifying, updating, confirming, or contradicting an existing fact (for example, updating Lisinopril dosage MUST reuse "med:lisinopril"; mentioning Eliquis stopped MUST reuse "med:eliquis").
4. If the message states a medication/order is unchanged and already matches the existing ledger value, do NOT emit a redundant change for it.
5. Epistemic status rules:
   - If the author expresses uncertainty ("I think", "maybe", "not sure", "?", "might"), status MUST be "tentative".
   - If sourceOrigin is "doctor_note", "portal_summary", "pharmacy", or "discharge" with a clear directive, use "active" (human caregivers still click Verify to lock it, or keep "active").
   - If a message clearly reports stopping a medication, set status to "refuted" (or "tentative" if uncertain like "I think Mom stopped taking..."), and write value_text to describe the NEW claim (e.g., "Possibly stopped yesterday due to bruising — unconfirmed"), NOT a copy of the old dosage.
6. Never invent medical advice or claims not explicitly stated in the source message.`;

  const prompt = `SOURCE ORIGIN: ${sourceOrigin}
AUTHOR: ${authorName}

CURRENT CARE LEDGER FACTS:
${existingSummary || "(empty ledger)"}

NEW SOURCE MESSAGE (copy evidence_quote VERBATIM from inside the triple quotes):
"""
${sourceBody}
"""

Return ONLY the JSON object.`;

  try {
    const model = getBedrockModel();
    const firstTurn = await generateText({
      model,
      instructions,
      prompt,
      temperature: 0.1,
      maxOutputTokens: 1200,
    });

    const parsedFirst = ModelOutputSchema.parse(
      parseJsonFromModelText(firstTurn.text)
    );
    let proposals: ProposedFactChange[] = parsedFirst.changes;
    let repairAttempts = 0;

    let evaluation = evaluateProposals({
      sourceBody,
      sourceOrigin,
      existingCurrentFacts: existingFacts as CareFact[],
      proposals,
      allowVerifiedOverride,
    });

    // CiteMem bounded self-repair: if any proposal failed the verbatim quote check,
    // feed the exact ValidationError back to Bedrock once so it copies the exact substring.
    const quoteFailures = evaluation.blocked.filter(
      (b) => b.event_type === "quote_gate_blocked"
    );

    if (quoteFailures.length > 0) {
      repairAttempts = 1;
      const repairPrompt = `Your previous extraction failed CiteMem's verbatim substring quote gate on ${quoteFailures.length} item(s).
Failed items:
${JSON.stringify(
  quoteFailures.map((f) => ({
    fact_key: f.proposal.fact_key,
    title: f.proposal.title,
    bad_quote: f.proposal.evidence_quote,
    error: f.reason,
  })),
  null,
  2
)}

EXACT SOURCE MESSAGE (you MUST copy evidence_quote verbatim character-for-character from below):
"""
${sourceBody}
"""

Return ONLY the corrected full JSON {"changes": [...]} keeping all valid changes and fixing the failed evidence_quote(s) to exact contiguous substrings from the source message.`;

      const repairTurn = await generateText({
        model,
        instructions,
        prompt: repairPrompt,
        temperature: 0,
        maxOutputTokens: 1200,
      });

      const parsedRepair = ModelOutputSchema.parse(
        parseJsonFromModelText(repairTurn.text)
      );
      proposals = parsedRepair.changes;
      const repairedKeys = new Set(
        quoteFailures.map((f) => f.proposal.fact_key)
      );

      evaluation = evaluateProposals({
        sourceBody,
        sourceOrigin,
        existingCurrentFacts: existingFacts as CareFact[],
        proposals,
        allowVerifiedOverride,
      });

      evaluation.accepted = evaluation.accepted.map((item) => ({
        ...item,
        repaired: repairedKeys.has(item.proposal.fact_key),
      }));
    }

    const response: ExtractionApiResponse = {
      model_id: modelId,
      repair_attempts: repairAttempts,
      accepted: evaluation.accepted,
      blocked: evaluation.blocked,
      conflicts: evaluation.conflicts,
    };

    return Response.json(response);
  } catch (err) {
    console.error("[CareCite /api/ai/extract] Bedrock error:", err);
    return Response.json(
      {
        error:
          "Amazon Bedrock extraction failed. Please check AWS Bedrock credentials/integration and try again.",
        details: err instanceof Error ? err.message : String(err),
      },
      { status: 502 }
    );
  }
}
