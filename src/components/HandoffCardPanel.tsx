"use client";

import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Printer,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { computeStaleDiffs } from "@/lib/citemem";
import type { CareCircle, CareFact, HandoffCard } from "@/lib/types";

interface HandoffCardPanelProps {
  circle: CareCircle;
  handoff: HandoffCard;
  facts: CareFact[];
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onSelectFactKey: (factKey: string) => void;
}

function renderSummaryLineWithCitations(
  line: string,
  onSelectFactKey: (key: string) => void
) {
  const parts = line.split(/(\[[a-z0-9:_-]+\s+rev\s+\d+\])/gi);
  return parts.map((part, idx) => {
    const match = part.match(/^\[([a-z0-9:_-]+)\s+rev\s+(\d+)\]$/i);
    if (!match) {
      return <span key={idx}>{part}</span>;
    }
    const factKey = match[1].toLowerCase();
    const rev = match[2];
    return (
      <button
        key={idx}
        type="button"
        onClick={() => onSelectFactKey(factKey)}
        className="mx-0.5 inline-flex items-center rounded-md border border-[#B8DDD5] bg-[#EAF6F3] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#0F5C5C] transition hover:bg-[#D5ECE7]"
        title={`Inspect verbatim quote & revision trail for ${factKey}`}
      >
        {factKey} r{rev}
      </button>
    );
  });
}

