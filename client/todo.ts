import { api } from "./api";
import { log } from "./debug";
import { $, changed, clear, closestWith, el, onTap, text } from "./dom";
import type { Task, Todo } from "./types";

/**
 * Today + overdue tasks. Completing is optimistic: the row checks, fades and
 * leaves; if the Worker call fails it comes back. Ids completed here stay hidden
 * until the server stops returning them (its cache can lag a few seconds).
 */
const hidden: Record<string, number> = {};
let current: Todo | null = null;
let onChange: () => void = () => {};

export function initTodo(refresh: () => void): void {
  onChange = refresh;
  onTap($("todo-list"), (target) => {
    const row = closestWith(target, "data-id", $("todo-list"));
    if (row) complete(row);
  });
  onTap($("todo-add"), (target) => {
    const chip = closestWith(target, "data-preset", $("todo-add"));
    if (!chip || chip.className.indexOf("busy") >= 0) return;
    chip.className = "chip busy";
    api("/api/tasks", { method: "POST", body: { preset: Number(chip.getAttribute("data-preset")) } }).then(
      () => {
        chip.className = "chip";
        onChange();
      },
      (err: Error) => {
        chip.className = "chip";
        log("quick add: " + err.message);
      },
    );
  });
}

export function renderTodo(todo: Todo | null, state: string): void {
  if (todo) current = todo;
  const list = $("todo-list");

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
  text($("todo-count"), tasks.length + " left" + (done ? ", " + done + " done" : ""));

  if (changed(list, tasks.map((t) => t.id + t.content + t.priority + t.time + t.overdue).join("|"))) {
    clear(list);
    if (!tasks.length) list.appendChild(el("div", "empty", done ? "All done for today" : "Nothing due today"));
    for (const t of tasks) list.appendChild(row(t));
  }

  const add = $("todo-add");
  if (changed(add, current.quickAdd.map((q) => q.label).join("|"))) {
    clear(add);
    current.quickAdd.forEach((q, i) => {
      const chip = el("span", "chip", "+ " + q.label);
      chip.setAttribute("data-preset", String(i));
      add.appendChild(chip);
    });
  }
}

function row(t: Task): HTMLElement {
  const prio = t.priority >= 2 ? " p" + (5 - t.priority) : "";
  const r = el("div", "task" + prio);
  r.setAttribute("data-id", t.id);
  r.appendChild(el("span", "task-box"));
  const main = el("div", "task-main");
  main.appendChild(el("div", "task-title", t.content));
  const meta = el("div", "task-meta");
  if (t.overdue) meta.appendChild(el("span", "late", "Overdue"));
  const bits = [t.time, t.project, t.recurring ? "repeats" : null].filter(Boolean).join("  ");
  if (bits) meta.appendChild(document.createTextNode((t.overdue ? "  " : "") + bits));
  if (meta.firstChild) main.appendChild(meta);
  r.appendChild(main);
  return r;
}

function complete(r: HTMLElement): void {
  const id = r.getAttribute("data-id")!;
  if (hidden[id]) return;
  hidden[id] = Date.now();
  r.className += " done";
  const leave = setTimeout(() => current && renderTodo(null, "ok"), 700);

  api("/api/tasks/" + encodeURIComponent(id) + "/close", { method: "POST" }).then(
    () => onChange(),
    (err: Error) => {
      log("close task: " + err.message);
      clearTimeout(leave);
      delete hidden[id];
      $("todo-list").removeAttribute("data-k");
      renderTodo(null, "ok");
    },
  );
}
