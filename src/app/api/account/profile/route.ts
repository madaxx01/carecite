import { createServerAdmin, createServerAuth } from "@aws-amplifygen3/auth-js/server";
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { z } from "zod";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

const UpdateProfileSchema = z.object({
  name: z.string().trim().min(1, "Name cannot be empty.").max(120).optional(),
  email: z.string().trim().email("Please enter a valid email address.").max(254).optional(),
  currentPassword: z.string().max(256).optional(),
});

export async function POST(request: Request) {
  const ip = getClientIp(request);
  const limit = checkRateLimit(`account-profile:${ip}`, 20, 60 * 60 * 1000);
  if (!limit.allowed) {
    return Response.json(
      { error: "Too many account update attempts. Please try again shortly." },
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

  let body: z.infer<typeof UpdateProfileSchema>;
  try {
    body = UpdateProfileSchema.parse(await request.json());
  } catch (err) {
    const msg =
      err instanceof z.ZodError
        ? err.issues[0]?.message || "Invalid account profile input."
        : "Invalid account profile input.";
    return Response.json({ error: msg }, { status: 400 });
  }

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
      { error: "Your session has expired. Please sign in again." },
      { status: 401 }
    );
  }

  const currentEmail = user.email.trim().toLowerCase();
  const nextName = body.name?.trim();
  const nextEmail = body.email?.trim().toLowerCase();
  const nameChanged = Boolean(nextName && nextName !== (user.name ?? "").trim());
  const emailChanged = Boolean(nextEmail && nextEmail !== currentEmail);

  if (!nameChanged && !emailChanged) {
    return Response.json({
      ok: true,
      user: { id: user.id, name: user.name ?? "", email: user.email },
    });
  }

  // Require current password verification before changing email address
  if (emailChanged) {
    if (!body.currentPassword) {
      return Response.json(
        { error: "Please enter your current password to change your email address." },
        { status: 400 }
      );
    }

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
          password: body.currentPassword,
        }),
        cache: "no-store",
      });

      if (!verifyRes.ok) {
        const payload = (await verifyRes.json().catch(() => ({}))) as { code?: string };
        if (verifyRes.status === 401 || payload.code === "INVALID_EMAIL_OR_PASSWORD") {
          return Response.json(
            { error: "Incorrect current password." },
            { status: 401 }
          );
        }
        return Response.json(
          { error: "Could not verify your current password. Please try again." },
          { status: 502 }
        );
      }
    } catch {
      return Response.json(
        { error: "Could not reach the authentication service." },
        { status: 502 }
      );
    }
  }

  const admin = createServerAdmin({ baseUrl: `${backendUrl}/auth` });

  if (emailChanged && nextEmail) {
    const existingRes = await admin.listUsers({
      search: { field: "email", value: nextEmail },
    });
    const conflict = existingRes.data?.users?.find(
      (u) => u.id !== user.id && (u.email ?? "").trim().toLowerCase() === nextEmail
    );
    if (conflict) {
      return Response.json(
        { error: "Another CareCite account already uses that email address." },
        { status: 409 }
      );
    }
  }

  const updatePayload: Record<string, unknown> = {};
  if (nameChanged && nextName) updatePayload.name = nextName;
  if (emailChanged && nextEmail) updatePayload.email = nextEmail;

  const { error: updateErr } = await admin.updateUser({
    userId: user.id,
    data: updatePayload,
  });

  if (updateErr) {
    return Response.json(
      { error: updateErr.message || "Could not update your account profile." },
      { status: 500 }
    );
  }

  // Sync updated name / email onto care_circle_members rows so shared circles show it immediately
  const memberPatch: Record<string, string> = {};
  if (nameChanged && nextName) memberPatch.display_name = nextName;
  if (emailChanged && nextEmail) memberPatch.email = nextEmail;

  if (Object.keys(memberPatch).length > 0) {
    const serviceDb = createClient(backendUrl, {
      awsCredentialsProvider: fromNodeProviderChain(),
    });
    await serviceDb
      .from("care_circle_members")
      .update(memberPatch)
      .eq("user_id", user.id);
  }

  return Response.json({
    ok: true,
    user: {
      id: user.id,
      name: nameChanged && nextName ? nextName : (user.name ?? ""),
      email: emailChanged && nextEmail ? nextEmail : user.email,
    },
  });
}
