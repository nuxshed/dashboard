import { $, changed, clear, el } from "./dom";

export interface Service {
  name: string;
  state: "ok" | "bad" | "off";
  detail: string;
}

const ICONS = {
  ok: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.4l3 3 6-6.2" fill="none" stroke="#151515" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bad: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="#151515" stroke-width="2.4" stroke-linecap="round"/></svg>',
  off: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
};

export function renderServices(list: Service[]): void {
  const box = $("services");
  if (!changed(box, list.map((s) => s.name + s.state + s.detail).join("|"))) return;
  clear(box);
  for (const s of list) {
    const row = el("div", "svc " + s.state);
    row.appendChild(el("span", "", s.name));
    row.appendChild(el("em", "", s.detail));
    const icon = el("i");
    icon.innerHTML = ICONS[s.state];
    row.appendChild(icon.firstChild!);
    box.appendChild(row);
  }
}
