import { cached, invalidate } from "./cache";
import { config } from "./config";
import { HttpError } from "./http";
import { localDate, localMidnightUtc } from "./time";

const BASE = "https://api.todoist.com/api/v1";
const TASKS_KEY = "todoist-tasks";

export interface Task {
  id: string;
  content: string;
  /** Todoist API priority: 4 = urgent (shown as P1) ... 1 = none. */
  priority: number;
  /** Local "HH:MM" when the task has a time, else null. */
  time: string | null;
  overdue: boolean;
  project: string;
  recurring: boolean;
}

export interface Todo {
  tasks: Task[];
  doneToday: number;
  quickAdd: { label: string }[];
}

interface ApiTask {
  id: string;
  content: string;
  priority: number;
  project_id: string;
  child_order: number;
  due: { date: string; datetime?: string | null; is_recurring?: boolean } | null;
}
interface ApiProject {
  id: string;
  name: string;
  inbox_project?: boolean;
}
interface Page<T> {
  results?: T[];
  items?: T[];
  next_cursor?: string | null;
}

async function todoist<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...init.headers },
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new HttpError(502, `todoist ${path.split("?")[0]} responded ${res.status}`);
  return (res.status === 204 ? null : await res.json()) as T;
}

/** Follow next_cursor until done (capped, to bound subrequests). */
async function all<T>(token: string, path: string, maxPages = 5): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null | undefined = null;
  for (let i = 0; i < maxPages; i++) {
    const sep = path.includes("?") ? "&" : "?";
    const page: Page<T> = await todoist(token, path + (cursor ? `${sep}cursor=${encodeURIComponent(cursor)}` : ""));
    out.push(...(page.results ?? page.items ?? []));
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

export function getTodo(token: string): Promise<Todo> {
  return cached(TASKS_KEY, config.ttl.tasks, async () => {
    const today = localDate();
    const since = localMidnightUtc(today);
    const until = new Date(since.getTime() + 86400000);
    const [tasks, projects, done] = await Promise.all([
      all<ApiTask>(token, `/tasks/filter?query=${encodeURIComponent("today | overdue")}&limit=200`),
      getProjects(token),
      all<unknown>(
        token,
        `/tasks/completed/by_completion_date?since=${since.toISOString()}&until=${until.toISOString()}&limit=200`,
        2,
      ).catch(() => [] as unknown[]),
    ]);
    return {
      tasks: toTasks(tasks, projects, today),
      doneToday: done.length,
      quickAdd: config.quickAdd.map((q) => ({ label: q.label })),
    };
  });
}

function getProjects(token: string): Promise<Record<string, string>> {
  return cached("todoist-projects", config.ttl.projects, async () => {
    const map: Record<string, string> = {};
    for (const p of await all<ApiProject>(token, "/projects?limit=200")) map[p.id] = p.inbox_project ? "Inbox" : p.name;
    return map;
  });
}

/** Sorted by priority (urgent first), then timed tasks by time, then Todoist's own order. */
export function toTasks(raw: ApiTask[], projects: Record<string, string>, today: string): Task[] {
  return raw
    .map((t) => {
      const dt = t.due?.datetime ?? null;
      return {
        sort: [-t.priority, dt ? dt : "~", t.child_order] as const,
        task: {
          id: t.id,
          content: t.content,
          priority: t.priority,
          time: dt && dt.length >= 16 ? dt.slice(11, 16) : null,
          overdue: !!t.due && t.due.date.slice(0, 10) < today,
          project: projects[t.project_id] ?? "",
          recurring: !!t.due?.is_recurring,
        },
      };
    })
    .sort((a, b) => {
      for (let i = 0; i < 3; i++) {
        const x = a.sort[i]!;
        const y = b.sort[i]!;
        if (x < y) return -1;
        if (x > y) return 1;
      }
      return 0;
    })
    .map((s) => s.task);
}

export async function closeTask(token: string, id: string): Promise<void> {
  if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(400, "bad task id");
  await todoist(token, `/tasks/${id}/close`, { method: "POST" });
  await invalidate(TASKS_KEY);
}

export async function quickAdd(token: string, index: number): Promise<void> {
  const preset = config.quickAdd[index];
  if (!preset) throw new HttpError(400, "unknown preset");
  await todoist(token, "/tasks", {
    method: "POST",
    body: JSON.stringify({ content: preset.content, due_string: preset.due }),
  });
  await invalidate(TASKS_KEY);
}
