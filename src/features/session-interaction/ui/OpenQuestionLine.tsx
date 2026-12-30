import { useLayoutEffect, useState } from "react";

const HIGHLIGHT_MS = 1500;
const highlights = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function visibleDisclosure(target: HTMLElement): HTMLElement {
  let visible: HTMLElement = target;
  for (let parent = target.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement && !parent.open) visible = parent;
  }
  return visible;
}

function expandDisclosures(target: HTMLElement, viewport: HTMLElement) {
  for (
    let element: HTMLElement | null = target;
    element && element !== viewport;
    element = element.parentElement
  ) {
    if (element instanceof HTMLDetailsElement) element.open = true;
  }
}

/** Outlines the jump target briefly; a second click starts it again. */
function highlight(target: HTMLElement) {
  clearTimeout(highlights.get(target));
  delete target.dataset.jumpedTo;
  void target.offsetWidth;
  target.dataset.jumpedTo = "";
  highlights.set(
    target,
    setTimeout(() => delete target.dataset.jumpedTo, HIGHLIGHT_MS),
  );
}

export function OpenQuestionLine({
  title,
  viewport,
  target,
  onJump,
  onDismiss,
}: {
  title: string;
  viewport: HTMLElement;
  target: HTMLElement;
  onJump: (target: HTMLElement) => void;
  onDismiss: () => void;
}) {
  const [above, setAbove] = useState(false);

  useLayoutEffect(() => {
    function measure() {
      const rect = visibleDisclosure(target).getBoundingClientRect();
      setAbove(rect.height > 0 && rect.bottom <= viewport.getBoundingClientRect().top);
    }
    measure();
    viewport.addEventListener("scroll", measure, { passive: true });
    const resize = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    const intersect =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(measure, { root: viewport });
    resize?.observe(viewport);
    if (viewport.firstElementChild) resize?.observe(viewport.firstElementChild);
    resize?.observe(target);
    intersect?.observe(target);
    return () => {
      viewport.removeEventListener("scroll", measure);
      resize?.disconnect();
      intersect?.disconnect();
    };
  }, [viewport, target]);

  if (!above) return null;

  function jump() {
    expandDisclosures(target, viewport);
    onJump(target);
    highlight(target);
    target
      .querySelector<HTMLElement>(":scope > summary, :scope > button")
      ?.focus({ preventScroll: true });
  }

  const label = `Open question: ${title}`;
  return (
    <div className="pi-open-question-line">
      <button type="button" className="pi-open-question-jump" title={label} onClick={jump}>
        <span>{label}</span>
      </button>
      <button
        type="button"
        className="pi-open-question-dismiss"
        aria-label="Dismiss open question"
        title="Dismiss open question"
        onClick={onDismiss}
      >
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
