export const $ = (id: string) => document.getElementById(id)!;

/** Set text only when it changed: no layout work for identical values. */
export function text(node: HTMLElement, value: string): void {
  if (node.textContent !== value) node.textContent = value;
}

export function el(tag: string, cls?: string, content?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (content !== undefined) e.textContent = content;
  return e;
}

export function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Re-render a container only when its content key changes. */
export function changed(node: HTMLElement, key: string): boolean {
  if (node.getAttribute("data-k") === key) return false;
  node.setAttribute("data-k", key);
  return true;
}

export const pad = (n: number) => (n < 10 ? "0" : "") + n;

export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Tap handler that fires on touchend (no 300 ms click delay) and still works with a mouse. */
export function onTap(node: HTMLElement, fn: (target: HTMLElement) => void): void {
  let moved = false;
  let touched = false;
  node.addEventListener("touchstart", () => ((moved = false), (touched = true)), { passive: true });
  node.addEventListener("touchmove", () => (moved = true), { passive: true });
  node.addEventListener("touchend", (e) => {
    if (!moved) fn(e.target as HTMLElement);
  });
  node.addEventListener("click", (e) => {
    if (!touched) fn(e.target as HTMLElement);
    touched = false;
  });
}

/** Closest ancestor (inclusive) carrying the attribute. Safari 12 has Element.closest, this keeps it typed. */
export function closestWith(node: HTMLElement | null, attr: string, stop: HTMLElement): HTMLElement | null {
  while (node && node !== stop) {
    if (node.hasAttribute(attr)) return node;
    node = node.parentElement;
  }
  return null;
}
