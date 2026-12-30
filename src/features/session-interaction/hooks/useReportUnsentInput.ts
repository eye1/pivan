import { useCallback, useEffect, useMemo, useRef } from "react";
import { formatError } from "../../../lib/format";
import { piRpcComposerInput } from "../../../services/piRpcComposerInput";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { useAppSelector } from "../../../store/hooks";
import { hasOpenFormDraft } from "../domain/openQuestionnaire";
import type { QuestionnaireDraftsByInstance } from "../domain/questionnaire";
import { selectPiRpcActivityLogForSession } from "../state/piRpcSelectors";

const CLEARED_SETTLE_MS = 1000;
const NO_LOG: PiRpcActivityEntry[] = [];

/**
 * Whether the operator has started a form that can still be sent. It reads the saved
 * transcript: a background tab shows none.
 */
export function useOpenFormDraft(sessionId: string, drafts?: QuestionnaireDraftsByInstance) {
  const started = Object.keys(drafts ?? {}).length > 0;
  const log = useAppSelector((state) =>
    started ? selectPiRpcActivityLogForSession(state, sessionId) : NO_LOG,
  );
  return useMemo(() => hasOpenFormDraft(log, Object.keys(drafts ?? {})), [log, drafts]);
}

export function useReportUnsentInput(
  sessionId: string,
  {
    inputText,
    composer,
    openForm,
  }: {
    inputText: string;
    composer: { attachments: unknown[]; dropPreparing: boolean; queue: { entry?: unknown } };
    openForm: boolean;
  },
) {
  const unsent = Boolean(
    inputText ||
    composer.attachments.length ||
    composer.dropPreparing ||
    composer.queue.entry ||
    openForm,
  );
  const reported = useRef(false);

  useEffect(() => {
    if (unsent === reported.current) return;
    const report = () => {
      reported.current = unsent;
      void Promise.resolve(piRpcComposerInput(sessionId, unsent)).catch((error: unknown) =>
        console.warn(formatError(error, "report unsent input")),
      );
    };
    if (unsent) return report();
    const timer = setTimeout(report, CLEARED_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [sessionId, unsent]);

  /** The operator chose a watcher's waiting message over what they have not sent. */
  return useCallback(() => {
    void Promise.resolve(piRpcComposerInput(sessionId, unsent, true)).catch((error: unknown) =>
      console.warn(formatError(error, "take the waiting message")),
    );
  }, [sessionId, unsent]);
}
