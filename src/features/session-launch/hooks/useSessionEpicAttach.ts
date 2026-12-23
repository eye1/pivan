import { useEffect, type Dispatch, type SetStateAction } from "react";
import { formatError } from "../../../lib/format";
import { listenPiSessionEpicAttached } from "../../../services/piRpcSessionEpic";
import { attachPiSessionEpic, type PiSessionTabInfo } from "../domain/shellModel";

export function useSessionEpicAttach(
  setPiTabs: Dispatch<SetStateAction<PiSessionTabInfo[]>>,
): void {
  useEffect(() => {
    const unlisten = listenPiSessionEpicAttached(({ sessionId, epicId }) =>
      setPiTabs((tabs) => attachPiSessionEpic(tabs, sessionId, epicId)),
    );
    void unlisten.catch((error: unknown) =>
      console.warn(formatError(error, "listen for session epic")),
    );
    return () => {
      void unlisten.then(
        (remove) => remove(),
        () => {},
      );
    };
  }, [setPiTabs]);
}