export function HandoffCardPanel({
  circle,
  handoff,
  facts,
  refreshing,
  onRefresh,
  onSelectFactKey,
}: HandoffCardPanelProps) {
  const diffs = computeStaleDiffs(handoff, facts);
  const isStale = handoff.is_stale || diffs.length > 0;
  const currentCount = facts.filter((f) => f.is_current).length;

  return (
    <section
      className={`print-only-card overflow-hidden rounded-2xl border bg-white shadow-xs transition-all ${
        isStale
          ? "border-red-300 ring-2 ring-red-500/20"
          : "border-[#D6E1DE]"
      }`}
    >
      {/* Top Status Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 ${
          isStale
            ? "bg-red-700 text-white"
            : "bg-[#0F5C5C] text-white"
        }`}
      >
        <div className="flex items-center gap-2.5">
          {isStale ? (
            <span className="relative flex h-3 w-3 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-200 opacity-80" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-white" />
            </span>
          ) : (
            <CheckCircle2 className="h-5 w-5 shrink-0 text-[#86EFAC]" />
          )}
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold uppercase tracking-wider">
                {isStale
                  ? "STALE — Underlying Care Record Changed"
                  : "Shift Handoff & ER Card • Fresh & Cited"}
              </h2>
              <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] font-semibold">
                {isStale
                  ? `${diffs.length || 1} unreflected change${diffs.length === 1 ? "" : "s"}`
                  : `${handoff.based_on_fact_ids.length}/${currentCount} facts cited`}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-white/85">
              {isStale
                ? handoff.stale_reason ||
                  "Do not hand off or print until refreshed — a cited medication, allergy, or order was updated."
                : `Synced with all current quote-backed records • Built with ${handoff.model_id}`}
            </p>
          </div>
        </div>

        <div className="no-print flex items-center gap-2">
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold shadow-xs transition disabled:opacity-60 ${
              isStale
                ? "bg-white text-red-800 hover:bg-red-50"
                : "bg-white/15 text-white hover:bg-white/25"
            }`}
          >
            {refreshing ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {refreshing
              ? "Rebuilding via Bedrock..."
              : isStale
              ? "Refresh Card via Bedrock"
              : "Rebuild with Bedrock"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white transition hover:bg-white/25"
            title="Print 1-Page ER / Shift Handoff Card"
          >
            <Printer className="h-3.5 w-3.5" />
            Print ER Card
          </button>
        </div>
      </div>

      {/* Exact Quote Diff Strip when STALE */}
      {isStale && diffs.length > 0 && (
        <div className="border-b border-red-200 bg-red-50/90 px-5 py-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-red-900">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            Why This Handoff Card Flipped STALE (Exact Provenance Diff)
          </div>
          <div className="space-y-2">
            {diffs.map((diff) => (
              <button
                key={diff.fact_key}
                type="button"
                onClick={() => onSelectFactKey(diff.fact_key)}
                className="block w-full rounded-xl border border-red-200 bg-white px-3.5 py-2.5 text-left transition hover:border-red-300 hover:shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-red-950">
                    {diff.title}{" "}
                    <span className="font-mono text-[11px] font-medium text-red-700">
                      [{diff.fact_key}]
                    </span>
                  </span>
                  <span className="rounded-md bg-red-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-red-800">
                    {diff.previous_revision
                      ? `rev ${diff.previous_revision} → rev ${diff.current_revision}`
                      : `new rev ${diff.current_revision}`}
                  </span>
                </div>
                {diff.previous_value ? (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
                    <span className="rounded bg-red-50 px-1.5 py-0.5 text-red-700 line-through">
                      {diff.previous_value}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-red-500" />
                    <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-900">
                      {diff.current_value}
                    </span>
                  </div>
                ) : (
                  <p className="mt-1 text-xs font-medium text-emerald-900">
                    Added ({diff.current_status}): {diff.current_value}
                  </p>
                )}
                <p className="mt-1.5 font-editorial text-xs italic text-[#5B4423]">
                  Cited quote: &ldquo;{diff.evidence_quote}&rdquo;
                </p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Printable Patient Strip */}
      <div className="grid gap-3 border-b border-[#E5ECEA] bg-[#F9FBFA] px-5 py-3 text-xs sm:grid-cols-3">
        <div>
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#647A75]">
            Patient &amp; DOB
          </span>
          <span className="font-semibold text-[#132624]">
            {circle.patient_name}
          </span>
          {circle.patient_dob && (
            <span className="ml-1.5 text-[#506864]">{circle.patient_dob}</span>
          )}
        </div>
        <div>
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#647A75]">
            Primary Physician
          </span>
          <span className="font-medium text-[#1F3532]">
            {circle.primary_physician || "Not listed"}
          </span>
        </div>
        <div>
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#647A75]">
            Emergency Contact &amp; Pharmacy
          </span>
          <span className="font-medium text-[#1F3532]">
            {circle.emergency_contact || circle.pharmacy_info || "Not listed"}
          </span>
        </div>
      </div>

      {/* Critical Alerts */}
      {handoff.critical_alerts && handoff.critical_alerts.length > 0 && (
        <div className="border-b border-[#E5ECEA] bg-[#FFFBEB] px-5 py-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-900">
            <ShieldAlert className="h-3.5 w-3.5 text-amber-700" />
            Critical 2:00 AM Triage Alerts
          </div>
          <div className="flex flex-wrap gap-2">
            {handoff.critical_alerts.map((alert, i) => (
              <span
                key={i}
                className="inline-flex items-center rounded-lg border border-amber-300/80 bg-white px-2.5 py-1 text-xs font-semibold text-amber-950"
              >
                {alert}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Handoff Summary Body */}
      <div className="space-y-2.5 px-5 py-4">
        {handoff.summary_text
          .split("\n")
          .filter((l) => l.trim().length > 0)
          .map((line, i) => (
            <p
              key={i}
              className="text-sm leading-relaxed text-[#1F322F]"
            >
              {renderSummaryLineWithCitations(line, onSelectFactKey)}
            </p>
          ))}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EEF3F1] pt-3 text-[11px] text-[#667B77]">
          <span>
            Click any{" "}
            <code className="rounded bg-[#EAF6F3] px-1 py-0.5 font-mono text-[#0F5C5C]">
              [key rN]
            </code>{" "}
            pill to inspect its verbatim source quote &amp; full revision trail.
          </span>
          <span className="font-mono">
            Last rebuilt:{" "}
            {new Date(handoff.generated_at).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            })}
          </span>
        </div>
      </div>
    </section>
  );
}
