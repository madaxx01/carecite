"use client";

import { BadgeCheck, CircleHelp, CircleMinus, CircleCheck, History, Lock, Quote } from "lucide-react";
import { Modal } from "./AuthModal";
import { splitSourceWithHighlight } from "@/lib/citemem";
import type { CareFact, CareSource, FactStatus } from "@/lib/types";

interface EvidenceDrawerProps {
  factKey: string | null;
  facts: CareFact[];
  sources: CareSource[];
  onClose: () => void;
  onChangeStatus: (fact: CareFact, nextStatus: FactStatus) => Promise<void>;
  notice: { kind: "success" | "warn" | "error"; text: string } | null;
  busy?: boolean;
  canWrite?: boolean;
  canVerify?: boolean;
}

const ORIGIN_LABELS: Record<string, string> = {
  doctor_note: "Doctor Visit Note",
  portal_summary: "Patient Portal",
  pharmacy: "Pharmacy Label",
  caregiver_text: "Family Text",
  discharge: "Hospital Discharge",
};

const STATUS = {
  verified: { label: "Verified", icon: BadgeCheck },
  active: { label: "Active", icon: CircleCheck },
  tentative: { label: "Tentative", icon: CircleHelp },
  refuted: { label: "Stopped", icon: CircleMinus },
};

export function FactBadge({ status }: { status: FactStatus }) {
  const { label, icon: Icon } = STATUS[status];
  return <span className={`badge ${status}`}><Icon size={15} />{label}</span>;
}

export function EvidenceDrawer({
  factKey,
  facts,
  sources,
  onClose,
  onChangeStatus,
  notice,
  busy = false,
  canWrite = true,
  canVerify = true,
}: EvidenceDrawerProps) {
  if (!factKey) return null;

  const revisions = facts
    .filter((f) => f.fact_key.toLowerCase() === factKey.toLowerCase())
    .sort((a, b) => b.revision - a.revision);

  const current = revisions.find((r) => r.is_current) ?? revisions[0];
  if (!current) return null;

  const sourceMap = new Map(sources.map((s) => [s.id, s]));

  return (
    <Modal title={current.title} onClose={onClose} busy={busy} className="drawer">
      <div className="flex flex-wrap items-center gap-3">
        <FactBadge status={current.status} />
        <span className="caption">{current.fact_key} · Revision {current.revision}</span>
      </div>
      <p className="record-value">{current.value_text}</p>
      {current.status === "verified" ? (
        <p className="inline-note"><Lock size={16} /> Verified and locked by {current.verified_by || "Primary caregiver"}</p>
      ) : (
        <p className="caption">Verifying a record protects it from conflicting informal updates.</p>
      )}
      <div className="button-row">
        {canVerify && current.status !== "verified" && (
          <button className="btn primary" disabled={busy} onClick={() => onChangeStatus(current, "verified")}>
            <BadgeCheck size={17} /> Verify &amp; lock
          </button>
        )}
        {canWrite && (canVerify || current.status !== "verified") && current.status !== "refuted" && (
          <button className="btn danger" disabled={busy} onClick={() => onChangeStatus(current, "refuted")}>
            Mark discontinued
          </button>
        )}
      </div>
      {!canVerify && (
        <p className="caption mt-2">
          {canWrite
            ? "Only the circle owner or a primary caregiver can verify or modify verified records."
            : "You have read-only viewer access to this care circle."}
        </p>
      )}

      {notice && <p role="status" className={`notice mt-4 ${notice.kind}`}>{notice.text}</p>}
      <h3 className="section-label"><History size={17} /> Revision history</h3>
      {revisions.map((rev) => {
        const src = sourceMap.get(rev.source_id);
        const parts = src && splitSourceWithHighlight(src, rev.evidence_quote, rev.quote_start, rev.quote_end);
        return (
          <article key={rev.id} className="revision">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <strong>Revision {rev.revision} · {rev.is_current ? "Current" : "Superseded"}</strong>
              <FactBadge status={rev.status} />
            </div>
            <p className="caption">{new Date(rev.created_at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</p>
            {!rev.is_current && <p>{rev.value_text}</p>}
            <blockquote>
              <div className="quote-label"><Quote size={15} /> Source quote · Characters {rev.quote_start}–{rev.quote_end}</div>
              “{rev.evidence_quote}”
            </blockquote>
            {src && parts && (
              <>
                <strong>{src.title || ORIGIN_LABELS[src.origin]}</strong>
                <p className="caption">
                  {src.author_name} · {ORIGIN_LABELS[src.origin]} · {new Date(src.observed_at).toLocaleDateString("en-US")}
                </p>
                <p className="source-body">
                  {parts.before}{parts.matched && <mark>{parts.match}</mark>}{parts.after}
                </p>
              </>
            )}
          </article>
        );
      })}
    </Modal>
  );
}
