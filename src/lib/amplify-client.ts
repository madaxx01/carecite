"use client";

import { createClient } from "@aws-amplifygen3/backend-client-js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedClient: ReturnType<typeof createClient<any>> | undefined;

export function hasAmplifyBackendConfig(): boolean {
  return Boolean(
    process.env.AMPLIFY_BACKEND_URL && process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY
  );
}

/**
 * Browser-only Amplify Gen 3 client singleton.
 * Uses `sessionStore: 'cookie'` so server routes can also read the user's session when deployed.
 */
export function getAmplifyBackend() {
  if (!cachedClient) {
    const url = process.env.AMPLIFY_BACKEND_URL;
    const key = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
    if (!url || !key) {
      throw new Error(
        "Amplify Gen 3 backend environment variables are not configured in this build."
      );
    }
    cachedClient = createClient(url, key, {
      auth: {
        sessionStore: "cookie",
      },
    });
  }
  return cachedClient;
}
