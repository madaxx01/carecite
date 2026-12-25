import { generateText } from "ai";
import { z } from "zod";
import { getBedrockModel, getBedrockModelId } from "@/lib/bedrock";
import { checkRateLimitWithGlobalCap, getClientIp } from "@/lib/rate-limit";

const HandoffFactSchema = z.object({
  fact_key: z.string(),
  category: z.enum(["medication", "allergy", "doctor_order", "routine", "symptom"]),
  revision: z.number().int().min(1),
  title: z.string(),
  value_text: z.string(),
  status: z.enum(["tentative", "active", "verified", "refuted"]),
  evidence_quote: z.string(),
});

const HandoffRequestSchema = z.object({
  patientName: z.string().min(1).max(120),
  patientDob: z.string().max(120).optional().default(""),
  primaryPhysician: z.string().max(200).optional().default(""),
  facts: z.array(HandoffFactSchema).min(1).max(40),
});

const HandoffOutputSchema = z.object({
  summary_lines: z.array(z.string().min(6)).min(1).max(6),
  critical_alerts: z.array(z.string().min(4)).max(5),
});

function parseJson(text: string): unknown {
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
  const limit = checkRateLimitWithGlobalCap({
    ipKey: `handoff:ip:${ip}`,
    globalKey: "handoff:global",
    perIpMax: 60,
    globalMax: 300,
    windowMs: 60 * 60 * 1000,
  });
  if (!limit.allowed) {
    return Response.json(
      {
        error:
          limit.reason === "global"
            ? "Demo AI hourly capacity reached. Please try again shortly."
            : "Demo AI rate limit reached for this hour (60 requests/hr). Please try again shortly.",
      },
      { status: 429 }
    );
  }

  let parsedBody: z.infer<typeof HandoffRequestSchema>;
  try {
    parsedBody = HandoffRequestSchema.parse(await request.json());
  } catch (err) {
    return Response.json(
      { error: "Invalid handoff refresh request.", details: String(err) },
      { status: 400 }
    );
  }

  const { patientName, patientDob, primaryPhysician, facts } = parsedBody;
  const modelId = getBedrockModelId();

  const factLines = facts
    .map(
      (f) =>
        `[${f.fact_key} rev ${f.revision}] (${f.category.toUpperCase()} | ${f.status.toUpperCase()}) ${f.title}: ${f.value_text} | Quote: "${f.evidence_quote}"`
    )
    .join("\n");

  const instructions = `You are CareCite's Shift Handoff & Emergency Card writer for family caregivers and ER triage nurses.
Synthesize a concise, scannable, strictly faithful 2:00 AM handoff brief from ONLY the provided quote-backed care facts.

STRICT RULES:
1. Return ONLY valid JSON: {"summary_lines": string[], "critical_alerts": string[]}.
2. Provide 3 to 4 crisp bullet lines in summary_lines (start each with "• "), grouped cleanly: Active Medications, Critical Safety & Orders, and Routine / Watch Items.
3. EVERY medication, dosage, allergy, or watch item in summary_lines MUST end with its exact provenance tag in brackets, e.g. [med:lisinopril rev 2].
4. Clearly flag any "tentative" items as "(Unverified / Pending Doctor Confirmation)" and never present tentative guesses as confirmed medical orders.
5. If a fact is "refuted", mention it only if relevant as discontinued/refuted.
6. Put the top 3–4 life-safety alerts (severe allergies, blood thinners/NSAID restrictions, pulse/BP hold criteria, and any recent dosage changes) in critical_alerts as clean, human-readable ALL-CAPS lead-ins WITHOUT [fact_key rev N] bracket tags inside critical_alerts. Preserve exact medication spellings (e.g. ELIQUIS, LISINOPRIL, METOPROLOL).
7. NEVER invent dosages, schedules, or conditions not present in the facts.`;

  const prompt = `PATIENT: ${patientName}${patientDob ? ` (${patientDob})` : ""}
PRIMARY PHYSICIAN: ${primaryPhysician || "Not listed"}

CURRENT QUOTE-BACKED CARE LEDGER:
${factLines}

Return ONLY the JSON object.`;

  try {
    const model = getBedrockModel();
    const { text } = await generateText({
      model,
      instructions,
      prompt,
      temperature: 0.1,
      maxOutputTokens: 900,
    });

    const parsed = HandoffOutputSchema.parse(parseJson(text));
    const cleanSummaryLines = parsed.summary_lines
      .map((line) =>
        line
          .replace(/\s+([;,.])/g, "$1")
          .replace(/\s{2,}/g, " ")
          .trim()
      )
      .filter((line) => line.length > 0);
    const cleanAlerts = parsed.critical_alerts
      .map((a) => a.replace(/\s*\[[a-z0-9:_-]+\s+rev\s+\d+\]/gi, "").trim())
      .filter((a) => a.length > 0);
    return Response.json({
      model_id: modelId,
      summary_text: cleanSummaryLines.join("\n"),
      critical_alerts: cleanAlerts,
      generated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[CareCite /api/ai/handoff] Bedrock error:", err);
    return Response.json(
      {
        error:
          "Amazon Bedrock handoff refresh failed. Please check AWS Bedrock credentials/integration and try again.",
        details: err instanceof Error ? err.message : String(err),
      },
      { status: 502 }
    );
  }
}
