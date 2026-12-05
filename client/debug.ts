/**
 * On-device debug overlay. There is no Web Inspector for the iPad, so every error
 * lands here (toggle with a 3-finger tap) and is shipped to /api/log.
 */
type Sink = (line: string) => void;

const MAX_LINES = 80;
const lines: string[] = [];
let sink: Sink | null = null;
let sentThisMinute = 0;

export function log(msg: string): void {
  const line = new Date().toTimeString().slice(0, 8) + " " + msg;
  lines.push(line);
  if (lines.length > MAX_LINES) lines.shift();
  const el = document.getElementById("debug");
  if (el && !el.hidden) el.textContent = lines.join("\n");
}

/** Errors are also forwarded to the server (rate-limited). */
export function report(msg: string): void {
  log("ERR " + msg);
  if (sink && sentThisMinute < 10) {
    sentThisMinute++;
    sink(msg);
  }
}

export function installDebug(send: Sink): void {
  sink = send;
  setInterval(() => (sentThisMinute = 0), 60000);

  window.onerror = (message, source, line, col) => {
    // Drop the query string: on inline scripts `source` is the page URL, which carries ?k=.
    report(String(message) + " @" + (source || "?").split("?")[0] + ":" + line + ":" + col);
  };
  window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
    const r = e.reason;
    report("unhandled: " + (r && r.message ? r.message : String(r)));
  });

  const el = document.getElementById("debug")!;
  document.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 3) return;
      el.hidden = !el.hidden;
      if (!el.hidden) el.textContent = lines.join("\n");
    },
    { passive: true },
  );
}
