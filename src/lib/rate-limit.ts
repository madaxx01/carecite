interface Bucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKETS = 2000;
const buckets = new Map<string, Bucket>();

function pruneBuckets(now: number) {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, bucket] of buckets) {
    if (now > bucket.resetAt) {
      buckets.delete(k);
    }
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (!oldestKey) break;
    buckets.delete(oldestKey);
  }
}

/**
 * Bounded per-key sliding-window rate limiter (prunes expired entries and caps map size).
 */
export function checkRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60 * 60 * 1000
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  const existing = buckets.get(key);

  if (!existing || now > existing.resetAt) {
    pruneBuckets(now);
    const resetAt = now + windowMs;
    buckets.set(key, { count: 1, resetAt });
    return { allowed: true, remaining: Math.max(0, maxRequests - 1), resetAt };
  }

  if (existing.count >= maxRequests) {
    return { allowed: false, remaining: 0, resetAt: existing.resetAt };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.count),
    resetAt: existing.resetAt,
  };
}

/**
 * Enforces both a generous per-IP ceiling (so judges exploring the sandbox do not get
 * locked out mid-demo) and a global per-instance cap to bound Amazon Bedrock spend.
 */
export function checkRateLimitWithGlobalCap(params: {
  ipKey: string;
  globalKey: string;
  perIpMax?: number;
  globalMax?: number;
  windowMs?: number;
}): {
  allowed: boolean;
  reason: "ip" | "global" | null;
  remaining: number;
  resetAt: number;
} {
  const {
    ipKey,
    globalKey,
    perIpMax = 60,
    globalMax = 300,
    windowMs = 60 * 60 * 1000,
  } = params;

  const now = Date.now();
  const existingGlobal = buckets.get(globalKey);
  if (existingGlobal && now <= existingGlobal.resetAt && existingGlobal.count >= globalMax) {
    return {
      allowed: false,
      reason: "global",
      remaining: 0,
      resetAt: existingGlobal.resetAt,
    };
  }

  const ipCheck = checkRateLimit(ipKey, perIpMax, windowMs);
  if (!ipCheck.allowed) {
    return {
      allowed: false,
      reason: "ip",
      remaining: 0,
      resetAt: ipCheck.resetAt,
    };
  }

  const globalCheck = checkRateLimit(globalKey, globalMax, windowMs);
  if (!globalCheck.allowed) {
    return {
      allowed: false,
      reason: "global",
      remaining: 0,
      resetAt: globalCheck.resetAt,
    };
  }

  return {
    allowed: true,
    reason: null,
    remaining: Math.min(ipCheck.remaining, globalCheck.remaining),
    resetAt: Math.min(ipCheck.resetAt, globalCheck.resetAt),
  };
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    return forwarded.split(",")[0]?.trim() || "unknown";
  }
  return request.headers.get("x-real-ip") || "local";
}

export function clearRateLimitBuckets(): void {
  buckets.clear();
}
