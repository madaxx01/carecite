"use client";

import {
  CheckCircle2,
  Clock,
  FileText,
  History,
  Lock,
  Quote,
  ShieldAlert,
  X,
} from "lucide-react";
import { splitSourceWithHighlight } from "@/lib/citemem";
import type { CareFact, CareSource, FactStatus } from "@/lib/types";

interface EvidenceDrawerProps {
  factKey: string | null;
  facts: CareFact[];
  sources: CareSource[];
  onClose: () => void;
  onChangeStatus: (fact: CareFact, nextStatus: FactStatus) => Promise<void>;
  busy?: boolean;
}

const ORIGIN_LABELS: Record<string, string> = {
  doctor_note: "Doctor Visit Note",
  portal_summary: "Patient Portal",
  pharmacy: "Pharmacy Label",
  caregiver_text: "Family Text",
  discharge: "Hospital Discharge",
};

const STATUS_BADGE: Record<
  FactStatus,
  { label: string; className: string }
> = {
  verified: {
    label: "Verified & Locked",
    className: "bg-[#DCFCE7] text-[#14532D] border-[#86EFAC]",
  },
  active: {
    label: "Active (Unverified)",
    className: "bg-[#E0F2FE] text-[#075985] border-[#7DD3FC]",
  },
  tentative: {
    label: "Tentative Guess",
    className: "bg-[#FEF3C7] text-[#92400E] border-[#FCD34D]",
  },
  refuted: {
    label: "Refuted / Stopped",
    className: "bg-[#F3F4F6] text-[#4B5563] border-[#D1D5DB] line-through",
  },
};

export function EvidenceDrawer({
  factKey,
  facts,
  sources,
  onClose,
  onChangeStatus,
  busy = false,
}: EvidenceDrawerProps) {
  if (!factKey) return null;

  const revisions = facts
    .filter((f) => f.fact_key === factKey)
    .sort((a, b) => b.revision - a.revision);

  const current = revisions.find((r) => r.is_current) ?? revisions[0];
  if (!current) return null;

  const sourceMap = new Map(sources.map((s) => [s.id, s]));

  return (
    <div className="no-print fixed inset-0 z-50 flex justify-end bg-[#0F2422]/45 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[#E3EAE8] px-6 py-5">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-[#EEF4F2] px-2 py-0.5 font-mono text-[11px] font-medium text-[#3B5954]">
                {current.fact_key}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  STATUS_BADGE[current.status].className
                }`}
              >
                {current.status === "verified" && <Lock className="h-3 w-3" />}
                {STATUS_BADGE[current.status].label}
              </span>
              <span className="font-mono text-[11px] text-[#667B77]">
                rev {current.revision} • {revisions.length}{" "}
                {revisions.length === 1 ? "revision" : "revisions"}
              </span>
            </div>
            <h2 className="font-editorial text-2xl font-semibold text-[#132624]">
              {current.title}
            </h2>
            <p className="mt-1 text-sm font-medium text-[#2A423E]">
              {current.value_text}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close evidence inspector"
            className="rounded-lg p-1.5 text-[#5D726E] transition hover:bg-[#F1F5F4]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Action Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3EAE8] bg-[#F8FBFA] px-6 py-3">
          <div className="text-xs text-[#4C6560]">
            {current.status === "verified" ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#14532D]">
                <Lock className="h-3.5 w-3.5" />
                Protected by Verified Lock ({current.verified_by || "Primary Caregiver"})
              </span>
            ) : (
              <span>
                Verify this quote-backed record to lock it against casual sibling guesses.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {current.status !== "verified" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onChangeStatus(current, "verified")}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F5C5C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0B4949] disabled:opacity-60"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Verify &amp; Lock
              </button>
            )}
            {current.status !== "refuted" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onChangeStatus(current, "refuted")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 transition hover:bg-red-50 disabled:opacity-60"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                Mark Discontinued
              </button>
            )}
          </div>
        </div>

        {/* Revision Trail */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#556E69]">
            <History className="h-4 w-4 text-[#0F5C5C]" />
            Append-Only CiteMem Revision Trail
          </div>

          {revisions.map((rev) => {
            const src = sourceMap.get(rev.source_id);
            const parts = src
              ? splitSourceWithHighlight(
                  src,
                  rev.evidence_quote,
                  rev.quote_start,
                  rev.quote_end
                )
              : null;

            return (
              <div
                key={rev.id}
                className={`rounded-2xl border p-4 ${
                  rev.is_current
                    ? "border-[#0F5C5C]/40 bg-[#F9FCFB] shadow-xs"
                    : "border-[#E3EAE8] bg-[#FAFBFB] opacity-85"
                }`}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-md px-2 py-0.5 font-mono text-xs font-semibold ${
                        rev.is_current
                          ? "bg-[#0F5C5C] text-white"
                          : "bg-[#E2E8E6] text-[#4C615D]"
                      }`}
                    >
                      rev {rev.revision} {rev.is_current ? "• CURRENT" : "• SUPERSEDED"}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        STATUS_BADGE[rev.status].className
                      }`}
                    >
                      {STATUS_BADGE[rev.status].label}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[#667B77]">
                    <Clock className="h-3 w-3" />
                    {new Date(rev.created_at).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                </div>

                <p className="mb-3 text-sm font-semibold text-[#132624]">
                  {rev.value_text}
                </p>

                {/* Verbatim Quote Box */}
                <div className="mb-3 rounded-xl border border-amber-200/80 bg-amber-50/70 p-3">
                  <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-amber-900">
                    <span className="inline-flex items-center gap-1">
                      <Quote className="h-3.5 w-3.5" />
                      Verbatim Cited Quote (Verified ✓)
                    </span>
                    <span className="font-mono text-[10px] text-amber-800/80">
                      chars [{rev.quote_start}..{rev.quote_end}]
                    </span>
                  </div>
                  <p className="font-editorial text-sm italic leading-relaxed text-[#2C2412]">
                    &ldquo;{rev.evidence_quote}&rdquo;
                  </p>
                </div>

                {/* Full Source Context with Inline Highlight */}
                {src && parts && (
                  <div className="rounded-xl border border-[#E1E8E6] bg-white p-3">
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#556B67]">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-[#1B3330]">
                        <FileText className="h-3.5 w-3.5 text-[#0F5C5C]" />
                        {ORIGIN_LABELS[src.origin] || src.origin} — {src.author_name}
                      </span>
                      <span>
                        {new Date(src.observed_at).toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                        })}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-[#3D524E]">
                      {parts.before}
                      {parts.matched && (
                        <mark className="rounded bg-amber-200/90 px-1 py-0.5 font-medium text-[#1D1606]">
                          {parts.match}
                        </mark>
                      )}
                      {parts.after}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
