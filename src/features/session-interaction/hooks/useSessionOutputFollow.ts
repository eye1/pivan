import { useCallback, useLayoutEffect, useRef } from "react";

type Anchor = { line: number; inset: number };

export function useSessionOutputFollow(renderedContent: string, firstLine: number) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLPreElement>(null);
  const following = useRef(true);
  const anchor = useRef<Anchor | null>(null);
  const lastTop = useRef(0);
  const pending = useRef<number | null>(null);
  const initialized = useRef(false);

  const rememberAnchor = useCallback(() => {
    const viewport = viewportRef.current;
    const lines = contentRef.current?.children;
    if (!viewport || !lines?.length) return;
    let low = 0;
    let high = lines.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if ((lines[mid] as HTMLElement).offsetTop <= viewport.scrollTop) low = mid;
      else high = mid - 1;
    }
    const line = lines[low] as HTMLElement;
    anchor.current = {
      line: Number(line.dataset.outputLine),
      inset: viewport.scrollTop - line.offsetTop,
    };
  }, []);

  const handleScroll = useCallback(() => {
    const viewport = viewportRef.current;
    if (!viewport?.clientHeight || viewport.scrollTop === lastTop.current) return;
    const maxTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    if (!following.current && lastTop.current > maxTop && viewport.scrollTop >= maxTop - 4) {
      lastTop.current = viewport.scrollTop;
      return;
    }
    following.current = maxTop - viewport.scrollTop <= 4;
    lastTop.current = viewport.scrollTop;
    rememberAnchor();
  }, [rememberAnchor]);

  const schedule = useCallback(() => {
    if (pending.current !== null) return;
    pending.current = window.requestAnimationFrame(() => {
      pending.current = null;
      const viewport = viewportRef.current;
      const content = contentRef.current;
      if (!viewport || !content || !viewport.clientHeight) return;
      if (viewport.closest("details:not([open])")) return;
      if (initialized.current && viewport.scrollTop < lastTop.current - 1) handleScroll();
      if (following.current) {
        viewport.scrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
      } else if (anchor.current) {
        const line = content.querySelector<HTMLElement>(
          `[data-output-line="${anchor.current.line}"]`,
        );
        viewport.scrollTop = line
          ? Math.min(
              Math.max(0, viewport.scrollHeight - viewport.clientHeight),
              Math.max(0, line.offsetTop + anchor.current.inset),
            )
          : 0;
      }
      initialized.current = true;
      lastTop.current = viewport.scrollTop;
      rememberAnchor();
    });
  }, [handleScroll, rememberAnchor]);

  useLayoutEffect(() => {
    schedule();
  }, [renderedContent, firstLine, schedule]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const details = viewport?.closest("details");
    let wasOpen = details?.open ?? true;
    const onToggle = () => {
      const open = details?.open ?? true;
      if (open && !wasOpen) {
        following.current = true;
        initialized.current = false;
        anchor.current = null;
        schedule();
      }
      wasOpen = open;
    };
    details?.addEventListener("toggle", onToggle);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (viewport) observer?.observe(viewport);
    if (contentRef.current) observer?.observe(contentRef.current);
    return () => {
      details?.removeEventListener("toggle", onToggle);
      observer?.disconnect();
      if (pending.current !== null) window.cancelAnimationFrame(pending.current);
      pending.current = null;
    };
  }, [schedule]);

  return { viewportRef, contentRef, handleScroll };
}
