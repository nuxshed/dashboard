const enc = new TextEncoder();

/** Constant-time string compare. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ (y[i % (y.length || 1)] ?? 0);
  return diff === 0;
}

/**
 * Every /api/* call carries the dashboard key, as the `x-dash-key` header (fetch)
 * or the `k` query param (for <img src>, where headers can't be set).
 */
export function isAuthorized(req: Request, key: string | undefined): boolean {
  if (!key) return false;
  const given = req.headers.get("x-dash-key") ?? new URL(req.url).searchParams.get("k");
  return given !== null && safeEqual(given, key);
}
