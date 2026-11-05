import type { DocumentIO } from "../application/documents";
import {
  readSourceFile,
  writeSourceFile,
  openSourceWithSystemApp,
} from "../../../services/sourceBrowser";
import {
  readWorkspaceFile,
  readWorkspaceAssetDataUrl,
  writeWorkspaceFile,
  openWorkspacePathInDefaultApp,
  openOutsidePreviewInDefaultApp,
} from "../../../services/workspace";
import { noteFileSaved, forgetFileSaved } from "../saveEcho";

export const documentIO: DocumentIO = {
  readText: (path, checkout) =>
    checkout ? readSourceFile(checkout, path) : readWorkspaceFile(path),
  readImage: (path, checkout) =>
    checkout ? readSourceFile(checkout, path, true) : readWorkspaceAssetDataUrl(path),
  writeText: (path, content, checkout) =>
    checkout ? writeSourceFile(checkout, path, content) : writeWorkspaceFile(path, content),
  openExternal: (path, checkout) =>
    checkout ? openSourceWithSystemApp(checkout, path) : openWorkspacePathInDefaultApp(path),
  openOutside: (workspace, path) => openOutsidePreviewInDefaultApp(workspace, path, false),
  noteSaved: noteFileSaved,
  forgetSaved: forgetFileSaved,
};
