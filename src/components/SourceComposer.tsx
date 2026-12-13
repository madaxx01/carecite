"use client";

import { useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  FlaskConical,
  Lock,
  MessageSquarePlus,
  Quote,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Wrench,
} from "lucide-react";
import { DEMO_SCENARIOS, type DemoScenarioPreset } from "@/lib/demo-data";
import { evaluateProposals } from "@/lib/citemem";
import type {
  BlockedProposalResult,
  CareFact,
  ExtractionApiResponse,
  ProposedFactChange,
  SourceOrigin,
  VerifiedProposalResult,
} from "@/lib/types";

interface SourceComposerProps {
  existingFacts: CareFact[];
  onCommitSourceAndFacts: (payload: {
    origin: SourceOrigin;
    author_name: string;
    title: string;
    body: string;
    accepted: VerifiedProposalResult[];
    blocked: BlockedProposalResult[];
    repairAttempts: number;
  }) => Promise<void>;
  onRecordTourStep?: (step: "quote_gate" | "stale_card") => void;
}

const ORIGIN_OPTIONS: { value: SourceOrigin; label: string }[] = [
  { value: "portal_summary", label: "Doctor / Patient Portal" },
  { value: "doctor_note", label: "After-Visit Summary" },
  { value: "pharmacy", label: "Pharmacy Label / Call" },
  { value: "caregiver_text", label: "Family Group Text" },
  { value: "discharge", label: "Hospital Discharge" },
];

