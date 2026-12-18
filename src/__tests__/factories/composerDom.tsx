import { useRef, useState } from "react";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { usePiHarnessInputController } from "../../features/session-interaction/hooks/usePiHarnessInputController";
import { PiHarnessInputBar } from "../../features/session-interaction/ui/PiHarnessInputBar";
import { derivePromptHistoryEntriesFromActivityLog } from "../../features/session-interaction/domain/piPromptHistory";
import { useAppDispatch, useAppSelector } from "../../store/hooks";
import * as rpc from "../../services/piRpc";

vi.mock("../../services/piRpc", () => ({
  piRpcCreateTempImageAttachment: vi.fn(),
  piRpcDeleteTempImageAttachment: vi.fn(),
  piRpcSendInput: vi.fn(),
  piRpcSendAbort: vi.fn(),
  piRpcSendRaw: vi.fn(),
}));

export const sendInput = vi.mocked(rpc.piRpcSendInput);
export const sendRaw = vi.mocked(rpc.piRpcSendRaw);
export const sendAbort = vi.mocked(rpc.piRpcSendAbort);
export const deleteImage = vi.mocked(rpc.piRpcDeleteTempImageAttachment);

beforeEach(() => {
  vi.resetAllMocks();
  sendInput.mockResolvedValue(undefined);
  sendRaw.mockResolvedValue(undefined);
  sendAbort.mockResolvedValue(undefined);
  deleteImage.mockResolvedValue(true);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:clip");
      static revokeObjectURL = vi.fn();
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

export const composer = () => screen.getByRole<HTMLTextAreaElement>("textbox");

export function pasteImage(target: HTMLTextAreaElement, id: string, clipboardText = "") {
  const file = new File([id], `${id}.png`, { type: "image/png" });
  vi.mocked(rpc.piRpcCreateTempImageAttachment).mockResolvedValueOnce({
    id,
    name: file.name,
    byteSize: file.size,
    mimeType: file.type,
    tempPath: `/tmp/${id}.png`,
  });
  return fireEvent.paste(target, {
    clipboardData: {
      items: [{ kind: "file", type: file.type, getAsFile: () => file }],
      files: [file],
      getData: () => clipboardText,
    },
  });
}

export function Composer({
  sessionId = "s1",
  initialDraft = "",
  dropEnabled = false,
  history,
  autocomplete = () => false,
}: {
  sessionId?: string;
  initialDraft?: string;
  dropEnabled?: boolean;
  history?: readonly string[];
  autocomplete?: Parameters<
    typeof usePiHarnessInputController
  >[0]["autocomplete"]["handleAutocompleteKeyDown"];
}) {
  const dispatch = useAppDispatch();
  const session = useAppSelector((state) => state.piRpc.sessions[sessionId]);
  const [inputText, setInputText] = useState(initialDraft);
  const [isCompacting, setIsCompacting] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const acRef = useRef<HTMLDivElement>(null);
  const isRunning = session?.isRunning ?? false;
  const controller = usePiHarnessInputController({
    sessionId,
    dropEnabled,
    session,
    inputText,
    setInputText,
    inputRef,
    dispatch,
    isRunning,
    isCompacting,
    setIsCompacting,
    setCompactionLabel: () => {},
    onRequestSettings: () => {},
    promptHistoryEntries:
      history ?? derivePromptHistoryEntriesFromActivityLog(session?.activityLog ?? []),
    autocomplete: { handleAutocompleteKeyDown: autocomplete },
  });
  return (
    <PiHarnessInputBar
      {...{ inputRef, acRef, inputText, isRunning, isCompacting }}
      {...controller.inputBarState}
      isConnected
      showAutocomplete={false}
      autocompleteItems={[]}
      autocompleteIdx={0}
      onInputChange={setInputText}
      onKeyDown={controller.handleKeyDown}
      onPaste={controller.handlePaste}
      onSend={() => controller.handleSend()}
      onSteer={() => controller.handleSend(undefined, "steer")}
      onRemoveImageAttachment={controller.handleRemoveImageAttachment}
    />
  );
}
