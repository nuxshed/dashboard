import { api } from "./api";
import { log } from "./debug";
import { $, changed, clear, closestWith, el, onTap, text } from "./dom";
import type { Task, Todo } from "./types";

/**
 * Today/overdue and Inbox tasks. Completing is optimistic: the row checks, fades
 * and leaves; if the Worker call fails it comes back. Ids completed here stay
 * hidden until the server stops returning them (its cache can lag a few seconds).
 */
const hidden: Record<string, number> = {};
let current: Todo | null = null;
/** Parent id -> visible children, rebuilt on each render; used to hide a subtree on complete. */
let children: Record<string, Task[]> = {};
let lastState = "off";
let onChange: () => void = () => {};

export function initTodo(refresh: () => void): void {
  onChange = refresh;
  onTap($("todo-list"), (target) => {
    const row = closestWith(target, "data-id", $("todo-list"));
    if (row) complete(row);
  });

  const form = $("todo-add") as HTMLFormElement;
  const input = $("todo-input") as HTMLInputElement;
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value || input.disabled) return;
    input.disabled = true;
    api("/api/tasks", { method: "POST", body: { text: value } }).then(
      () => {
        input.value = "";
        input.disabled = false;
        input.blur(); // drop the keyboard
        onChange();
      },
      (err: Error) => {
        input.disabled = false;
        log("add task: " + err.message);
        form.className = "todo-add error";
        setTimeout(() => (form.className = "todo-add"), 1500);
      },
    );
  });
}

export function renderTodo(todo: Todo | null, state: string): void {
  if (todo) current = todo;
  lastState = state;
  const list = $("todo-list");
  $("todo-add").style.display = current ? "" : "none";

  if (!current) {
    if (changed(list, "empty-" + state)) {
      clear(list);
      list.appendChild(el("div", "empty", state === "off" ? "Todoist not connected" : "Todoist unavailable"));
    }
    text($("todo-count"), "");
    return;
  }

  const now = Date.now();
  const serverIds: Record<string, boolean> = {};
  for (const t of current.tasks) serverIds[t.id] = true;
  for (const id in hidden) if (!serverIds[id] || now - hidden[id]! > 120000) delete hidden[id];

  const tasks = current.tasks.filter((t) => !hidden[t.id]);
  const done = current.doneToday + Object.keys(hidden).length;
  text($("todo-count"), tasks.length + " open" + (done ? ", " + done + " done today" : ""));

  const key = tasks.map((t) => t.id + t.content + t.priority + t.time + t.date + t.group).join("|");
  if (!changed(list, key)) return;
  clear(list);
  if (!tasks.length) {
    list.appendChild(el("div", "empty", done ? "All done" : "Nothing to do"));
    return;
  }
  // Subtasks render under their parent (in Todoist order), indented. A subtask whose
  // parent isn't in the list (e.g. due today, parent isn't) stands on its own.
  const byId: Record<string, Task> = {};
  for (const t of tasks) byId[t.id] = t;
  children = {};
  const roots: Task[] = [];
  for (const t of tasks) {
    if (t.parentId && byId[t.parentId]) (children[t.parentId] = children[t.parentId] || []).push(t);
    else roots.push(t);
  }
  for (const id in children) children[id]!.sort((a, b) => a.order - b.order);

  let group = "";
  const add = (t: Task, depth: number) => {
    list.appendChild(row(t, depth));
    const kids = children[t.id];
    if (kids) for (const k of kids) add(k, Math.min(depth + 1, 3));
  };
  for (const t of roots) {
    if (t.group !== group) {
      group = t.group;
      list.appendChild(el("div", "task-group", group === "today" ? "Today" : "Inbox"));
    }
    add(t, 0);
  }
}

function row(t: Task, depth: number): HTMLElement {
  const prio = t.priority >= 2 ? " p" + (5 - t.priority) : "";
  const r = el("div", "task" + prio + (depth ? " sub d" + depth : ""));
  r.setAttribute("data-id", t.id);
  r.appendChild(el("span", "task-box"));
  const main = el("div", "task-main");
  main.appendChild(el("div", "task-title", t.content));
  const meta = el("div", "task-meta");
  if (t.overdue) meta.appendChild(el("span", "late", "Overdue"));
  const project = t.project === "Inbox" ? "" : t.project;
  const bits = [t.date, t.time, project, t.recurring ? "repeats" : null].filter(Boolean);
  if (bits.length) meta.appendChild(document.createTextNode((t.overdue ? "  " : "") + bits.join("  ")));
  if (meta.firstChild) main.appendChild(meta);
  r.appendChild(main);
  return r;
}

function complete(r: HTMLElement): void {
  const id = r.getAttribute("data-id")!;
  if (hidden[id]) return;
  // Closing a parent closes its subtasks in Todoist, so take the whole subtree out.
  const subtree = [id];
  for (let i = 0; i < subtree.length; i++) {
    const kids = children[subtree[i]!];
    if (kids) for (const k of kids) subtree.push(k.id);
  }
  const at = Date.now();
  for (const sid of subtree) {
    hidden[sid] = at;
    const node = $("todo-list").querySelector('[data-id="' + sid + '"]') as HTMLElement | null;
    if (node) node.className += " done";
  }
  const leave = setTimeout(() => current && renderTodo(null, lastState), 700);

  api("/api/tasks/" + encodeURIComponent(id) + "/close", { method: "POST" }).then(
    () => onChange(),
    (err: Error) => {
      log("close task: " + err.message);
      clearTimeout(leave);
      for (const sid of subtree) delete hidden[sid];
      $("todo-list").removeAttribute("data-k");
      renderTodo(null, lastState);
    },
  );
}
