/** Non-secret app config. Secrets live in Worker secrets, never here. */
export const config = {
  location: { name: "Hyderabad, India", lat: 17.385, lon: 78.4867 },
  timezone: "Asia/Kolkata",
  /** Upstream cache lifetimes, seconds. */
  ttl: { weather: 600, tasks: 15, projects: 3600, calendar: 300 },
  /** Agenda look-ahead and cap. */
  calendarDays: 14,
  calendarMax: 60,
  /** Todoist filter for the To-Do card: due today, overdue, and everything in the Inbox. */
  todoFilter: "today | overdue | #Inbox",
  /** Max bytes accepted by /api/log per request. */
  logLimit: 4096,
} as const;
