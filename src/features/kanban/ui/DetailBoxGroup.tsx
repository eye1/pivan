import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type DetailBoxGroupProps = {
  label: string;
  className: string;
  children: ReactNode;
};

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
