import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { observeJob } from "../../../lib/schedulerObservations";
import {
  acceptMemoryAttempt,
  emptyMemoryDisplayState,
  pruneMemoryDisplay,
} from "../../../shared/diagnostics/memoryDisplay";
import { MEMORY_TREND_CONSTANTS } from "../../../shared/diagnostics/memoryTrend";
import { getMemorySnapshot } from "../../../services/workspace";
import { startPresentationInterval } from "../../../shared/rendering/presentationActivity";
import { projectMemoryIndicator } from "../domain/memoryIndicatorDisplay";
import { MemoryDetailsDialog } from "./MemoryDetailsDialog";
import { MemoryHistoryChart } from "./MemoryHistoryChart";

type MemoryIndicatorDisplay = ReturnType<typeof projectMemoryIndicator>;
const STATE_CLASS: Record<MemoryIndicatorDisplay["state"], string> = {
  stale: "memory-indicator--stale",
  loading: "memory-indicator--loading",
  unknown: "memory-indicator--unknown",
  neutral: "memory-indicator--neutral",
};

function MemoryDetailsPresentation({
  children,
  copyText,
  accessibleName,
  value,
  state,
  age,
}: Pick<MemoryIndicatorDisplay, "copyText" | "accessibleName" | "value" | "state" | "age"> & {
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        type="button"
        className={`memory-indicator ${STATE_CLASS[state]}`}
        data-memory-state={state}
        aria-label={accessibleName}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        ref={opener}
        onClick={() => setOpen(true)}
      >
        {value}
        {state === "stale" && <span className="memory-stale-label">stale {age}</span>}
      </button>
      {open && (
        <MemoryDetailsDialog id={id} copyText={copyText} opener={opener} onClose={close}>
          {children}
        </MemoryDetailsDialog>
      )}
    </>
  );
}

export function MemoryIndicator({ visible = true }: { visible?: boolean }) {
  const [memory, setMemory] = useState(emptyMemoryDisplayState);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let cancelled = false;
    const observer = observeJob("memory", null, "app");
    let timer: number | null = null;
    const stopClock = startPresentationInterval(() => {
      const time = Date.now();
      setNow(time);
      setMemory((previous) => pruneMemoryDisplay(previous, time));
    }, 1000);
    const refresh = async () => {
      const attempt = observer.start();
      setMemory((previous) => ({ ...previous, pending: true }));
      try {
        const snapshot = await getMemorySnapshot();
        const accepted = acceptMemoryAttempt(emptyMemoryDisplayState(), snapshot, Date.now());
        observer.finish(
          attempt,
          cancelled ? "cancelled" : accepted.failure ? "unavailable" : "success",
        );
        if (!cancelled) {
          setMemory((previous) => acceptMemoryAttempt(previous, snapshot, Date.now()));
        }
      } catch {
        observer.finish(attempt, cancelled ? "cancelled" : "failure");
        if (!cancelled) setMemory((previous) => acceptMemoryAttempt(previous, null, Date.now()));
      } finally {
        if (!cancelled) {
          setNow(Date.now());
          timer = window.setTimeout(() => void refresh(), MEMORY_TREND_CONSTANTS.pollMs);
        }
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      observer.dispose();
      if (timer !== null) window.clearTimeout(timer);
      stopClock();
    };
  }, []);

  if (!visible) return null;

  const { metricText, backend, frontend, piValue, piQualification, samples, ...button } =
    projectMemoryIndicator(memory, now);

  return (
    <MemoryDetailsPresentation {...button}>
      <span className="memory-details">
        <span className="memory-details-caption">{metricText}</span>
        <span className="memory-breakdown">
          <span className="memory-metric memory-metric--backend">
            <span className="memory-metric-label">Backend</span>
            <strong className="memory-metric-value">{backend}</strong>
          </span>
          <span className="memory-metric memory-metric--frontend">
            <span className="memory-metric-label">Frontend</span>
            <strong className="memory-metric-value">{frontend}</strong>
          </span>
          <span className="memory-metric memory-metric--cli">
            <span className="memory-metric-label">CLI processes</span>
            <strong className="memory-metric-value">{piValue}</strong>
            <span className="memory-metric-qualification">{piQualification}</span>
          </span>
        </span>
        <MemoryHistoryChart samples={samples} reloads={memory.reloads} now={now} />
      </span>
    </MemoryDetailsPresentation>
  );
}
