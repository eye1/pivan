import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type DetailBoxGroupProps = {
  /** Accessible name announced only while the group is horizontally scrollable. */
  label: string;
  className: string;
  children: ReactNode;
};

/**
 * Description list of Task Details boxes whose rows size independently (CSS flex-wrap).
 * Below the group's feasible two-row width only this wrapper scrolls horizontally; it
 * becomes a keyboard-focusable named region only while it actually overflows.
 */
export function DetailBoxGroup({ label, className, children }: DetailBoxGroupProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const group = scrollerRef.current?.firstElementChild;
    if (!group) return;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) return;
    for (const field of Array.from(group.children)) {
      if (!(field instanceof HTMLElement)) continue;
      const title = field.querySelector("dt");
      const value = field.querySelector("dd");
      if (!title || !value) continue;
      const measure = (element: HTMLElement) => {
        const style = getComputedStyle(element);
        context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        return context.measureText(element.textContent ?? "").width;
      };
      // Keep wrapping based on title minima, but direct surplus toward longer values.
      // Cap the preference so an unbroken identifier cannot monopolize a row.
      const preference = Math.max(1, Math.min(320, measure(value)) - Math.max(96, measure(title)));
      field.style.setProperty("--detail-value-grow", String(preference));
    }
  }, [children]);

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const update = () => setOverflowing(scroller.scrollWidth > scroller.clientWidth + 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={scrollerRef}
      className="kanban-detail-box-scroller"
      {...(overflowing ? { role: "group", tabIndex: 0, "aria-label": label } : {})}
    >
      <dl className={`kanban-detail-grid kanban-detail-box-group ${className}`}>{children}</dl>
    </div>
  );
}
