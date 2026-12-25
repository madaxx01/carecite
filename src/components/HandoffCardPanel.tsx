"use client";

import { ArrowLeft, ArrowRight, FileHeart, Printer, RefreshCw, TriangleAlert } from "lucide-react";
import { computeStaleDiffs } from "@/lib/citemem";
import { HANDOFF_PRINT_DISCLAIMER } from "@/lib/legal";
import type { CareCircle, CareFact, HandoffCard } from "@/lib/types";

interface HandoffCardPanelProps {
  circle: CareCircle;
  handoff: HandoffCard;
  facts: CareFact[];
  expanded: boolean;
  onExpand: (expanded: boolean) => void;
  refreshing: boolean;
  canRefresh?: boolean;
  onRefresh: () => Promise<void>;
  onSelectFactKey: (factKey: string) => void;
}

function renderSummaryLineWithCitations(
  line: string,
  onSelectFactKey: (key: string) => void
) {
  const normalized = line.replace(/\s+([;,.])/g, "$1").replace(/\s{2,}/g, " ");
  const parts = normalized.split(/(\s*\[[a-z0-9:_-]+\s+rev\s+\d+\])/gi);
  return parts.map((part, idx) => {
    const match = part.trim().match(/^\[([a-z0-9:_-]+)\s+rev\s+(\d+)\]$/i);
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
        className="citation"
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
  canRefresh = true,
  expanded,
  onExpand,
  onRefresh,
  onSelectFactKey,
}: HandoffCardPanelProps) {
  const diffs = computeStaleDiffs(handoff, facts);
  const isStale = handoff.is_stale || diffs.length > 0;
  const count = handoff.based_on_fact_ids.length;
  const empty = count === 0 && !isStale;
  const updated = new Date(handoff.generated_at).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  });
  const status = (
    <span className={`badge freshness ${isStale ? "stale" : ""}`}>
      {isStale ? "Stale" : empty ? "No records" : "Up to date"}
    </span>
  );
  const print = (
    <button
      className="btn print" onClick={() => window.print()}
      title="Print handoff card" aria-label="Print handoff card" disabled={refreshing || empty || isStale}
    >
      <Printer size={18} /> {expanded && "Print card"}
    </button>
  );

  const changes = diffs.map((diff) => (
    <button
      key={diff.fact_key}
      className="diff"
      onClick={() => onSelectFactKey(diff.fact_key)}
    >
      <strong>
        {diff.title} · {diff.previous_revision && `Rev ${diff.previous_revision} → `}Rev {diff.current_revision}
      </strong>
      {diff.previous_value && <s>{diff.previous_value} ({diff.previous_status})</s>}
      <span>{diff.current_value} ({diff.current_status})</span>
      <q>{diff.evidence_quote}</q>
    </button>
  ));

  const alerts = handoff.critical_alerts.length > 0 && (
    <section className="panel alerts">
      <h2><TriangleAlert size={21} /> Critical alerts</h2>
      <ul>
        {handoff.critical_alerts.map((alert, i) => {
          const lead = alert.match(/^([A-Z][A-Z /&()-]+)(?= — | if )/)?.[1];
          return (
            <li key={i}>
              {lead ? <><strong>{lead}</strong>{alert.slice(lead.length)}</> : alert}
            </li>
          );
        })}
      </ul>
    </section>
  );

  return (
    <>
      {!expanded && (
        <section className={`handoff-preview no-print ${isStale ? "outdated" : ""}`}>
          <div className="panel-heading">
            <h2><FileHeart size={24} /> Handoff card</h2>
            {status}
          </div>
          <p>
            {isStale
              ? "Records changed. Review the changes and refresh before handing off."
              : empty ? "Add a care record to create your first handoff."
              : `${count} cited ${count === 1 ? "record" : "records"}  ·  Updated ${updated}`}
          </p>
          <div className="flex gap-2.5">
            <button className="btn open-card" onClick={() => onExpand(true)}>
              <span className="long-label">{isStale ? "Review changes" : "View handoff card"}</span>
              <span className="short-label">{isStale ? "Review" : "View card"}</span>
              <ArrowRight size={17} />
            </button>
            {print}
          </div>
        </section>
      )}

      <article className={`panel sheet ${expanded ? "expanded" : ""}`}>
        <div className="sheet-tools no-print">
          <button className="text-link" onClick={() => onExpand(false)}><ArrowLeft size={17} /> Back</button>
          <div className="flex gap-2 flex-wrap">
            {print}
            <button
              className="btn primary"
              disabled={empty || refreshing || !canRefresh}
              title={!canRefresh ? "Viewers have read-only access" : undefined}
              onClick={onRefresh}
            >
              <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
              {refreshing ? "Refreshing…" : "Refresh card"}
            </button>
          </div>
        </div>
        <div className="panel-heading">
          <h2><FileHeart size={25} /> Shift handoff &amp; ER card</h2>
          {status}
        </div>
        {isStale && (
          <section role="alert" className="notice error">
            <h3><TriangleAlert size={19} /> Stale handoff · Refresh before use</h3>
            <p>{handoff.stale_reason || "Care records have changed since this card was created."}</p>
            {changes}
          </section>
        )}

        <h3 className="patient-line">{circle.patient_name} <span>{circle.patient_dob}</span></h3>
        <dl className="details">
          <dt>Primary physician</dt><dd>{circle.primary_physician || "Not listed"}</dd>
          <dt>Emergency contact</dt><dd>{circle.emergency_contact || "Not listed"}</dd>
          <dt>Pharmacy</dt><dd>{circle.pharmacy_info || "Not listed"}</dd>
        </dl>
        {isStale && <h3 className="outdated-label">Previous card · Out of date</h3>}
        {alerts}
        <div className="summary">
          {handoff.summary_text.split("\n").filter((line) => line.trim()).map((line, i) => {
            const heading = line.match(/^•\s+([^:[\]]{1,60}):\s+/);
            return (
              <section key={i}>
                {heading && <h3>{heading[1]}</h3>}
                <p>{renderSummaryLineWithCitations(heading ? line.slice(heading[0].length) : line, onSelectFactKey)}</p>
              </section>
            );
          })}
        </div>
        {!empty && (
          <p className="caption">
            <time dateTime={handoff.generated_at} suppressHydrationWarning>
              {`Updated ${updated} at ${new Date(handoff.generated_at).toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
                timeZoneName: "short",
              })}`}
            </time>
            {` · ${count} cited ${count === 1 ? "record" : "records"} · ${handoff.model_id}`}
          </p>
        )}
        <p className="caption no-print">Select a citation to see its source and revision history. Refreshing rebuilds the summary with Amazon Bedrock.</p>
        <p className="handoff-disclaimer">{HANDOFF_PRINT_DISCLAIMER}</p>
      </article>
      {!expanded && !isStale && alerts && <div className="no-print">{alerts}</div>}
      {!expanded && isStale && (
        <section className="panel alerts no-print">
          <h2><TriangleAlert size={21} /> Changes to review</h2>
          {changes}
          {!diffs.length && <p>{handoff.stale_reason}</p>}
        </section>
      )}
    </>
  );
}
