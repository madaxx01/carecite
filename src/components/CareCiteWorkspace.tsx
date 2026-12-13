"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertOctagon,
  BookOpenCheck,
  CheckCircle2,
  Database,
  FileText,
  HeartPulse,
  Lock,
  LogIn,
  LogOut,
  Pill,
  Plus,
  Quote,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  UserCircle2,
} from "lucide-react";
import { getAmplifyBackend, hasAmplifyBackendConfig } from "@/lib/amplify-client";
import {
  commitFactToPostgres,
  createPrivateCircle,
  insertSourceToPostgres,
  listUserCircles,
  loadCircleBundle,
  logGuardrailEventToPostgres,
  saveRefreshedHandoffToPostgres,
  seedSampleCircleForUser,
  updateFactStatusInPostgres,
} from "@/lib/care-repository";
import { buildBasedOnSnapshots, verifyVerbatimQuote } from "@/lib/citemem";
import { createEleanorDemoBundle } from "@/lib/demo-data";
import type {
  BlockedProposalResult,
  CareCircle,
  CareCircleBundle,
  CareFact,
  CareSource,
  FactCategory,
  FactStatus,
  GuardrailEvent,
  SourceOrigin,
  VerifiedProposalResult,
} from "@/lib/types";
import { AuthModal } from "./AuthModal";
import { EvidenceDrawer } from "./EvidenceDrawer";
import { HandoffCardPanel } from "./HandoffCardPanel";
import { NewCircleModal } from "./NewCircleModal";
import { SourceComposer } from "./SourceComposer";

const SANDBOX_STORAGE_KEY = "carecite_eleanor_sandbox_v1";

interface AuthUser {
  id: string;
  email?: string;
  name?: string;
}

const CATEGORY_META: Record<
  FactCategory,
  { label: string; icon: typeof Pill; accent: string }
> = {
  medication: {
    label: "Medication",
    icon: Pill,
    accent: "text-[#0F5C5C] bg-[#E6F4F1]",
  },
  allergy: {
    label: "Allergy",
    icon: ShieldAlert,
    accent: "text-red-700 bg-red-100",
  },
  doctor_order: {
    label: "Doctor Order",
    icon: Stethoscope,
    accent: "text-indigo-700 bg-indigo-100",
  },
  routine: {
    label: "Routine",
    icon: BookOpenCheck,
    accent: "text-emerald-700 bg-emerald-100",
  },
  symptom: {
    label: "Symptom / Watch",
    icon: Activity,
    accent: "text-amber-800 bg-amber-100",
  },
};

