/** Non-secret app config. Secrets live in Worker secrets, never here. */
export const config = {
  location: { name: "Hyderabad, India", lat: 17.385, lon: 78.4867 },
  timezone: "Asia/Kolkata",
  /** Upstream cache lifetimes, seconds. */
  ttl: { weather: 600, tasks: 15, projects: 3600 },
  /** One-tap tasks on the To-Do card. `due` is Todoist natural language. */
  quickAdd: [
    { label: "Groceries", content: "Buy groceries", due: "today" },
    { label: "Laundry", content: "Laundry", due: "today" },
    { label: "Call home", content: "Call home", due: "today" },
  ],
  /** Max bytes accepted by /api/log per request. */
  logLimit: 4096,
} as const;
