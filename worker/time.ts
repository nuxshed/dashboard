import { config } from "./config";

/** "YYYY-MM-DD" for `date` in the dashboard's timezone. */
export function localDate(date = new Date()): string {
  // en-CA formats as ISO-style YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(date);
}

/** UTC instant of local midnight starting `ymd` (IST has no DST, but don't assume a fixed offset). */
export function localMidnightUtc(ymd: string): Date {
  const guess = new Date(ymd + "T00:00:00Z");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: config.timezone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(guess);
  const h = Number(parts.find((p) => p.type === "hour")!.value);
  const m = Number(parts.find((p) => p.type === "minute")!.value);
  let offsetMin = h * 60 + m;
  if (offsetMin > 12 * 60) offsetMin -= 24 * 60;
  return new Date(guess.getTime() - offsetMin * 60000);
}