export function CareCiteWorkspace() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [newCircleModalOpen, setNewCircleModalOpen] = useState(false);

  // Mode: "sandbox" (Eleanor's instant public Judge Sandbox) OR "cloud" (Amplify Gen 3 Postgres + RLS)
  const [mode, setMode] = useState<"sandbox" | "cloud">("sandbox");
  const [userCircles, setUserCircles] = useState<CareCircle[]>([]);
  const [activeCircleId, setActiveCircleId] = useState<string | null>(null);

  const [bundle, setBundle] = useState<CareCircleBundle>(() =>
    createEleanorDemoBundle()
  );
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [refreshingHandoff, setRefreshingHandoff] = useState(false);
  const [statusMutating, setStatusMutating] = useState(false);
  const [toast, setToast] = useState<{
    kind: "success" | "warn" | "error";
    text: string;
  } | null>(null);

  const [categoryFilter, setCategoryFilter] = useState<"all" | FactCategory>("all");
  const [selectedFactKey, setSelectedFactKey] = useState<string | null>(null);

  // Interactive 4-Step Judge Tour progress
  const [tourDone, setTourDone] = useState({
    inspect: false,
    quote_gate: false,
    stale_card: false,
    refresh: false,
  });

  const showToast = useCallback(
    (kind: "success" | "warn" | "error", text: string) => {
      setToast({ kind, text });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  // Load persisted sandbox state on mount (browser-only, after hydration)
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const saved = window.localStorage.getItem(SANDBOX_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as CareCircleBundle;
          if (parsed?.circle?.id && Array.isArray(parsed.facts)) {
            setBundle(parsed);
          }
        }
      } catch {
        // Ignore invalid localStorage state
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist sandbox edits cleanly
  useEffect(() => {
    if (mode !== "sandbox") return;
    try {
      window.localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(bundle));
    } catch {
      // Ignore quota errors
    }
  }, [bundle, mode]);

  // Load signed-in user's RLS-protected Postgres circles
  const refreshUserCircles = useCallback(
    async (selectId?: string) => {
      setLoadingCloud(true);
      try {
        const { circles, error } = await listUserCircles();
        if (error) {
          showToast("error", `Could not load private circles: ${error}`);
          return;
        }
        setUserCircles(circles);
        const targetId = selectId || circles[0]?.id || null;
        if (targetId) {
          const loaded = await loadCircleBundle(targetId);
          if (loaded.bundle) {
            setActiveCircleId(targetId);
            setBundle(loaded.bundle);
            setMode("cloud");
          }
        }
      } finally {
        setLoadingCloud(false);
      }
    },
    [showToast]
  );

  // Check Amplify Gen 3 Auth session on load
  useEffect(() => {
    let active = true;
    async function checkSession() {
      if (!hasAmplifyBackendConfig()) {
        if (active) setAuthChecked(true);
        return;
      }
      try {
        const backend = getAmplifyBackend();
        const { data } = await backend.auth.getSession();
        if (!active) return;
        if (data?.session?.user) {
          setUser(data.session.user);
          const { circles } = await listUserCircles();
          if (!active) return;
          setUserCircles(circles);
        }
      } catch {
        // Stay gracefully in public sandbox mode
      } finally {
        if (active) setAuthChecked(true);
      }
    }
    checkSession();
    return () => {
      active = false;
    };
  }, []);

  function switchToSandbox() {
    setMode("sandbox");
    setActiveCircleId(null);
    try {
      const saved = window.localStorage.getItem(SANDBOX_STORAGE_KEY);
      if (saved) {
        setBundle(JSON.parse(saved) as CareCircleBundle);
        return;
      }
    } catch {
      // Fall back to fresh Eleanor bundle
    }
    setBundle(createEleanorDemoBundle());
  }

  function resetSandbox() {
    const fresh = createEleanorDemoBundle();
    setBundle(fresh);
    setMode("sandbox");
    try {
      window.localStorage.removeItem(SANDBOX_STORAGE_KEY);
    } catch {
      // ignore
    }
    setTourDone({
      inspect: false,
      quote_gate: false,
      stale_card: false,
      refresh: false,
    });
    showToast("success", "Reset Eleanor's Care Circle sandbox to initial state.");
  }

  async function handleSelectCloudCircle(circleId: string) {
    setLoadingCloud(true);
    try {
      const { bundle: loaded, error } = await loadCircleBundle(circleId);
      if (error || !loaded) {
        showToast("error", error || "Could not load care circle.");
        return;
      }
      setActiveCircleId(circleId);
      setBundle(loaded);
      setMode("cloud");
    } finally {
      setLoadingCloud(false);
    }
  }

  async function handleSignOut() {
    if (hasAmplifyBackendConfig()) {
      await getAmplifyBackend().auth.signOut().catch(() => {});
    }
    setUser(null);
    setUserCircles([]);
    switchToSandbox();
    showToast("success", "Signed out. Switched back to Eleanor's Judge Sandbox.");
  }

  async function handleCommitSourceAndFacts(payload: {
    origin: SourceOrigin;
    author_name: string;
    title: string;
    body: string;
    accepted: VerifiedProposalResult[];
    blocked: BlockedProposalResult[];
    repairAttempts: number;
  }) {
    const now = new Date().toISOString();

    if (mode === "cloud" && activeCircleId) {
      const { source, error: srcErr } = await insertSourceToPostgres({
        circle_id: activeCircleId,
        origin: payload.origin,
        author_name: payload.author_name,
        title: payload.title,
        body: payload.body,
      });
      if (srcErr || !source) {
        throw new Error(srcErr || "Failed to log care source.");
      }

      const currentByKey = new Map(
        bundle.facts
          .filter((f) => f.is_current)
          .map((f) => [f.fact_key.toLowerCase(), f])
      );

      for (const item of payload.accepted) {
        const existing = currentByKey.get(item.proposal.fact_key.toLowerCase());
        const { error: factErr } = await commitFactToPostgres({
          circle_id: activeCircleId,
          source_id: source.id,
          proposal: item.proposal,
          existingFact: existing,
          verifiedBy: user?.name || user?.email || "Primary Caregiver",
        });
        if (factErr) {
          throw new Error(factErr);
        }
        if (item.repaired) {
          await logGuardrailEventToPostgres({
            circle_id: activeCircleId,
            event_type: "self_repaired",
            proposed_fact_key: item.proposal.fact_key,
            proposed_claim: `${item.proposal.title}: ${item.proposal.value_text}`,
            proposed_quote: item.proposal.evidence_quote,
            reason:
              "Bedrock initial extraction failed CiteMem quote gate and self-repaired to an exact verbatim substring.",
            source_id: source.id,
          });
        }
      }

      for (const blk of payload.blocked) {
        await logGuardrailEventToPostgres({
          circle_id: activeCircleId,
          event_type: blk.event_type,
          proposed_fact_key: blk.proposal.fact_key,
          proposed_claim: `${blk.proposal.title}: ${blk.proposal.value_text}`,
          proposed_quote: blk.proposal.evidence_quote,
          reason: blk.reason,
          source_id: source.id,
        });
      }

      const reloaded = await loadCircleBundle(activeCircleId);
      if (reloaded.bundle) {
        setBundle(reloaded.bundle);
      }
      showToast(
        payload.blocked.length > 0 ? "warn" : "success",
        `Saved to Amplify Postgres (${payload.accepted.length} cited fact${
          payload.accepted.length === 1 ? "" : "s"
        } committed, ${payload.blocked.length} guardrail event${
          payload.blocked.length === 1 ? "" : "s"
        }).`
      );
      return;
    }

    // Public Judge Sandbox mode (runs exact same CiteMem invariants locally!)
    const newSource: CareSource = {
      id: crypto.randomUUID(),
      circle_id: bundle.circle.id,
      origin: payload.origin,
      author_name: payload.author_name,
      title: payload.title,
      body: payload.body,
      observed_at: now,
      created_at: now,
    };

    const updatedFacts = [...bundle.facts];
    const newGuardrails: GuardrailEvent[] = [];
    let lastChangedLabel: string | null = null;

    for (const item of payload.accepted) {
      // Double-check verbatim quote invariant right before committing
      const check = verifyVerbatimQuote(newSource.body, item.proposal.evidence_quote);
      if (!check.ok) {
        newGuardrails.push({
          id: crypto.randomUUID(),
          circle_id: bundle.circle.id,
          event_type: "quote_gate_blocked",
          proposed_fact_key: item.proposal.fact_key,
          proposed_claim: `${item.proposal.title}: ${item.proposal.value_text}`,
          proposed_quote: item.proposal.evidence_quote,
          reason: check.reason,
          source_id: newSource.id,
          created_at: now,
        });
        continue;
      }

      const existingIdx = updatedFacts.findIndex(
        (f) => f.is_current && f.fact_key.toLowerCase() === item.proposal.fact_key.toLowerCase()
      );
      const existing = existingIdx >= 0 ? updatedFacts[existingIdx] : undefined;
      if (existingIdx >= 0) {
        updatedFacts[existingIdx] = {
          ...updatedFacts[existingIdx],
          is_current: false,
        };
      }

      const nextRev = existing ? existing.revision + 1 : 1;
      const newFact: CareFact = {
        id: crypto.randomUUID(),
        circle_id: bundle.circle.id,
        source_id: newSource.id,
        fact_key: item.proposal.fact_key,
        category: item.proposal.category,
        revision: nextRev,
        title: item.proposal.title,
        value_text: item.proposal.value_text,
        status: item.proposal.status,
        evidence_quote: item.proposal.evidence_quote,
        quote_start: check.start,
        quote_end: check.end,
        supersedes_id: existing?.id ?? null,
        is_current: true,
        verified_by:
          item.proposal.status === "verified" ? "Sarah Vance (Primary Caregiver)" : null,
        verified_at: item.proposal.status === "verified" ? now : null,
        created_at: now,
      };
      updatedFacts.unshift(newFact);
      lastChangedLabel = `${newFact.title} (rev ${newFact.revision}, ${newFact.status}) changed`;

      if (item.repaired) {
        newGuardrails.push({
          id: crypto.randomUUID(),
          circle_id: bundle.circle.id,
          event_type: "self_repaired",
          proposed_fact_key: newFact.fact_key,
          proposed_claim: `${newFact.title}: ${newFact.value_text}`,
          proposed_quote: newFact.evidence_quote,
          reason:
            "Initial LLM extraction paraphrased the quote; CiteMem self-repair recovered the exact verbatim substring.",
          source_id: newSource.id,
          created_at: now,
        });
      }
    }

    for (const blk of payload.blocked) {
      newGuardrails.push({
        id: crypto.randomUUID(),
        circle_id: bundle.circle.id,
        event_type: blk.event_type,
        proposed_fact_key: blk.proposal.fact_key,
        proposed_claim: `${blk.proposal.title}: ${blk.proposal.value_text}`,
        proposed_quote: blk.proposal.evidence_quote,
        reason: blk.reason,
        source_id: newSource.id,
        created_at: now,
      });
    }

    setBundle((prev) => ({
      ...prev,
      sources: [newSource, ...prev.sources],
      facts: updatedFacts,
      guardrails: [...newGuardrails, ...prev.guardrails],
      handoff: lastChangedLabel
        ? {
            ...prev.handoff,
            is_stale: true,
            stale_reason: lastChangedLabel,
            updated_at: now,
          }
        : prev.handoff,
    }));

    if (lastChangedLabel) {
      showToast(
        "warn",
        `Ledger updated (${lastChangedLabel}) — ER Handoff Card flipped STALE automatically!`
      );
    } else if (newGuardrails.length > 0) {
      showToast(
        "warn",
        `CiteMem Guardrail intercepted ${newGuardrails.length} unsafe write${
          newGuardrails.length === 1 ? "" : "s"
        } — verified care records remain protected.`
      );
    } else {
      showToast("success", "Logged source message to immutable timeline.");
    }
  }

  async function handleChangeFactStatus(fact: CareFact, nextStatus: FactStatus) {
    setStatusMutating(true);
    try {
      const now = new Date().toISOString();
      if (mode === "cloud" && activeCircleId) {
        const { error } = await updateFactStatusInPostgres({
          fact,
          nextStatus,
          verifiedBy: user?.name || user?.email || "Primary Caregiver",
        });
        if (error) {
          showToast("error", error);
          return;
        }
        const reloaded = await loadCircleBundle(activeCircleId);
        if (reloaded.bundle) setBundle(reloaded.bundle);
        showToast(
          "success",
          `Appended rev ${fact.revision + 1} (${nextStatus}) — Postgres flipped Handoff Card STALE.`
        );
        return;
      }

      // Sandbox append-only revision
      const nextFact: CareFact = {
        ...fact,
        id: crypto.randomUUID(),
        revision: fact.revision + 1,
        status: nextStatus,
        supersedes_id: fact.id,
        is_current: true,
        verified_by:
          nextStatus === "verified" ? "Sarah Vance (Primary Caregiver)" : null,
        verified_at: nextStatus === "verified" ? now : null,
        created_at: now,
      };

      setBundle((prev) => ({
        ...prev,
        facts: [
          nextFact,
          ...prev.facts.map((f) =>
            f.id === fact.id ? { ...f, is_current: false } : f
          ),
        ],
        handoff: {
          ...prev.handoff,
          is_stale: true,
          stale_reason: `${nextFact.title} (rev ${nextFact.revision}, ${nextStatus}) changed`,
          updated_at: now,
        },
      }));
      setTourDone((t) => ({ ...t, stale_card: true }));
      showToast(
        "success",
        `Appended rev ${nextFact.revision} (${nextStatus}) — ER Card marked STALE.`
      );
    } finally {
      setStatusMutating(false);
    }
  }

  async function handleRefreshHandoff() {
    const currentFacts = bundle.facts.filter((f) => f.is_current);
    if (currentFacts.length === 0) {
      showToast("warn", "Add at least one quote-backed care fact before building a Handoff Card.");
      return;
    }

    setRefreshingHandoff(true);
    try {
      const res = await fetch("/api/ai/handoff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          patientName: bundle.circle.patient_name,
          patientDob: bundle.circle.patient_dob,
          primaryPhysician: bundle.circle.primary_physician,
          facts: currentFacts.map((f) => ({
            fact_key: f.fact_key,
            category: f.category,
            revision: f.revision,
            title: f.title,
            value_text: f.value_text,
            status: f.status,
            evidence_quote: f.evidence_quote,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast("error", data.error || "Bedrock handoff refresh failed.");
        return;
      }

      const snapshots = buildBasedOnSnapshots(bundle.facts);

      if (mode === "cloud" && activeCircleId) {
        const saved = await saveRefreshedHandoffToPostgres({
          circle_id: activeCircleId,
          summary_text: data.summary_text,
          critical_alerts: data.critical_alerts,
          based_on_fact_ids: snapshots,
          model_id: data.model_id,
        });
        if (saved.error) {
          showToast("error", saved.error);
          return;
        }
        const reloaded = await loadCircleBundle(activeCircleId);
        if (reloaded.bundle) setBundle(reloaded.bundle);
      } else {
        setBundle((prev) => ({
          ...prev,
          handoff: {
            ...prev.handoff,
            summary_text: data.summary_text,
            critical_alerts: data.critical_alerts,
            based_on_fact_ids: snapshots,
            is_stale: false,
            stale_reason: null,
            model_id: data.model_id,
            generated_at: data.generated_at,
            updated_at: data.generated_at,
          },
        }));
      }

      setTourDone((t) => ({ ...t, refresh: true }));
      showToast(
        "success",
        `Shift Handoff Card rebuilt via Amazon Bedrock (${data.model_id}) — FRESH & CITED!`
      );
    } catch (err) {
      showToast(
        "error",
        err instanceof Error ? err.message : "Could not refresh handoff card."
      );
    } finally {
      setRefreshingHandoff(false);
    }
  }

  const currentFacts = useMemo(() => {
    const allCurrent = bundle.facts.filter((f) => f.is_current);
    const order: Record<FactCategory, number> = {
      allergy: 0,
      medication: 1,
      doctor_order: 2,
      symptom: 3,
      routine: 4,
    };
    return allCurrent
      .filter((f) => categoryFilter === "all" || f.category === categoryFilter)
      .sort((a, b) => order[a.category] - order[b.category]);
  }, [bundle.facts, categoryFilter]);

  const revisionCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const f of bundle.facts) {
      map.set(f.fact_key, (map.get(f.fact_key) ?? 0) + 1);
    }
    return map;
  }, [bundle.facts]);

  const verifiedCount = bundle.facts.filter(
    (f) => f.is_current && f.status === "verified"
  ).length;
  const totalCurrentCount = bundle.facts.filter((f) => f.is_current).length;

  function openFactInspector(factKey: string) {
    setSelectedFactKey(factKey);
    setTourDone((t) => ({ ...t, inspect: true }));
  }

  return (
    <div className="min-h-screen bg-[#F6F8F6]">
      {/* Top Navigation Bar */}
      <header className="no-print sticky top-0 z-30 border-b border-[#DCE5E2] bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F5C5C] text-white shadow-xs">
              <HeartPulse className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-editorial text-xl font-bold tracking-tight text-[#132624]">
                  CareCite
                </span>
                <span className="rounded-full border border-[#C6DFDA] bg-[#ECF7F4] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#0F5C5C]">
                  Amplify Gen 3 + Bedrock
                </span>
              </div>
              <p className="text-[11px] text-[#5B726D]">
                Quote-Backed Family Caregiver Handoff &amp; Safety Ledger
              </p>
            </div>
          </div>

          {/* Mode & Auth Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Switch between Public Judge Sandbox and Signed-In Private Postgres Circles */}
            <div className="flex items-center rounded-xl border border-[#D8E2DF] bg-[#F3F7F6] p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={switchToSandbox}
                className={`rounded-lg px-2.5 py-1 transition ${
                  mode === "sandbox"
                    ? "bg-white text-[#0F5C5C] shadow-xs"
                    : "text-[#58706B] hover:text-[#172321]"
                }`}
              >
                Eleanor Sandbox
              </button>
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    if (userCircles.length > 0) {
                      handleSelectCloudCircle(activeCircleId || userCircles[0].id);
                    } else {
                      setNewCircleModalOpen(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 transition ${
                    mode === "cloud"
                      ? "bg-white text-[#0F5C5C] shadow-xs"
                      : "text-[#58706B] hover:text-[#172321]"
                  }`}
                >
                  <Database className="h-3.5 w-3.5" />
                  My Postgres ({userCircles.length})
                </button>
              )}
            </div>

            {mode === "sandbox" && (
              <button
                type="button"
                onClick={resetSandbox}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4DFDC] bg-white px-3 py-1.5 text-xs font-semibold text-[#475E5A] transition hover:bg-[#F3F7F6]"
                title="Reset Eleanor's Judge Sandbox"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Demo
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setNewCircleModalOpen(true)}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#0F5C5C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#0B4949]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Circle
                </button>
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#D4DFDC] bg-white px-3 py-1.5 text-xs font-semibold text-[#475E5A] hover:bg-[#F3F7F6]"
                >
                  <UserCircle2 className="h-3.5 w-3.5 text-[#0F5C5C]" />
                  <span className="max-w-[110px] truncate">
                    {user.name || user.email}
                  </span>
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F5C5C] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-[#0B4949]"
              >
                <LogIn className="h-3.5 w-3.5" />
                {authChecked ? "Sign In / Save Private Circle" : "Checking Auth..."}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        {/* Toast notification */}
        {toast && (
          <div
            className={`no-print flex items-center justify-between rounded-xl border px-4 py-3 text-xs font-semibold shadow-sm ${
              toast.kind === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-950"
                : toast.kind === "warn"
                ? "border-amber-300 bg-amber-50 text-amber-950"
                : "border-red-300 bg-red-50 text-red-950"
            }`}
          >
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="ml-3 text-xs underline opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Private Cloud Circle Selector Bar */}
        {mode === "cloud" && userCircles.length > 0 && (
          <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#C6DFDA] bg-[#EDF7F4] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold text-[#0F5C5C]">
                <Database className="h-4 w-4" />
                Private AWS Amplify Gen 3 Postgres (RLS Active):
              </span>
              {userCircles.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleSelectCloudCircle(c.id)}
                  className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                    activeCircleId === c.id
                      ? "bg-[#0F5C5C] text-white"
                      : "bg-white text-[#2F4E49] hover:bg-[#E1F1ED]"
                  }`}
                >
                  {c.patient_name}
                </button>
              ))}
            </div>
            {loadingCloud && (
              <span className="font-mono text-[11px] text-[#0F5C5C]">
                Syncing Postgres...
              </span>
            )}
          </div>
        )}

        {/* Guided 4-Step Interactive Judge Tour */}
        {mode === "sandbox" && (
          <div className="no-print rounded-2xl border border-[#CFE0DC] bg-gradient-to-r from-[#EEF7F5] via-white to-[#FBF8F1] p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[#0F5C5C] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                    Interactive Judge Sandbox
                  </span>
                  <h1 className="font-editorial text-lg font-semibold text-[#132624]">
                    Why 2:00 AM caregiver handoffs need quote-backed AI memory
                  </h1>
                </div>
                <p className="mt-0.5 text-xs text-[#4D6561]">
                  Every medication, allergy, and doctor order below requires an{" "}
                  <strong>exact verbatim source quote</strong>. Try the 4 steps below
                  — no login needed (or sign in to persist your own RLS-isolated Postgres circle).
                </p>
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  done: tourDone.inspect,
                  step: "1. Inspect a Quote",
                  hint: "Click Lisinopril or Penicillin below to highlight its exact source quote.",
                },
                {
                  done: tourDone.quote_gate,
                  step: "2. Test Safety Gates",
                  hint: "Try Scenario 2 (Verified Lock) or Scenario 3 (Hallucination Quote Gate).",
                },
                {
                  done: tourDone.stale_card,
                  step: "3. Flip ER Card STALE",
                  hint: "Run Scenario 1 (Dr. Patel lowers Lisinopril 10mg → 5mg) & commit.",
                },
                {
                  done: tourDone.refresh,
                  step: "4. Refresh via Bedrock",
                  hint: "Click Refresh Card via Bedrock to rebuild a fresh cited ER brief.",
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className={`rounded-xl border px-3 py-2 text-xs transition ${
                    item.done
                      ? "border-emerald-300 bg-emerald-50/70"
                      : "border-[#DCE6E3] bg-white/85"
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-[#132624]">
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${
                        item.done ? "text-emerald-600" : "text-[#B5C6C2]"
                      }`}
                    />
                    {item.step}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-snug text-[#58706B]">
                    {item.hint}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Two-Column Main Workspace */}
        <div className="grid items-start gap-6 lg:grid-cols-12">
          {/* Left 7 cols: Handoff Card + Quote-Backed Care Ledger */}
          <div className="space-y-6 lg:col-span-7">
            <HandoffCardPanel
              circle={bundle.circle}
              handoff={bundle.handoff}
              facts={bundle.facts}
              refreshing={refreshingHandoff}
              onRefresh={handleRefreshHandoff}
              onSelectFactKey={openFactInspector}
            />

            {/* Quote-Backed Care Ledger */}
            <section className="no-print rounded-2xl border border-[#D6E1DE] bg-white p-5 shadow-xs">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-editorial text-xl font-semibold text-[#132624]">
                      Quote-Backed Care Ledger
                    </h2>
                    <span className="rounded-full bg-[#E6F4F1] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#0F5C5C]">
                      {verifiedCount}/{totalCurrentCount} Verified
                    </span>
                  </div>
                  <p className="text-xs text-[#5A726D]">
                    Click any card to view its highlighted source quote, character
                    offset, and append-only revision history.
                  </p>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs">
                  {(
                    [
                      { key: "all", label: "All" },
                      { key: "medication", label: "Medications" },
                      { key: "allergy", label: "Allergies" },
                      { key: "doctor_order", label: "Orders" },
                      { key: "symptom", label: "Watch" },
                      { key: "routine", label: "Routine" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setCategoryFilter(tab.key)}
                      className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                        categoryFilter === tab.key
                          ? "bg-[#0F5C5C] text-white"
                          : "bg-[#F2F6F5] text-[#4E6662] hover:bg-[#E4EEEC]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {currentFacts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#CBD8D4] bg-[#F8FBFA] p-8 text-center">
                  <p className="text-sm font-medium text-[#475F5B]">
                    No care records in this category yet.
                  </p>
                  <p className="mt-1 text-xs text-[#6B817D]">
                    Log a doctor note, pharmacy label, or family text on the right to
                    extract verified quote-backed facts.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {currentFacts.map((fact) => {
                    const meta = CATEGORY_META[fact.category];
                    const Icon = meta.icon;
                    const revCount = revisionCounts.get(fact.fact_key) ?? 1;

                    return (
                      <button
                        key={fact.id}
                        type="button"
                        onClick={() => openFactInspector(fact.fact_key)}
                        className={`group flex flex-col justify-between rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md ${
                          fact.category === "allergy"
                            ? "border-red-200 bg-red-50/35 hover:border-red-300"
                            : fact.status === "tentative"
                            ? "border-amber-200 bg-amber-50/35 hover:border-amber-300"
                            : "border-[#DCE6E3] bg-[#FCFDFC] hover:border-[#0F5C5C]/50"
                        }`}
                      >
                        <div>
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold ${meta.accent}`}
                            >
                              <Icon className="h-3.5 w-3.5" />
                              {meta.label}
                            </span>

                            <div className="flex items-center gap-1">
                              {fact.status === "verified" ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-900">
                                  <Lock className="h-2.5 w-2.5" />
                                  Verified
                                </span>
                              ) : fact.status === "tentative" ? (
                                <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-950">
                                  Tentative
                                </span>
                              ) : fact.status === "refuted" ? (
                                <span className="rounded-full border border-gray-300 bg-gray-100 px-2 py-0.5 text-[10px] font-bold text-gray-700 line-through">
                                  Stopped
                                </span>
                              ) : (
                                <span className="rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-900">
                                  Active
                                </span>
                              )}
                            </div>
                          </div>

                          <h3 className="text-sm font-bold text-[#132624] group-hover:text-[#0F5C5C]">
                            {fact.title}
                          </h3>
                          <p className="mt-1 text-xs leading-relaxed text-[#2F4743]">
                            {fact.value_text}
                          </p>
                        </div>

                        <div className="mt-3 space-y-2">
                          <div className="rounded-xl border border-amber-200/70 bg-amber-50/60 px-2.5 py-2">
                            <p className="line-clamp-2 font-editorial text-[11px] italic leading-snug text-[#463618]">
                              <Quote className="mr-1 inline h-3 w-3 text-amber-700" />
                              &ldquo;{fact.evidence_quote}&rdquo;
                            </p>
                          </div>

                          <div className="flex items-center justify-between font-mono text-[10px] text-[#667B77]">
                            <span>{fact.fact_key}</span>
                            <span
                              className={
                                revCount > 1
                                  ? "rounded bg-[#E6F4F1] px-1.5 py-0.5 font-bold text-[#0F5C5C]"
                                  : ""
                              }
                            >
                              rev {fact.revision}
                              {revCount > 1 ? ` (${revCount} in trail)` : ""}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right 5 cols: AI Composer + Guardrail Audit Log + Source Timeline */}
          <div className="no-print space-y-6 lg:col-span-5">
            <SourceComposer
              existingFacts={bundle.facts}
              onCommitSourceAndFacts={handleCommitSourceAndFacts}
              onRecordTourStep={(step) =>
                setTourDone((prev) => ({ ...prev, [step]: true }))
              }
            />

            {/* CiteMem Guardrail Safety Log */}
            <section className="rounded-2xl border border-[#D6E1DE] bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#0F5C5C]" />
                  <h2 className="text-sm font-bold text-[#132624]">
                    CiteMem Safety &amp; Guardrail Audit Log
                  </h2>
                </div>
                <span className="rounded-full bg-[#F1F5F4] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#556B67]">
                  {bundle.guardrails.length} events
                </span>
              </div>

              {bundle.guardrails.length === 0 ? (
                <p className="rounded-xl border border-dashed border-[#D6E1DE] bg-[#F9FBFA] p-3.5 text-xs leading-relaxed text-[#5C726E]">
                  No blocked hallucinations or verified-lock conflicts yet. Try{" "}
                  <strong>Scenario 2</strong> or <strong>Scenario 3</strong> above to
                  watch CareCite intercept unsafe writes in real time.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {bundle.guardrails.slice(0, 6).map((ev) => (
                    <div
                      key={ev.id}
                      className={`rounded-xl border p-3 text-xs ${
                        ev.event_type === "quote_gate_blocked"
                          ? "border-red-200 bg-red-50/80 text-red-950"
                          : ev.event_type === "verified_lock_blocked"
                          ? "border-amber-200 bg-amber-50/80 text-amber-950"
                          : "border-teal-200 bg-teal-50/70 text-teal-950"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-mono text-[10px] font-bold uppercase">
                          {ev.event_type === "quote_gate_blocked" ? (
                            <>
                              <AlertOctagon className="h-3.5 w-3.5 text-red-600" />
                              QUOTE_GATE_BLOCKED
                            </>
                          ) : ev.event_type === "verified_lock_blocked" ? (
                            <>
                              <Lock className="h-3.5 w-3.5 text-amber-700" />
                              VERIFIED_LOCK_BLOCKED
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-3.5 w-3.5 text-teal-700" />
                              SELF_REPAIRED
                            </>
                          )}
                        </span>
                        <span className="font-mono text-[10px] opacity-75">
                          {ev.proposed_fact_key}
                        </span>
                      </div>
                      <p className="mt-1 font-semibold">{ev.proposed_claim}</p>
                      <p className="mt-0.5 text-[11px] opacity-90">{ev.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Immutable Logged Source Timeline */}
            <section className="rounded-2xl border border-[#D6E1DE] bg-white p-5 shadow-xs">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#0F5C5C]" />
                  <h2 className="text-sm font-bold text-[#132624]">
                    Immutable Source Log
                  </h2>
                </div>
                <span className="rounded-full bg-[#F1F5F4] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#556B67]">
                  {bundle.sources.length} sources
                </span>
              </div>

              <div className="space-y-3">
                {bundle.sources.map((src) => {
                  const citedCount = bundle.facts.filter(
                    (f) => f.source_id === src.id
                  ).length;
                  return (
                    <article
                      key={src.id}
                      className="rounded-xl border border-[#E2EAE8] bg-[#FAFDFC] p-3.5"
                    >
                      <div className="mb-1 flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-xs font-bold text-[#15302D]">
                          {src.author_name}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-[#E8F2F0] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#0F5C5C]">
                            {src.origin}
                          </span>
                          <span className="font-mono text-[10px] text-[#667B77]">
                            {citedCount} citation{citedCount === 1 ? "" : "s"}
                          </span>
                        </div>
                      </div>
                      {src.title && (
                        <div className="mb-1 text-[11px] font-semibold text-[#4B6460]">
                          {src.title}
                        </div>
                      )}
                      <p className="text-xs leading-relaxed text-[#384E4A]">
                        {src.body}
                      </p>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        </div>

        {/* Footer Disclaimer & Stack Credits */}
        <footer className="no-print border-t border-[#DCE5E2] pt-5 pb-8 text-center text-xs text-[#647A75]">
          <p className="font-medium text-[#3E5551]">
            CareCite — Quote-Backed Family Caregiver Handoff &amp; Safety Ledger
          </p>
          <p className="mt-1 text-[11px]">
            Built with <strong>AWS Amplify Gen 3</strong> (Managed Postgres + Row-Level
            Security + Built-in Auth), <strong>Amazon Bedrock</strong> (passwordless
            IAM integration), and{" "}
            <strong>CiteMem</strong> provenance invariants. CareCite is a caregiver
            coordination tool and does not provide medical advice; always confirm
            treatment changes with a licensed clinician.
          </p>
        </footer>
      </main>

      {/* Modals & Drawers */}
      <EvidenceDrawer
        factKey={selectedFactKey}
        facts={bundle.facts}
        sources={bundle.sources}
        onClose={() => setSelectedFactKey(null)}
        onChangeStatus={handleChangeFactStatus}
        busy={statusMutating}
      />

      <AuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={async (authedUser) => {
          setUser(authedUser);
          showToast(
            "success",
            `Welcome, ${authedUser.name || authedUser.email}! Loading your RLS-protected Postgres care circles.`
          );
          const { circles } = await listUserCircles();
          setUserCircles(circles);
          if (circles.length > 0) {
            await handleSelectCloudCircle(circles[0].id);
          } else {
            setNewCircleModalOpen(true);
          }
        }}
      />

      <NewCircleModal
        open={newCircleModalOpen}
        onClose={() => setNewCircleModalOpen(false)}
        onCreate={async (input) => {
          const { circle, error } = await createPrivateCircle(input);
          if (error || !circle) {
            showToast("error", error || "Could not create care circle.");
            return;
          }
          await refreshUserCircles(circle.id);
          showToast(
            "success",
            `Created private RLS-protected care circle for ${circle.patient_name}.`
          );
        }}
        onSeedSample={async () => {
          const { circle, error } = await seedSampleCircleForUser();
          if (error || !circle) {
            showToast("error", error || "Could not import Eleanor's sample circle.");
            return;
          }
          await refreshUserCircles(circle.id);
          showToast(
            "success",
            "Imported Eleanor Vance's care circle into your private AWS Amplify Postgres database!"
          );
        }}
      />
    </div>
  );
}
