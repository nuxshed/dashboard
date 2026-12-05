/**
 * Horizontal full-screen pages. The track follows the finger (transform only),
 * then snaps with a CSS transition. Touch events only: no Pointer Events on Safari 12.
 */
export interface Pager {
  go(index: number): void;
  current(): number;
}

export function createPager(track: HTMLElement, dotsEl: HTMLElement, onChange: (i: number) => void): Pager {
  const pages = track.children.length;
  const width = () => window.innerWidth;
  let index = 0;
  let startX = 0;
  let startY = 0;
  let dx = 0;
  let tracking = false;
  let horizontal: boolean | null = null;

  const dots: HTMLElement[] = [];
  for (let i = 0; i < pages; i++) {
    const d = document.createElement("span");
    d.className = "dot";
    dotsEl.appendChild(d);
    dots.push(d);
  }

  function setX(px: number, animate: boolean): void {
    track.className = animate ? "snap" : "";
    const t = "translate3d(" + px + "px,0,0)";
    track.style.webkitTransform = t;
    track.style.transform = t;
  }

  function go(i: number): void {
    const next = Math.max(0, Math.min(pages - 1, i));
    setX(-next * width(), true);
    if (next !== index) {
      dots[index]!.className = "dot";
      index = next;
      onChange(index);
    }
    dots[index]!.className = "dot on";
  }

  track.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1) return;
      tracking = true;
      horizontal = null;
      dx = 0;
      startX = e.touches[0]!.clientX;
      startY = e.touches[0]!.clientY;
    },
    { passive: true },
  );

  track.addEventListener(
    "touchmove",
    (e) => {
      if (!tracking) return;
      const t = e.touches[0]!;
      dx = t.clientX - startX;
      if (horizontal === null) {
        const ady = Math.abs(t.clientY - startY);
        if (Math.abs(dx) < 8 && ady < 8) return;
        horizontal = Math.abs(dx) > ady;
      }
      if (!horizontal) return;
      // Rubber-band at the ends.
      const atEdge = (index === 0 && dx > 0) || (index === pages - 1 && dx < 0);
      setX(-index * width() + (atEdge ? dx / 3 : dx), false);
    },
    { passive: true },
  );

  const end = () => {
    if (!tracking) return;
    tracking = false;
    if (!horizontal) return;
    const threshold = width() * 0.18;
    go(dx < -threshold ? index + 1 : dx > threshold ? index - 1 : index);
  };
  track.addEventListener("touchend", end, { passive: true });
  track.addEventListener("touchcancel", end, { passive: true });

  go(0);
  return { go, current: () => index };
}