export function SourceComposer({
  existingFacts,
  onCommitSourceAndFacts,
  onRecordTourStep,
}: SourceComposerProps) {
  const [origin, setOrigin] = useState<SourceOrigin>("portal_summary");
  const [authorName, setAuthorName] = useState("Dr. Maya Patel, MD");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    result: ExtractionApiResponse;
    overriddenKeys: Set<string>;
  } | null>(null);

  function loadScenario(preset: DemoScenarioPreset) {
    setOrigin(preset.origin);
    setAuthorName(preset.author_name);
    setTitle(preset.title);
    setBody(preset.body);
    setError(null);
    setPreview(null);

    if (preset.mode === "hallucination_test") {
      // Directly exercise CiteMem's fail-closed Quote Gate with a simulated AI hallucination
      const hallucinatedProposals: ProposedFactChange[] = [
        {
          fact_key: "med:eliquis",
          category: "medication",
          title: "Eliquis (Apixaban)",
          value_text: "Discontinue all blood thinners immediately",
          status: "refuted",
          evidence_quote: "Doctor said to stop all blood thinners right away.",
          rationale: "Simulated ungrounded AI hallucination not present in source text",
        },
        {
          fact_key: "routine:pillbox-status",
          category: "routine",
          title: "Weekly Pillbox Refill",
          value_text: "Pillbox refilled through Sunday evening",
          status: "active",
          evidence_quote: "Pillbox is refilled through Sunday evening.",
          rationale: "Exact verbatim quote present in source text",
        },
      ];

      const evalRes = evaluateProposals({
        sourceBody: preset.body,
        sourceOrigin: preset.origin,
        existingCurrentFacts: existingFacts,
        proposals: hallucinatedProposals,
      });

      setPreview({
        result: {
          model_id: "citemem-quote-gate-simulator",
          repair_attempts: 0,
          accepted: evalRes.accepted,
          blocked: evalRes.blocked,
          conflicts: evalRes.conflicts,
          note: "Simulated AI Hallucination Test: Notice how CiteMem's fail-closed Verbatim Quote Gate immediately BLOCKED the unquoted blood-thinner claim while permitting the verbatim pillbox quote.",
        },
        overriddenKeys: new Set(),
      });
      onRecordTourStep?.("quote_gate");
    }
  }

  async function handleExtract(e: React.FormEvent) {
    e.preventDefault();
    if (body.trim().length < 5) {
      setError("Please paste or type a care message (at least 5 characters).");
      return;
    }

    setExtracting(true);
    setError(null);
    setPreview(null);

    try {
      const res = await fetch("/api/ai/extract", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          sourceBody: body.trim(),
          sourceOrigin: origin,
          authorName: authorName.trim() || "Family Caregiver",
          existingFacts: existingFacts.filter((f) => f.is_current),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Extraction failed.");
        return;
      }
      setPreview({
        result: data as ExtractionApiResponse,
        overriddenKeys: new Set(),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not reach Bedrock extractor."
      );
    } finally {
      setExtracting(false);
    }
  }

  function toggleOverrideConflict(factKey: string) {
    if (!preview) return;
    const next = new Set(preview.overriddenKeys);
    if (next.has(factKey)) {
      next.delete(factKey);
    } else {
      next.add(factKey);
    }
    setPreview({ ...preview, overriddenKeys: next });
  }

  async function handleCommit() {
    if (!preview) return;
    setCommitting(true);
    setError(null);

    try {
      const promotedConflicts = preview.result.conflicts.filter((c) =>
        preview.overriddenKeys.has(c.proposal.fact_key)
      );
      const remainingBlocked = preview.result.blocked.filter(
        (b) =>
          !(
            b.event_type === "verified_lock_blocked" &&
            preview.overriddenKeys.has(b.proposal.fact_key)
          )
      );

      const finalAccepted = [...preview.result.accepted, ...promotedConflicts];

      await onCommitSourceAndFacts({
        origin,
        author_name: authorName.trim() || "Family Caregiver",
        title:
          title.trim() ||
          `${ORIGIN_OPTIONS.find((o) => o.value === origin)?.label ?? "Care Update"}`,
        body: body.trim(),
        accepted: finalAccepted,
        blocked: remainingBlocked,
        repairAttempts: preview.result.repair_attempts,
      });

      if (finalAccepted.length > 0) {
        onRecordTourStep?.("stale_card");
      }
      if (remainingBlocked.length > 0) {
        onRecordTourStep?.("quote_gate");
      }

      setBody("");
      setTitle("");
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save care update.");
    } finally {
      setCommitting(false);
    }
  }

  return (
    <section className="no-print rounded-2xl border border-[#D6E1DE] bg-white p-5 shadow-xs">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E6F4F1] text-[#0F5C5C]">
            <MessageSquarePlus className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#132624]">
              Log Care Update &amp; Extract Citations
            </h2>
            <p className="text-[11px] text-[#5B726D]">
              Amazon Bedrock + CiteMem Verbatim Quote Gate
            </p>
          </div>
        </div>
      </div>

      {/* 1-Click Scenario Chips */}
      <div className="mb-4 space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#556E69]">
          <FlaskConical className="h-3.5 w-3.5 text-[#0F5C5C]" />
          Try a 1-Click Live Scenario
        </div>
        <div className="grid gap-2">
          {DEMO_SCENARIOS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => loadScenario(preset)}
              className="group rounded-xl border border-[#DCE6E3] bg-[#F8FBFA] px-3 py-2 text-left transition hover:border-[#0F5C5C]/50 hover:bg-[#EFF7F5]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#16302D] group-hover:text-[#0F5C5C]">
                  {preset.label}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    preset.id === "dosage-change"
                      ? "bg-red-100 text-red-800"
                      : preset.id === "sibling-guess"
                      ? "bg-amber-100 text-amber-900"
                      : "bg-purple-100 text-purple-900"
                  }`}
                >
                  {preset.badge}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] leading-snug text-[#5B726D]">
                {preset.description}
              </p>
            </button>
          ))}
        </div>
      </div>

      {/* Form */}
      <form onSubmit={handleExtract} className="space-y-3">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#4A615D]">
              Source Type
            </label>
            <select
              value={origin}
              onChange={(e) => setOrigin(e.target.value as SourceOrigin)}
              className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-2.5 py-2 text-xs font-medium text-[#172321] outline-none focus:border-[#0F5C5C] focus:bg-white"
            >
              {ORIGIN_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-[#4A615D]">
              Author / Source
            </label>
            <input
              type="text"
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              placeholder="Dr. Maya Patel / Marcus"
              className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] px-2.5 py-2 text-xs text-[#172321] outline-none focus:border-[#0F5C5C] focus:bg-white"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-semibold text-[#4A615D]">
            Paste Messy Family Text, Portal Note, or Prescription Label
          </label>
          <textarea
            rows={4}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (preview) setPreview(null);
            }}
            placeholder="Paste a doctor portal note, pharmacy instruction, or sibling group text..."
            className="w-full rounded-xl border border-[#D4DFDC] bg-[#FAFDFC] p-3 text-xs leading-relaxed text-[#172321] outline-none transition focus:border-[#0F5C5C] focus:bg-white focus:ring-2 focus:ring-[#0F5C5C]/15"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={extracting || body.trim().length < 5}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F5C5C] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B4949] disabled:cursor-not-allowed disabled:opacity-55"
        >
          {extracting ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin" />
              Extracting &amp; Verifying Quotes via Bedrock...
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Extract Quote-Backed Facts (Amazon Bedrock)
            </>
          )}
        </button>
      </form>

      {/* CiteMem Verification Preview */}
      {preview && (
        <div className="mt-4 space-y-3 rounded-2xl border border-[#C8DBD6] bg-[#F8FBFA] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#132624]">
              CiteMem Provenance Gate Review
            </span>
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#556B67]">
              <span>{preview.result.model_id}</span>
              {preview.result.repair_attempts > 0 && (
                <span className="inline-flex items-center gap-1 rounded bg-teal-100 px-1.5 py-0.5 font-semibold text-teal-900">
                  <Wrench className="h-3 w-3" />
                  Self-Repaired ({preview.result.repair_attempts})
                </span>
              )}
            </div>
          </div>

          {preview.result.note && (
            <p className="rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-950">
              {preview.result.note}
            </p>
          )}

          {/* Accepted Claims */}
          {preview.result.accepted.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                Passed Verbatim Quote Gate ({preview.result.accepted.length})
              </div>
              {preview.result.accepted.map((item, idx) => (
                <div
                  key={`${item.proposal.fact_key}-${idx}`}
                  className="rounded-xl border border-emerald-200 bg-white p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="text-xs font-bold text-[#132624]">
                      {item.proposal.title}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="rounded bg-[#EEF4F2] px-1.5 py-0.5 font-mono text-[10px] text-[#35524D]">
                        {item.proposal.fact_key}
                      </span>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-900">
                        {item.proposal.status}
                      </span>
                    </div>
                  </div>
                  <p className="mt-1 text-xs font-medium text-[#2A423E]">
                    {item.proposal.value_text}
                  </p>
                  <div className="mt-1.5 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-950">
                    <Quote className="mt-0.5 h-3 w-3 shrink-0 text-amber-700" />
                    <span className="font-editorial italic">
                      &ldquo;{item.proposal.evidence_quote}&rdquo;
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-amber-800">
                      [{item.quote_start}..{item.quote_end}]
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Verified Lock Conflicts */}
          {preview.result.conflicts.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-900">
                <Lock className="h-3.5 w-3.5 text-amber-600" />
                Verified Lock Intercepted ({preview.result.conflicts.length})
              </div>
              {preview.result.conflicts.map((item, idx) => {
                const isOverridden = preview.overriddenKeys.has(
                  item.proposal.fact_key
                );
                return (
                  <div
                    key={`${item.proposal.fact_key}-conflict-${idx}`}
                    className="rounded-xl border border-amber-300 bg-amber-50/80 p-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-amber-950">
                          Protected Order: {item.proposal.title}
                        </span>
                        <p className="mt-0.5 text-[11px] text-amber-900">
                          {item.conflict?.reason}
                        </p>
                      </div>
                    </div>
                    <div className="mt-2 rounded-lg bg-white/90 px-2.5 py-1.5 text-[11px]">
                      <div className="text-[#4E6460]">
                        <strong>Kept Verified:</strong> {item.conflict?.existing_value}
                      </div>
                      <div className="mt-0.5 text-amber-950">
                        <strong>Incoming Guess:</strong> {item.proposal.value_text}
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="text-[10px] font-medium text-amber-900">
                        {isOverridden
                          ? "Caregiver override enabled — will append revision"
                          : "Safe default: verified order stays untouched"}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          toggleOverrideConflict(item.proposal.fact_key)
                        }
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                          isOverridden
                            ? "bg-amber-800 text-white"
                            : "border border-amber-400 bg-white text-amber-900 hover:bg-amber-100"
                        }`}
                      >
                        {isOverridden ? "Keep Locked Instead" : "Caregiver Override"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Hard-Blocked Quote Gate Hallucinations */}
          {preview.result.blocked.filter(
            (b) => b.event_type === "quote_gate_blocked"
          ).length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-red-900">
                <AlertOctagon className="h-3.5 w-3.5 text-red-600" />
                Blocked by Verbatim Quote Gate (
                {
                  preview.result.blocked.filter(
                    (b) => b.event_type === "quote_gate_blocked"
                  ).length
                }
                )
              </div>
              {preview.result.blocked
                .filter((b) => b.event_type === "quote_gate_blocked")
                .map((item, idx) => (
                  <div
                    key={`blocked-${idx}`}
                    className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-950"
                  >
                    <div className="flex items-center gap-1.5 font-bold text-red-900">
                      <ShieldAlert className="h-4 w-4 text-red-600" />
                      REJECTED: {item.proposal.title} — {item.proposal.value_text}
                    </div>
                    <p className="mt-1 text-[11px] text-red-800">
                      Fabricated quote: &ldquo;{item.proposal.evidence_quote}&rdquo;
                    </p>
                    <p className="mt-1 text-[11px] font-medium text-red-900">
                      {item.reason}
                    </p>
                  </div>
                ))}
            </div>
          )}

          {preview.result.accepted.length === 0 &&
            preview.result.conflicts.length === 0 &&
            preview.result.blocked.length === 0 && (
              <p className="text-xs text-[#556B67]">
                No new clinical facts detected — you can still save this message to
                the immutable source timeline.
              </p>
            )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="rounded-xl border border-[#D4DFDC] bg-white px-3 py-1.5 text-xs font-semibold text-[#4D635F] hover:bg-[#F3F6F5]"
            >
              Discard
            </button>
            <button
              type="button"
              disabled={committing}
              onClick={handleCommit}
              className="rounded-xl bg-[#0F5C5C] px-4 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#0B4949] disabled:opacity-60"
            >
              {committing
                ? "Committing to Ledger..."
                : "Commit Source & Verified Facts"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
