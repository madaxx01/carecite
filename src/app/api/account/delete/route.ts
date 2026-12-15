import { createServerAdmin, createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const DeleteAccountSchema = z.object({
  password: z.string().min(1, "Current password is required.").max(256),
  confirmation: z.literal("DELETE"),
});

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`account-delete:${ip}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) {
    return Response.json(
      { error: "Too many account deletion attempts. Please wait before trying again." },
      { status: 429 }
    );
  }

  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!backendUrl || !publishableKey) {
    return Response.json(
      { error: "Amplify Gen 3 backend is not configured in this environment." },
      { status: 503 }
    );
  }

  let body: z.infer<typeof DeleteAccountSchema>;
  try {
    body = DeleteAccountSchema.parse(await request.json());
  } catch {
    return Response.json(
      { error: "Please enter your current password and type DELETE to confirm." },
      { status: 400 }
    );
  }

  // 1. Verify the caller's active session cookie on the server
  const serverAuth = createServerAuth({
    baseUrl: `${backendUrl}/auth`,
    publishableKey,
    cookies: request,
    secureCookies: request.url.startsWith("https://"),
  });

  const { data: userData, error: sessionErr } = await serverAuth.getUser();
  const user = userData?.user;
  if (sessionErr || !user?.id || !user.email) {
    return Response.json(
      { error: "Your session has expired. Please sign in again before deleting your account." },
      { status: 401 }
    );
  }

  // 2. Re-verify the user's current password before executing a permanent delete
  try {
    const verifyRes = await fetch(`${backendUrl}/auth/sign-in/email`, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        "content-type": "application/json",
        origin: new URL(backendUrl).origin,
      },
      body: JSON.stringify({
        email: user.email,
        password: body.password,
      }),
      cache: "no-store",
    });

    if (!verifyRes.ok) {
      const payload = (await verifyRes.json().catch(() => ({}))) as { code?: string };
      if (verifyRes.status === 401 || payload.code === "INVALID_EMAIL_OR_PASSWORD") {
        return Response.json(
          { error: "Incorrect password. Please enter your current password to confirm deletion." },
          { status: 401 }
        );
      }
      return Response.json(
        { error: "Could not verify your password right now. Please try again." },
        { status: 502 }
      );
    }
  } catch {
    return Response.json(
      { error: "Could not reach the authentication service to verify your password." },
      { status: 502 }
    );
  }

  // 3. Clean up user-owned records and safely preserve contributions in shared circles
  //    owned by other caregivers so deleting a contributor's account never breaks
  //    another family's active care ledger (and avoids 409 USER_HAS_DEPENDENT_ROWS).
  const userId = user.id;
  const serviceDb = createClient(backendUrl, {
    awsCredentialsProvider: fromNodeProviderChain(),
  });

  const [ownedCirclesRes, memberRowsRes] = await Promise.all([
    serviceDb.from("care_circles").select("id").eq("owner_id", userId),
    serviceDb.from("care_circle_members").select("circle_id, role").eq("user_id", userId),
  ]);

  if (ownedCirclesRes.error) {
    return Response.json(
      { error: `Failed to inspect owned care circles: ${ownedCirclesRes.error.message}` },
      { status: 500 }
    );
  }

  const ownedCircleIds = new Set(
    ((ownedCirclesRes.data ?? []) as { id: string }[]).map((c) => c.id)
  );
  const sharedCircleIds = (
    (memberRowsRes.data ?? []) as { circle_id: string; role: string }[]
  )
    .filter((m) => !ownedCircleIds.has(m.circle_id))
    .map((m) => m.circle_id);

  // Reassign records authored by this user inside someone else's shared circle
  // to that circle's owner so the shared care ledger remains intact.
  if (sharedCircleIds.length > 0) {
    const sharedCirclesRes = await serviceDb
      .from("care_circles")
      .select("id, owner_id")
      .in("id", sharedCircleIds);

    const sharedCircles = (sharedCirclesRes.data ?? []) as {
      id: string;
      owner_id: string;
    }[];

    for (const circle of sharedCircles) {
      if (!circle.owner_id || circle.owner_id === userId) continue;
      const tables = [
        "care_sources",
        "care_facts",
        "handoff_cards",
        "guardrail_events",
      ] as const;

      for (const table of tables) {
        const { error: reassignErr } = await serviceDb
          .from(table)
          .update({ owner_id: circle.owner_id })
          .eq("circle_id", circle.id)
          .eq("owner_id", userId);
        if (reassignErr) {
          return Response.json(
            {
              error: `Failed to preserve shared circle history (${table}): ${reassignErr.message}`,
            },
            { status: 500 }
          );
        }
      }
    }
  }

  // Clear nullable attribution references and remove user memberships/invites/consents
  const cleanupSteps = [
    () =>
      serviceDb
        .from("care_circle_members")
        .update({ invited_by: null })
        .eq("invited_by", userId),
    () =>
      serviceDb
        .from("care_circle_invites")
        .update({ claimed_by: null })
        .eq("claimed_by", userId),
    () => serviceDb.from("care_circle_invites").delete().eq("created_by", userId),
    () => serviceDb.from("care_circle_members").delete().eq("user_id", userId),
    () => serviceDb.from("waiver_consents").delete().eq("owner_id", userId),
    () => serviceDb.from("care_circles").delete().eq("owner_id", userId),
    // Safety net for any remaining direct rows owned by this user
    () => serviceDb.from("guardrail_events").delete().eq("owner_id", userId),
    () => serviceDb.from("handoff_cards").delete().eq("owner_id", userId),
    () => serviceDb.from("care_facts").delete().eq("owner_id", userId),
    () => serviceDb.from("care_sources").delete().eq("owner_id", userId),
  ];

  for (const step of cleanupSteps) {
    const res = await step();
    if (res.error) {
      return Response.json(
        { error: `Failed to clean up account data: ${res.error.message}` },
        { status: 500 }
      );
    }
  }

  // 4. Revoke all active sessions and permanently delete the auth user
  const admin = createServerAdmin({ baseUrl: `${backendUrl}/auth` });
  await admin.revokeUserSessions({ userId }).catch(() => {});

  const { error: deleteUserErr } = await admin.deleteUser({ userId });
  if (deleteUserErr) {
    return Response.json(
      {
        error:
          deleteUserErr.message ||
          `Could not complete account deletion (${deleteUserErr.code || "DELETE_FAILED"}).`,
      },
      { status: 500 }
    );
  }

  return Response.json({
    ok: true,
    deleted_owned_circles: ownedCircleIds.size,
    left_shared_circles: sharedCircleIds.length,
  });
}
