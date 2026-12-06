/** Non-secret app config. Secrets live in Worker secrets, never here. */
export const config = {
  location: { name: "Hyderabad, India", lat: 17.385, lon: 78.4867 },
  timezone: "Asia/Kolkata",
  /** Seconds the merged /api/snapshot payload is reused. */
  snapshotTtl: 60,
  /** Max bytes accepted by /api/log per request. */
  logLimit: 4096,
} as const;
