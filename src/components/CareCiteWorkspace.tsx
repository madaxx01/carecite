"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowRight, ArrowUpRight, BadgeCheck, BookOpenCheck, CalendarDays, Check,
  ChevronDown, ChevronRight, CirclePlay, FileText, Files, LayoutGrid, Lock, LogIn,
  LogOut, Pill, Plus, Quote, RotateCcw, ShieldAlert, ShieldCheck, Stethoscope, UserCog, Users, X,
} from "lucide-react";
import { getAmplifyBackend, hasAmplifyBackendConfig } from "@/lib/amplify-client";
import {
  commitFactToPostgres,
  createPrivateCircle,
  getLatestAccountWaiverConsent,
  insertSourceToPostgres,
  listUserCircles,
  loadCircleBundle,
  logGuardrailEventToPostgres,
  recordWaiverConsent,
  saveRefreshedHandoffToPostgres,
  seedSampleCircleForUser,
  updateFactStatusInPostgres,
} from "@/lib/care-repository";
import { buildBasedOnSnapshots, verifyVerbatimQuote } from "@/lib/citemem";
import { createEleanorDemoBundle, DEMO_SCENARIOS, type DemoScenarioPreset } from "@/lib/demo-data";
import { clearPendingSignupWaiver, readPendingSignupWaiver } from "@/lib/legal";
import { canVerifyRecords, canWriteToCircle, CIRCLE_ROLE_META } from "@/lib/roles";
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
  WaiverConsent,
} from "@/lib/types";
import { AcceptInviteModal } from "./AcceptInviteModal";
import { AccountSettingsModal } from "./AccountSettingsModal";
import { AuthModal, Modal } from "./AuthModal";
import { EvidenceDrawer, FactBadge } from "./EvidenceDrawer";
import { HandoffCardPanel } from "./HandoffCardPanel";
import { HipaaWaiverModal } from "./HipaaWaiverModal";
import { MembersModal } from "./MembersModal";
import { NewCircleModal } from "./NewCircleModal";
import { SourceComposer } from "./SourceComposer";

const SANDBOX_STORAGE_KEY = "carecite_eleanor_sandbox_v2";
const DEMO_VIDEO_URL = "https://youtu.be/b_sUeWj-e9Q";

interface AuthUser {
  id: string;
  email?: string;
  name?: string;
}

const categories = {
  medication: { label: "Medications", icon: Pill },
  allergy: { label: "Allergies", icon: ShieldAlert },
  doctor_order: { label: "Orders", icon: Stethoscope },
  symptom: { label: "Watch", icon: Activity },
  routine: { label: "Routines", icon: BookOpenCheck },
};

const pages = [
  { name: "Overview", icon: LayoutGrid },
  { name: "Sources", icon: Files },
  { name: "Safety log", icon: ShieldCheck },
] as const;

const sourceLabels: Record<SourceOrigin, string> = {
  doctor_note: "Doctor’s note",
  pharmacy: "Pharmacy",
  caregiver_text: "Family text",
  portal_summary: "Patient portal",
  discharge: "Discharge",
};

