import { useEffect, useRef } from "react";
import { formatError } from "../../../lib/format";
import { piRpcComposerInput } from "../../../services/piRpcComposerInput";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { hasOpenFormDraft } from "../domain/openQuestionnaire";
import type { QuestionnaireDraftsByInstance } from "../domain/questionnaire";

const CLEARED_SETTLE_MS = 1000;

export function useReportUnsentInput(
  sessionId: string,
  {
    inputText,
    composer,
    activityLog,
    questionnaireDrafts,
  }: {
    inputText: string;
    composer: { attachments: unknown[]; dropPreparing: boolean; queue: { entry?: unknown } };
    activityLog: PiRpcActivityEntry[];
    questionnaireDrafts?: QuestionnaireDraftsByInstance;
  },
) {
  const unsent =
    Boolean(
      inputText || composer.attachments.length || composer.dropPreparing || composer.queue.entry,
    ) || hasOpenFormDraft(activityLog, Object.keys(questionnaireDrafts ?? {}));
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
}
