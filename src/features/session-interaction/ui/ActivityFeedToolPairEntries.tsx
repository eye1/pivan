import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { ToolRouteIndicator } from "../../../components/ToolRouteIndicator";
import {
  formatToolInput,
  formatToolResultMeta,
  getToolDisplayInfo,
  truncateJson,
} from "../../../shared/pi";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiReadFileReference, PiReadFileRow } from "./PiReadFileReference";
import { PiToolOutput } from "./PiToolOutput";
import { ToolLogText } from "./ToolLogText";

type ToolPairProps = {
  tu: Extract<PiRpcActivityEntry, { type: "tool-use" }>;
  tr: Extract<PiRpcActivityEntry, { type: "tool-result" }>;
  onInspectTool?: (toolId: string) => void;
};

function toolInspectionHandler(toolId: string, onInspectTool?: (toolId: string) => void) {
  return onInspectTool ? () => onInspectTool(toolId) : undefined;
}

export function ReadFileToolPairEntry({
  tu,
  tr,
  toolFilePath,
  onInspectTool,
}: ToolPairProps & { toolFilePath: string }) {
  const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
  const resultMeta = tr.resultMeta ?? formatToolResultMeta(tr.content);
  return (
    <PiReadFileRow
      className={`pi-tool-entry ${toolDisplay.className}`}
      label={toolDisplay.label}
      icon={toolDisplay.icon}
      filePath={toolFilePath}
      meta={resultMeta}
      onInspect={toolInspectionHandler(tu.id, onInspectTool)}
    />
  );
}

export function GenericToolPairEntry({
  tu,
  tr,
  toolFilePath,
  isReadTool,
  expandCompletedResult,
  onInspectTool,
}: ToolPairProps & {
  toolFilePath: string;
  isReadTool: boolean;
  expandCompletedResult: boolean;
}) {
  const origin = tr.origin ?? tu.origin;
  const isEditTool = tu.name === "edit";
  const isWriteTool = tu.name === "write";
  const isBashTool = tu.name === "bash";
  const toolInput = tu.input as Record<string, unknown>;
  const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
  const toolDetail =
    toolDisplay.detail || formatToolInput(tu.name, tu.input) || truncateJson(tu.input, 80);
  const resultMeta = tr.resultMeta ?? formatToolResultMeta(tr.content);
  const isEmptyPreviousWrite = isWriteTool && tr.diffPayload?.before === "";
  return (
    <LazyActivityDetails
      className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
      summaryClassName="pi-entry-summary pi-tool-summary pi-tool-summary-has-route"
      defaultOpen={expandCompletedResult}
      lazy={!expandCompletedResult}
      summary={
        <>
          <span className="pi-tool-icon">{toolDisplay.icon}</span>
          <strong>{toolDisplay.label}</strong>
          {toolDetail && (
            <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
              {toolDetail}
            </span>
          )}
          <span className="pi-tool-meta">{tr.isError ? "error" : resultMeta}</span>
          <ToolRouteIndicator
            status={tr.isError ? "error" : "done"}
            onInspect={toolInspectionHandler(tu.id, onInspectTool)}
          />
        </>
      }
    >
      <div className="pi-entry-body pi-tool-body">
        {isEmptyPreviousWrite && tr.diffPayload ? (
          <PiCodePreview content={tr.diffPayload.after} filePath={toolFilePath} />
        ) : (isEditTool || isWriteTool) && tu.input && tr.diffPayload ? (
          <PiStaticDiffViewer
            input={tu.input}
            filePath={toolFilePath}
            diffPayload={tr.diffPayload}
          />
        ) : isWriteTool && tu.input ? (
          <PiCodePreview content={(toolInput.content as string) || ""} filePath={toolFilePath} />
        ) : isReadTool && toolFilePath ? (
          <PiReadFileReference filePath={toolFilePath} meta={resultMeta} />
        ) : isEditTool && tu.input ? (
          <PiStaticDiffViewer input={tu.input} filePath={toolFilePath} />
        ) : isBashTool ? (
          <div className="pi-bash-result">
            {toolDetail && (
              <pre className="pi-bash-command">
                $ <ToolLogText text={toolDetail} mode="input" origin={origin} />
              </pre>
            )}
            <div className="pi-tool-result-label">Result · {resultMeta}</div>
            <PiToolOutput
              key={tu.id}
              content={tr.content}
              origin={origin}
              toolName={tu.name}
              sessionPreview
            />
          </div>
        ) : (
          <PiToolOutput
            key={tu.id}
            content={tr.content}
            origin={origin}
            toolName={tu.name}
            sessionPreview
          />
        )}
      </div>
    </LazyActivityDetails>
  );
}