function shortDate(date: string) {
  return new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function CareCiteWorkspace() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [page, setPage] = useState<(typeof pages)[number]["name"]>("Overview");
  const [panel, setPanel] = useState<"circles" | "profile" | "members" | "account" | "tour" | "composer" | null>(null);
  const [scenario, setScenario] = useState<DemoScenarioPreset>();
  const [expanded, setExpanded] = useState(false);
  const [newCircleModalOpen, setNewCircleModalOpen] = useState(false);
  const [hipaaModalOpen, setHipaaModalOpen] = useState(false);
  const [explainerDismissed, setExplainerDismissed] = useState(false);
  const [accountWaiverConsent, setAccountWaiverConsent] = useState<WaiverConsent | null>(null);
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(null);

  // Mode: "sandbox" (Eleanor's instant public Judge Sandbox) OR "cloud" (Amplify Gen 3 Postgres + RLS)
  const [mode, setMode] = useState<"sandbox" | "cloud">("sandbox");
  const [sandboxLoaded, setSandboxLoaded] = useState(false);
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

  // Load persisted sandbox state and detect ?invite= link on mount (browser-only, after hydration)
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setSandboxLoaded(true);
      try {
        const params = new URLSearchParams(window.location.search);
        const invite = params.get("invite")?.trim();
        if (invite) {
          setPendingInviteCode(invite);
        }
      } catch {
        // Ignore invalid URL
      }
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

  function clearInviteQueryParam() {
    setPendingInviteCode(null);
    if (typeof window === "undefined") return;
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("invite")) {
        url.searchParams.delete("invite");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
      }
    } catch {
      // Ignore history API issues
    }
  }

  // Persist sandbox edits cleanly
  useEffect(() => {
    if (!sandboxLoaded || mode !== "sandbox") return;
    try {
      window.localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(bundle));
    } catch {
      // Ignore quota errors
    }
  }, [bundle, mode, sandboxLoaded]);

  // Load signed-in user's RLS-protected Postgres circles
  const refreshUserCircles = useCallback(
    async (selectId?: string, overrideUserId?: string | null) => {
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
          const loaded = await loadCircleBundle(targetId, overrideUserId ?? user?.id);
          if (loaded.bundle) {
            setActiveCircleId(targetId);
            setBundle(loaded.bundle);
            setMode("cloud");
            resetView();
          }
        }
      } finally {
        setLoadingCloud(false);
      }
    },
    [showToast, user?.id]
  );

  const syncAccountWaiverConsent = useCallback(async (userEmail?: string) => {
    const pending = readPendingSignupWaiver();
    if (pending && (!userEmail || pending.email === userEmail.trim().toLowerCase())) {
      const recorded = await recordWaiverConsent({
        scope: "account_signup",
        waiver_version: pending.waiver_version,
        hipaa_non_covered_acknowledged: true,
        caregiver_authority_attested: false,
        medical_disclaimer_acknowledged: true,
      });
      if (!recorded.error && recorded.consent) {
        clearPendingSignupWaiver();
        setAccountWaiverConsent(recorded.consent);
        return;
      }
    }
    const latest = await getLatestAccountWaiverConsent();
    if (!latest.error && latest.consent) {
      setAccountWaiverConsent(latest.consent);
    }
  }, []);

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
          await syncAccountWaiverConsent(data.session.user.email);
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
  }, [syncAccountWaiverConsent]);

  function switchToSandbox() {
    setMode("sandbox");
    resetView();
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
    resetView();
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
    showToast("success", "Eleanor’s demo circle has been reset.");
  }

  async function handleSelectCloudCircle(circleId: string, overrideUserId?: string | null) {
    setLoadingCloud(true);
    try {
      const { bundle: loaded, error } = await loadCircleBundle(circleId, overrideUserId ?? user?.id);
      if (error || !loaded) {
        showToast("error", error || "Could not load care circle.");
        return;
      }
      setActiveCircleId(circleId);
      setBundle(loaded);
      setMode("cloud");
      resetView();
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
    setAccountWaiverConsent(null);
    switchToSandbox();
    showToast("success", "Signed out. You’re viewing the demo circle.");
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

      const reloaded = await loadCircleBundle(activeCircleId, user?.id);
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
        "Ledger updated. Refresh the handoff card before using it."
      );
    } else if (newGuardrails.length > 0) {
      showToast(
        "warn",
        `CiteMem Guardrail intercepted ${newGuardrails.length} unsafe write${
          newGuardrails.length === 1 ? "" : "s"
        } — verified care records remain protected.`
      );
    } else {
      showToast("success", "Message saved to Sources.");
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
        const reloaded = await loadCircleBundle(activeCircleId, user?.id);
        if (reloaded.bundle) setBundle(reloaded.bundle);
        showToast(
          "success",
          `Revision ${fact.revision + 1} saved. Refresh the handoff card before using it.`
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
        `Revision ${fact.revision + 1} saved. Refresh the handoff card before using it.`
      );
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Could not update the record.");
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
        const reloaded = await loadCircleBundle(activeCircleId, user?.id);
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

      if (mode === "sandbox") setTourDone((t) => ({ ...t, refresh: true }));
      showToast("success", "Handoff card refreshed with Amazon Bedrock.");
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

  function resetView() {
    setPanel(null);
    setSelectedFactKey(null);
    setCategoryFilter("all");
    setPage("Overview");
    setExpanded(false);
  }

  function openFactInspector(factKey: string) {
    setToast(null);
    setPanel(null);
    setSelectedFactKey(factKey);
    if (mode === "sandbox") setTourDone((t) => ({ ...t, inspect: true }));
  }

  function addSource(preset?: DemoScenarioPreset) {
    setScenario(preset);
    setPanel("composer");
  }

  function viewHandoff(open: boolean) {
    setPanel(null);
    setExpanded(open);
    window.scrollTo(0, 0);
  }

  const { circle, sources, facts, guardrails } = bundle;
  const demo = mode === "sandbox";
  const activeRole = demo ? "owner" : (bundle.currentUserRole ?? "owner");
  const canWrite = demo || canWriteToCircle(activeRole);
  const canVerify = demo || canVerifyRecords(activeRole);
  const memberCount = demo ? 2 : (bundle.members?.length || 1);
  const physician = circle.primary_physician?.split(" — ")[0];
  const birth = circle.patient_dob?.replace("(Age ", "(");
  const sortedSources = [...sources].sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at));
  const verifiedCount = facts.filter((f) => f.is_current && f.status === "verified").length;
  const recordCount = facts.filter((f) => f.is_current).length;
  const quoteGateCount = guardrails.filter((g) => g.event_type === "quote_gate_blocked").length;
  const verifiedLockCount = guardrails.filter((g) => g.event_type === "verified_lock_blocked").length;
  const selfRepairedCount = guardrails.filter((g) => g.event_type === "self_repaired").length;
  const blockedTotal = quoteGateCount + verifiedLockCount;
  const busy = refreshingHandoff || loadingCloud || statusMutating;

  const tour = [
    {
      title: "Inspect a quote", done: tourDone.inspect,
      hint: "Find the original wording behind the Lisinopril record.",
      action: () => openFactInspector("med:lisinopril"),
    },
    {
      title: "Check a conflicting message", done: tourDone.quote_gate,
      hint: "Extract a family text to see how the verified lock works, or choose Quote check to simulate a missing quote.",
      action: () => addSource(DEMO_SCENARIOS[1]),
    },
    {
      title: "Change a dose", done: tourDone.stale_card,
      hint: "Extract Dr. Patel’s update and save it to see the handoff marked stale.",
      action: () => addSource(DEMO_SCENARIOS[0]),
    },
    {
      title: "Refresh the handoff", done: tourDone.refresh,
      hint: "Open the handoff card and select Refresh card to rebuild it with Amazon Bedrock.",
      action: () => viewHandoff(true),
    },
  ];
  return (
    <>
      <header className="topbar no-print">
        <div className="shell">
          <button className="wordmark" onClick={resetView} aria-label="CareCite home">
            <svg width="38" height="36" viewBox="0 0 40 38" aria-hidden="true">
              <path fill="currentColor" d="M20 36C15 32 1 23 1 13 1 2 13-2 20 6 27-2 39 2 39 13c0 10-14 19-19 23Z" />
              <path fill="#fffdf4" d="M11 13a2 2 0 0 1 2-2h5v6c0 4-3 6-7 7v-3q4-1 4-4h-4zm11 0a2 2 0 0 1 2-2h5v6c0 4-3 6-7 7v-3q4-1 4-4h-4z" />
            </svg>
            CareCite
          </button>
          <nav aria-label="Care circle">
            {pages.map(({ name, icon: Icon }) => (
              <button
                key={name} aria-current={!expanded && page === name ? "page" : undefined}
                onClick={() => { setPage(name); setExpanded(false); }}
              >
                <Icon size={17} />{name}
                {name === "Safety log" && guardrails.length > 0 && <span className="count">{guardrails.length}</span>}
              </button>
            ))}
          </nav>
          <div className="account">
            {demo && (
              <button className="tour-btn" onClick={() => setPanel("tour")}>
                <CirclePlay size={18} /> Demo tour
              </button>
            )}
            {user ? (
              <button className="btn" onClick={() => setPanel("circles")} disabled={busy}>
                <span className="truncate max-w-28">{user.name || user.email || "Account"}</span><ChevronDown size={15} />
              </button>
            ) : (
              <button className="btn" onClick={() => setAuthModalOpen(true)} disabled={!authChecked || busy}>
                <LogIn size={16} /> Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="shell">
        {demo && !expanded && !explainerDismissed && (
          <section className="explainer no-print" aria-label="About CareCite">
            <div className="explainer-copy">
              <p className="explainer-eyebrow">Quote-backed caregiver handoff ledger · Interactive sandbox</p>
              <h2 className="explainer-title">Stop 2:00 AM medication errors before they happen.</h2>
              <p className="explainer-text">
                Family caregivers coordinate across scattered texts, portal printouts, and pharmacy labels—where ordinary AI summaries hallucinate, casual texts overwrite doctor orders, and pinned ER cards go silently stale. CareCite enforces a fail-closed verbatim quote gate and Verified Lock in Postgres, and atomically flips the Shift Handoff &amp; ER Card to <strong>STALE</strong> in the same transaction whenever any underlying fact changes. Explore Eleanor Vance&apos;s fictional sandbox below, watch the 2-minute walkthrough, or sign in to create a private care circle.
              </p>
              <div className="explainer-actions">
                <a
                  href={DEMO_VIDEO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn primary"
                >
                  <CirclePlay size={16} /> Watch demo video (2m 17s) <ArrowUpRight size={15} />
                </a>
                <button className="btn" onClick={() => setPanel("tour")}>
                  4-step judge tour
                </button>
                <button
                  className="btn"
                  onClick={() => (user ? setNewCircleModalOpen(true) : setAuthModalOpen(true))}
                  disabled={!authChecked || busy}
                >
                  {user ? "Create private circle" : "Sign in / private circle"}
                </button>
              </div>
            </div>
            <div className="explainer-receipts">
              <div className="receipts-head">
                <span className="receipts-label"><ShieldCheck size={16} /> CiteMem safety receipts</span>
                <button
                  type="button"
                  className="icon-button explainer-dismiss"
                  aria-label="Hide intro banner"
                  title="Hide intro banner"
                  onClick={() => setExplainerDismissed(true)}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="receipt-stats">
                <button type="button" className="receipt-stat" onClick={() => { setPage("Safety log"); }}>
                  <strong>{quoteGateCount}</strong>
                  <span>Hallucinations blocked</span>
                </button>
                <button type="button" className="receipt-stat" onClick={() => { setPage("Safety log"); }}>
                  <strong>{verifiedLockCount}</strong>
                  <span>Verified locks held</span>
                </button>
                <button type="button" className="receipt-stat" onClick={() => { setPage("Safety log"); }}>
                  <strong>{selfRepairedCount}</strong>
                  <span>Quotes self-repaired</span>
                </button>
              </div>
              <div className="receipt-actions">
                <button
                  type="button"
                  className="text-link"
                  onClick={() => addSource(DEMO_SCENARIOS[2])}
                >
                  Simulate hallucination block <ArrowRight size={14} />
                </button>
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setPage("Safety log")}
                >
                  Inspect {guardrails.length} receipts <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </section>
        )}
        <section className="profile no-print">
          <Landscape />
          {demo ? <EleanorPortrait /> : (
            <div className="portrait">
              {circle.patient_name.split(/\s+/).slice(0, 2).map((word) => word[0]).join("")}
            </div>
          )}
          <div className="profile-text">
            <button className="circle-select" onClick={() => setPanel("circles")} disabled={busy}>
              {loadingCloud
                ? "Loading circle…"
                : demo
                  ? "Demo circle"
                  : activeRole === "owner"
                    ? "Private circle"
                    : `Shared circle · ${CIRCLE_ROLE_META[activeRole].shortLabel}`}
              <ChevronDown size={14} />
            </button>
            <h1>{circle.patient_name}</h1>
            <div className="patient-info">
              {birth && <span><CalendarDays size={16} /> {birth}</span>}
              {physician && <span><Stethoscope size={17} /> {physician}</span>}
              <button onClick={() => setPanel("profile")} className="text-link">
                View profile <ArrowUpRight size={15} />
              </button>
              <button onClick={() => setPanel("members")} className="text-link">
                <Users size={15} /> Care team ({memberCount})
              </button>
            </div>
          </div>
        </section>
        <div className={expanded ? "full-view" : "columns"}>
          {!expanded && (
            <section className="panel ledger no-print">
              <div className="panel-heading">
                <h2>
                  {page === "Overview" ? "Care ledger" : page}
                  <span className="count">{page === "Overview" ? recordCount : page === "Sources" ? sources.length : guardrails.length}</span>
                </h2>
                <button
                  className="btn primary"
                  disabled={busy || !canWrite}
                  title={!canWrite ? "Read-only viewers cannot add sources" : undefined}
                  onClick={() => addSource()}
                >
                  <Plus size={18} /> Add source
                </button>
              </div>

              {page === "Overview" && (
                <>
                  <div className="filters" role="group" aria-label="Filter care records">
                    <button className="filter" aria-pressed={categoryFilter === "all"} onClick={() => setCategoryFilter("all")}>All</button>
                    {(Object.keys(categories) as FactCategory[]).map((key) => (
                      <button key={key} className="filter" aria-pressed={categoryFilter === key} onClick={() => setCategoryFilter(key)}>
                        {categories[key].label}
                      </button>
                    ))}
                  </div>
                  {currentFacts.map((fact) => {
                    const { icon: Icon } = categories[fact.category];
                    const source = sources.find((s) => s.id === fact.source_id);
                    return (
                      <button key={fact.id} className="record" onClick={() => openFactInspector(fact.fact_key)}>
                        <span className={`round-icon ${fact.category}`}><Icon size={22} /></span>
                        <span className="record-copy">
                          <span className="record-title">{fact.title}</span>
                          <span className="description">{fact.value_text}</span>
                          <span className="byline">
                            <Quote size={14} fill="currentColor" />
                            <span>{source?.author_name || "Source quote"}</span>
                            {source && <span className="source-date">· &nbsp;{shortDate(source.observed_at)}</span>}
                            {fact.revision > 1 && <span>· &nbsp;Rev {fact.revision}</span>}
                          </span>
                        </span>
                        <FactBadge status={fact.status} />
                        <ChevronRight className="go" size={18} />
                      </button>
                    );
                  })}
                  {!currentFacts.length && (
                    <div className="empty">
                      <BookOpenCheck size={28} />
                      <h3>No records here yet</h3>
                      <p>Add a note, message or label to capture care updates.</p>
                    </div>
                  )}
                  <p className="ledger-foot"><BadgeCheck size={16} /> {verifiedCount} of {recordCount} records verified</p>
                </>
              )}
              {page === "Sources" && (
                <>
                  <p className="page-intro">Original messages and notes, with links to the records they support.</p>
                  {!sources.length && <p className="empty">Add your first source to start a timeline.</p>}
                  {sortedSources.map((source) => (
                    <article key={source.id} className="entry">
                      <p className="caption">{sourceLabels[source.origin]} · {shortDate(source.observed_at)} · {source.author_name}</p>
                      <h3>{source.title || sourceLabels[source.origin]}</h3>
                      <p className="source-body">{source.body}</p>
                      <div className="flex gap-2 flex-wrap">
                        {facts.filter((fact) => fact.source_id === source.id).map((fact) => (
                          <button className="citation" key={fact.id} onClick={() => openFactInspector(fact.fact_key)}>
                            {fact.title} · Rev {fact.revision}
                          </button>
                        ))}
                      </div>
                    </article>
                  ))}
                </>
              )}
              {page === "Safety log" && (
                <>
                  <p className="page-intro">Updates blocked or corrected by CiteMem during source review.</p>
                  {!guardrails.length && (
                    <div className="empty">
                      <ShieldCheck size={30} />
                      <h3>No safety events yet</h3>
                      {demo && <button className="text-link" onClick={() => addSource(DEMO_SCENARIOS[1])}>Try a conflicting message <ArrowRight size={16} /></button>}
                    </div>
                  )}
                  {guardrails.map((event) => (
                    <article className="entry" key={event.id}>
                      <p className="caption">{shortDate(event.created_at)} · {event.proposed_fact_key}</p>
                      <h3>{{
                        quote_gate_blocked: "Blocked · Unmatched quote",
                        verified_lock_blocked: "Blocked · Verified lock",
                        self_repaired: "Corrected · Source quote matched",
                      }[event.event_type]}</h3>
                      <p><strong>Proposed change</strong> · {event.proposed_claim}</p>
                      <p>{event.reason}</p>
                    </article>
                  ))}
                </>
              )}
            </section>
          )}

          <div className="side">
            <HandoffCardPanel
              circle={circle}
              handoff={bundle.handoff}
              facts={facts}
              refreshing={refreshingHandoff}
              canRefresh={canWrite}
              expanded={expanded}
              onExpand={viewHandoff}
              onRefresh={handleRefreshHandoff}
              onSelectFactKey={openFactInspector}
            />
            {!expanded && (
              <section className="panel guardrails-card no-print">
                <div className="panel-heading">
                  <h2><ShieldCheck size={22} /> Safety receipts</h2>
                  <button className="text-link" onClick={() => { setPage("Safety log"); window.scrollTo(0, 0); }}>
                    View log <ArrowRight size={15} />
                  </button>
                </div>
                <p className="caption guardrails-summary">
                  {blockedTotal > 0
                    ? `${blockedTotal} unsafe ${blockedTotal === 1 ? "write" : "writes"} blocked · ${selfRepairedCount} ${selfRepairedCount === 1 ? "quote" : "quotes"} self-repaired`
                    : "All proposed updates passed verbatim quote & Verified Lock checks."}
                </p>
                <div className="guardrail-pills">
                  <button type="button" className="guardrail-pill blocked" onClick={() => setPage("Safety log")}>
                    <strong>{quoteGateCount}</strong> Quote gate
                  </button>
                  <button type="button" className="guardrail-pill locked" onClick={() => setPage("Safety log")}>
                    <strong>{verifiedLockCount}</strong> Verified lock
                  </button>
                  <button type="button" className="guardrail-pill repaired" onClick={() => setPage("Safety log")}>
                    <strong>{selfRepairedCount}</strong> Self-repaired
                  </button>
                </div>
                {demo && (
                  <button
                    type="button"
                    className="btn guardrails-test-btn"
                    onClick={() => addSource(DEMO_SCENARIOS[2])}
                  >
                    <ShieldAlert size={15} /> Test Quote Gate live
                  </button>
                )}
              </section>
            )}
            {!expanded && page !== "Sources" && sources.length > 0 && (
              <section className="panel recent no-print">
                <div className="panel-heading">
                  <h2>Recent sources</h2>
                  <button className="text-link" onClick={() => { setPage("Sources"); window.scrollTo(0, 0); }}>
                    View all <ArrowRight size={15} />
                  </button>
                </div>
                {sortedSources.slice(0, 3).map((source) => (
                  <details key={source.id}>
                    <summary>
                      <FileText size={18} />
                      <span>
                        <strong>{source.author_name || sourceLabels[source.origin]}</strong>
                        <span className="caption">{sourceLabels[source.origin]} · {shortDate(source.observed_at)}</span>
                      </span>
                      <ChevronDown size={15} />
                    </summary>
                    <p className="source-body">{source.body}</p>
                  </details>
                ))}
              </section>
            )}
          </div>
        </div>
        <footer className="no-print">
          <p>CareCite helps families coordinate care. Not a HIPAA-covered medical record or medical advice — always confirm treatment changes with a licensed clinician.</p>
          <p className="footer-links">
            <span>AWS Amplify Gen 3 · Amazon Bedrock · CiteMem</span>
            <span aria-hidden="true">·</span>
            <button type="button" className="inline-link" onClick={() => setHipaaModalOpen(true)}>
              HIPAA Notice &amp; Waiver
            </button>
          </p>
        </footer>
      </main>

      {toast && !selectedFactKey && (
        <div className={`toast notice no-print ${toast.kind}`} role="status">
          {toast.text}
          <button aria-label="Dismiss" onClick={() => setToast(null)}><X size={18} /></button>
        </div>
      )}

      {panel === "profile" && (
        <Modal title={circle.patient_name} onClose={() => setPanel(null)} className="wide">
          <p className="intro">{circle.care_summary}</p>
          <dl className="details">
            <dt>Birth date or age</dt><dd>{circle.patient_dob || "Not listed"}</dd>
            <dt>Primary physician</dt><dd>{circle.primary_physician || "Not listed"}</dd>
            <dt>Emergency contact</dt><dd>{circle.emergency_contact || "Not listed"}</dd>
            <dt>Pharmacy</dt><dd>{circle.pharmacy_info || "Not listed"}</dd>
            {!demo && bundle.waiverConsent && (
              <>
                <dt>HIPAA waiver</dt>
                <dd>
                  Accepted {shortDate(bundle.waiverConsent.accepted_at)} (v{bundle.waiverConsent.waiver_version}
                  {bundle.waiverConsent.caregiver_authority_attested ? " · Permission attested" : ""})
                </dd>
              </>
            )}
          </dl>
          <button type="button" className="text-link" onClick={() => setHipaaModalOpen(true)}>
            View HIPAA Notice &amp; Liability Waiver <ArrowUpRight size={15} />
          </button>
        </Modal>
      )}

      {panel === "circles" && (
        <Modal title="Care circles" onClose={() => setPanel(null)} busy={busy}>
          <p className="intro">{user ? user.email : "Sign in to create and switch between private care circles."}</p>
          {toast?.kind === "error" && <p className="notice error" role="alert">{toast.text}</p>}
          <button className="option" disabled={busy} onClick={switchToSandbox}>
            <CirclePlay size={18} /> Eleanor Vance · Demo {demo && <Check size={17} />}
          </button>
          {userCircles.map((c) => {
            const isShared = Boolean(c.owner_id && user && c.owner_id !== user.id);
            return (
              <button className="option" key={c.id} disabled={busy} onClick={() => handleSelectCloudCircle(c.id)}>
                {isShared ? <Users size={17} /> : <Lock size={17} />}
                <span>
                  {c.patient_name}
                  {isShared && <span className="caption">Shared care circle</span>}
                </span>
                {activeCircleId === c.id && <Check size={17} />}
              </button>
            );
          })}
          <div className="button-row">
            {user ? (
              <>
                <button className="btn primary" disabled={busy} onClick={() => { setPanel(null); setNewCircleModalOpen(true); }}>
                  <Plus size={17} /> New circle
                </button>
                {!demo && (
                  <button className="btn" disabled={busy} onClick={() => setPanel("members")}>
                    <Users size={16} /> Care team
                  </button>
                )}
                <button className="btn" disabled={busy} onClick={() => setPanel("account")}>
                  <UserCog size={16} /> Account
                </button>
                <button className="btn" disabled={busy} onClick={handleSignOut}><LogOut size={16} /> Sign out</button>
              </>
            ) : (
              <button className="btn primary" onClick={() => { setPanel(null); setAuthModalOpen(true); }}>
                Sign in or create account
              </button>
            )}
          </div>
        </Modal>
      )}

      {panel === "tour" && (
        <Modal title="Demo tour" onClose={() => setPanel(null)} className="wide">
          <p className="intro">Follow an update from its original message to the next caregiver’s handoff. Return here after each step.</p>
          {tour.map((step, i) => (
            <button className="option" key={step.title} onClick={step.action} disabled={busy}>
              <span className="step">{step.done ? <Check aria-label="Complete" size={18} /> : i + 1}</span>
              <span>{step.title}<span className="caption">{step.hint}</span></span>
              <ChevronRight size={18} />
            </button>
          ))}
          <div className="button-row">
            <button className="btn" disabled={busy} onClick={resetSandbox}><RotateCcw size={15} /> Reset demo</button>
            <span className="caption">{tour.filter((step) => step.done).length} of 4 complete</span>
          </div>
        </Modal>
      )}

      {panel === "composer" && (
        <SourceComposer
          demo={demo}
          circleId={!demo ? activeCircleId : null}
          initialScenario={scenario}
          existingFacts={facts}
          defaultAuthorName={!demo ? (user?.name || user?.email || "") : undefined}
          canOverrideVerified={canVerify}
          onClose={() => setPanel(null)}
          onCommitSourceAndFacts={async (payload) => {
            await handleCommitSourceAndFacts(payload);
            setCategoryFilter("all");
            if (payload.accepted.length) setPage("Overview");
            else if (payload.blocked.length) setPage("Safety log");
            else setPage("Sources");
          }}
          onRecordTourStep={demo ? (step) => setTourDone((prev) => ({ ...prev, [step]: true })) : undefined}
          onOpenHipaaNotice={() => setHipaaModalOpen(true)}
        />
      )}

      {panel === "members" && (
        <MembersModal
          open
          demo={demo}
          circleId={circle.id}
          patientName={circle.patient_name}
          currentUserId={user?.id ?? null}
          currentUserRole={activeRole}
          initialMembers={bundle.members}
          onClose={() => setPanel(null)}
          onMembersChanged={async () => {
            if (!demo && activeCircleId) {
              const reloaded = await loadCircleBundle(activeCircleId, user?.id);
              if (reloaded.bundle) setBundle(reloaded.bundle);
            }
          }}
          onLeftCircle={async () => {
            const { circles } = await listUserCircles();
            setUserCircles(circles);
            if (circles.length) {
              await handleSelectCloudCircle(circles[0].id);
            } else {
              switchToSandbox();
            }
            showToast("success", "You left that care circle.");
          }}
          onOpenAuth={() => setAuthModalOpen(true)}
        />
      )}

      {panel === "account" && user && (
        <AccountSettingsModal
          open
          user={user}
          ownedCircleCount={userCircles.filter((c) => !c.owner_id || c.owner_id === user.id).length}
          sharedCircleCount={userCircles.filter((c) => Boolean(c.owner_id && c.owner_id !== user.id)).length}
          onClose={() => setPanel(null)}
          onProfileUpdated={async (updated) => {
            setUser(updated);
            if (!demo && activeCircleId) {
              const reloaded = await loadCircleBundle(activeCircleId, updated.id);
              if (reloaded.bundle) setBundle(reloaded.bundle);
            }
          }}
          onAccountDeleted={async () => {
            setUser(null);
            setUserCircles([]);
            setAccountWaiverConsent(null);
            switchToSandbox();
            showToast("success", "Your CareCite account has been permanently deleted.");
          }}
        />
      )}

      <EvidenceDrawer
        factKey={selectedFactKey}
        facts={facts}
        sources={sources}
        onClose={() => setSelectedFactKey(null)}
        onChangeStatus={handleChangeFactStatus}
        notice={toast}
        busy={busy}
        canWrite={canWrite}
        canVerify={canVerify}
      />

      {authModalOpen && (
        <AuthModal
          open
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={async (authedUser) => {
            setUser(authedUser);
            await syncAccountWaiverConsent(authedUser.email);
            const { circles } = await listUserCircles();
            setUserCircles(circles);
            if (pendingInviteCode) return;
            if (circles.length) await handleSelectCloudCircle(circles[0].id, authedUser.id);
            else setNewCircleModalOpen(true);
          }}
        />
      )}

      {pendingInviteCode && !authModalOpen && (
        <AcceptInviteModal
          inviteCode={pendingInviteCode}
          user={user}
          onClose={clearInviteQueryParam}
          onRequestAuth={() => setAuthModalOpen(true)}
          onJoined={async (res) => {
            clearInviteQueryParam();
            await refreshUserCircles(res.circle_id, user?.id);
            await syncAccountWaiverConsent(user?.email);
            showToast(
              "success",
              res.already_member
                ? `Opened ${res.patient_name}’s care circle.`
                : `Joined ${res.patient_name}’s care circle as ${CIRCLE_ROLE_META[res.role].label}.`
            );
          }}
        />
      )}

      {newCircleModalOpen && (
        <NewCircleModal
          open
          onClose={() => setNewCircleModalOpen(false)}
          onCreate={async (input) => {
            const { circle: created, error } = await createPrivateCircle(input);
            if (error || !created) throw new Error(error || "Could not create care circle.");
            await refreshUserCircles(created.id);
            await syncAccountWaiverConsent(user?.email);
            showToast("success", `Created a private care circle for ${created.patient_name}.`);
          }}
          onSeedSample={async () => {
            const { circle: sample, error } = await seedSampleCircleForUser();
            if (error || !sample) throw new Error(error || "Could not import Eleanor’s sample circle.");
            await refreshUserCircles(sample.id);
            showToast("success", "Imported Eleanor’s sample circle into your account.");
          }}
        />
      )}

      <HipaaWaiverModal
        open={hipaaModalOpen}
        onClose={() => setHipaaModalOpen(false)}
        recordedConsent={!demo ? (bundle.waiverConsent ?? accountWaiverConsent) : accountWaiverConsent}
      />
    </>
  );
}

function EleanorPortrait() {
  return (
    <svg className="portrait" viewBox="0 0 110 110" aria-hidden="true">
      <rect width="110" height="110" fill="#f5dcb4" />
      <circle cx="31" cy="27" r="17" fill="#898886" />
      <circle cx="31" cy="24" r="15" fill="#dad7ca" />
      <path fill="#787976" d="M29 74C11 51 20 24 46 18c25-6 45 5 46 27q0 18-12 29z" />
      <path fill="#245952" d="M9 112q6-25 34-29h27q25 4 32 29" />
      <path fill="#e7a379" d="M43 64h26l-1 22q-7 17-23 1z" />
      <path fill="#b66e52" d="M43 64h26v19q-15 3-26-15z" />
      <path fill="#fff8e8" d="m43 81 14 12 12-12 6 6-10 14-8-8-9 9-12-14z" />
      <path fill="#3a796c" d="m42 81 13 31H44l-9-12 3-5-6-5zm28 0-10 31h11l8-13-4-4 5-5z" />
      <path fill="#f2bb92" d="M32 47q4-23 31-23t23 33c-1 16-12 25-24 25q-20-1-26-20c-11 0-12-19-4-15" />
      <path fill="#d88b69" d="M36 56q-5-11-7-4 5 0 5 6m31-10 4 12-7 1 4-2" />
      <circle cx="35" cy="63" r="3" fill="#ffedbd" />
      <path fill="#dfdcd1" d="M22 49Q9 22 42 13q23-6 36 6 18 5 14 30-8-13-19-21-12 10-35 12v15h-3q-4-11-13-6" />
      <path fill="#faf8ed" d="M21 36q8-27 46-21-28 0-46 21m6 0q31-19 41-15-13 1-41 15m49-14q11 6 14 19-6-13-14-19" />
      <path fill="#aaa9a1" d="M27 46q-1-6 1-9l7-2q22 0 37-10-6 9-33 15l-1 11-4-8z" />
      <g fill="#e08974" opacity=".55">
        <ellipse cx="46" cy="60" rx="7" ry="4" />
        <ellipse cx="80" cy="59" rx="5" ry="3" />
      </g>
      <g strokeLinecap="round" fill="none">
        <path stroke="#75615a" strokeWidth="2" d="M45 45q5-4 11-1m15-1q5-3 10 0" />
        <path stroke="#714734" strokeWidth="2.2" d="M53 51v2m22-2v2" />
        <path stroke="#9e5648" strokeWidth="1.8" d="M56 67q7 6 15-2" />
        <path stroke="#ca8565" d="M52 62q-3 1-3 4m26-4 2 2M56 73l4 1" />
        <g stroke="#2c4240" strokeWidth="2.2">
          <path d="M39 49q9-3 21-1l1 4c-1 12-19 13-21 1zm29-1q9-3 18-1v4c0 11-15 13-18 2zm-7 3q3-2 7-1m-29 0-7-3" />
        </g>
      </g>
    </svg>
  );
}

function Landscape() {
  return (
    <svg className="landscape" viewBox="0 0 840 200" aria-hidden="true" preserveAspectRatio="xMaxYMid slice">
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stopColor="#d4e4de" />
          <stop offset=".58" stopColor="#fff0cc" />
        </linearGradient>
        <linearGradient id="lake" x2=".45" y2="1">
          <stop stopColor="#fff1c8" />
          <stop offset="1" stopColor="#8ebeb0" />
        </linearGradient>
        <linearGradient id="mist">
          <stop stopColor="#f4f4e8" />
          <stop offset=".4" stopColor="#f4f4e8" stopOpacity="0" />
        </linearGradient>
        <filter id="paper" x="0" y="0" width="100%" height="100%">
          <feTurbulence baseFrequency=".71" numOctaves="3" stitchTiles="stitch" />
        </filter>
        <path id="fir" d="M0 0l-3 12 2-1-6 10 3-1-5 8 4-1-6 8 4-1-6 8 5-1-7 9 6-2-8 11 6-2-5 6 14-3v10h4V60l15 3-6-7 5 2-8-10 6 2-6-9 5 1-8-10 5 2-6-9 4 2-5-8 3 1-5-10 2 2z" />
        <g id="grove">
          <use href="#fir" transform="translate(0 21) scale(.7)" />
          <use href="#fir" x="13" />
          <use href="#fir" transform="translate(28 12) scale(.83)" />
          <use href="#fir" transform="translate(40 33) scale(.53)" />
          <use href="#fir" transform="translate(48 26) scale(.63)" />
        </g>
        <path id="reed" d="M0 0q-4-16-20-22Q-5-21 0 0q-1-21-10-42Q0-33 2-5q2-26 11-30Q6-21 4-5q9-17 19-16Q10-13 6 0" />
      </defs>
      <rect width="840" height="200" fill="url(#sky)" />
      <circle cx="429" cy="74" r="44" fill="#ffdb95" opacity=".46" />
      <circle cx="429" cy="74" r="36" fill="#ffda86" />
      <path fill="#fff9e9" opacity=".8" d="M189 51h158q-7-6-32-5-21-15-38-6-30-14-39 2-25-7-49 9m271 3h185q-22-9-40-7-14-19-39-9-16-4-30 6-36 0-76 10m-114 9h73q-25-3-38-6-19-1-35 6" />
      <path fill="#c1d6c7" d="M90 114 247 60l28 3 53-19 58 29 30 5 20 11 42-15 46-3 82-38 52 13 77-40 119 25v138H90" />
      <path fill="#a1c1b0" d="m105 93 75-38 51 10 43 2 65 25 45-5 69 17 72-29 24 2 46-15 43 9 78-24 42 8 86-25v135H96" />
      <path fill="#79a99a" d="M105 83q67-3 126 8l47-12 108 28 48 5 55 20H96m358-18 85-23 24 2 62-10 48-27 54-5 113-27v123H398" />
      <path fill="#508d81" d="M112 95q84-27 168 2l75 8 77 25H112m359-3 76-24 33 1 92-28 86 13 101-51v107H460" />
      <g fill="#508d81">
        {[192, 216, 248, 264, 286, 300, 318, 332, 350, 363, 378].map((x, i) =>
          <use key={x} href="#grove" transform={`translate(${x} ${59+i*5}) scale(${.65-i*.043})`} />
        )}
      </g>
      <path fill="#346f66" d="M180 112q105-33 236 29H170m251-5 99-22 115-9 205-59v94H421" />
      <rect y="128" width="840" height="72" fill="url(#lake)" />
      <path fill="#669888" d="m162 128 246 1-19 3-49 1 32 5-102 3zm337 2 246 13-67 20-157-8-50-8 87-4-125-7" opacity=".65" />
      <path stroke="#ffedc1" strokeWidth="2" strokeLinecap="round" d="M411 132h43m-56 4h43m-24 4h44m-60 5h30m-58 6h43m23-2h14m-43 6h46m-70 6h45m-12 5h48m-89 8h30m-85-31h26m125 11h38m-16 7h34m-267-26h40" />
      <path fill="#2f6759" d="m461 133 92-16 100-9 40-22 148-35v100l-75 7-64-10-88 2-76-12z" />
      <g fill="#306958">
        <use href="#grove" transform="translate(508 107) scale(.36)" />
        <use href="#grove" transform="translate(542 87) scale(.63)" />
        <use href="#grove" transform="translate(610 69) scale(.88)" />
        <use href="#grove" transform="translate(667 51) scale(1.1)" />
        <use href="#grove" transform="translate(727 28) scale(1.42)" />
      </g>
      <path fill="#aabb7f" d="M510 135q55-23 114-10t216-11v35l-91 6-110-13z" />
      <g transform="translate(566 92)">
        <path fill="#fef0c7" d="M0 40V17L17 1l17 18v21z" />
        <path fill="#dca668" d="M33 18h40v22H33z" />
        <path fill="#b36239" d="M16 0h42l20 20H33z" />
        <path fill="#704a33" d="M-6 20 16-2l21 21-4 3L16 4 0 20zm40 0h44v3H34M44-5h7V8h-7z" />
        <path fill="#3e5646" d="M6 40V25h9v15m5-14h7v8h-7zm-7-13h6v6h-6zm27 14h8v8h-8zm15 0h9v8h-9z" />
        <path stroke="#facb7b" d="M23 26v8m21-7v8m15-8v8" />
      </g>
      <path fill="#65885b" d="M530 138q102-13 143 2 67-11 167-37v97H538l85-28 54-16-51-11z" />
      <path fill="#395f42" d="M627 200q47-62 158-65l55-18v83" />
      <path fill="#f1cc87" d="M658 200q127-38 13-56l-68-12q89 9 127 22t-9 46" />
      <g fill="#204f43">
        <use href="#fir" transform="translate(671 63) scale(1.26)" />
        <use href="#fir" transform="translate(712 44) scale(1.67)" />
        <use href="#fir" transform="translate(794 -13) scale(2.8)" />
        <use href="#fir" transform="translate(835 30) scale(2)" />
      </g>
      <path fill="#759875" d="M0 200v-62l165-12q107 18 154 42l78 16 59 16z" />
      <path fill="#b8bb6a" d="M134 200v-56l85 5q83 33 145 31l117 20z" />
      <path fill="#39694e" d="M0 200v-44q165-54 315 44zm472 0q74-27 141-21l55 21z" />
      <g fill="#1f5344">
        <use href="#grove" transform="translate(195 68) scale(1.6)" />
        <use href="#grove" transform="translate(262 121) scale(.8)" />
        <use href="#reed" x="332" y="205" /><use href="#reed" x="569" y="208" />
        <use href="#reed" x="598" y="204" /><use href="#reed" x="749" y="204" />
        <use href="#reed" transform="translate(785 205) scale(1.6)" />
        <use href="#reed" transform="translate(823 210) scale(2.3)" />
      </g>
      <g stroke="#355c4d" strokeWidth="1.8" fill="none" strokeLinecap="round">
        <path d="M474 30q8 1 10 6 2-6 10-8m9-9q5 0 8 4 1-4 7-6m-3 18q6 0 8 4 2-4 7-5" />
      </g>
      <rect width="100%" height="100%" filter="url(#paper)" opacity=".14" style={{ mixBlendMode: "multiply" }} />
      <rect width="100%" height="100%" fill="url(#mist)" />
    </svg>
  );
}
