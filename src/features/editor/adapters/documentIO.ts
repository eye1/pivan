import { withFrontendResetBlocked } from "../../../lib/frontendResetSafety";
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
} from "../../../services/workspace";
import { noteFileSaved, forgetFileSaved } from "../saveEcho";

export const documentIO: DocumentIO = {
  readText: (path, checkout) =>
    checkout ? readSourceFile(checkout, path) : readWorkspaceFile(path),
  readImage: (path, checkout) =>
    checkout ? readSourceFile(checkout, path, true) : readWorkspaceAssetDataUrl(path),
  writeText: (path, content, checkout) =>
    withFrontendResetBlocked(() =>
      checkout ? writeSourceFile(checkout, path, content) : writeWorkspaceFile(path, content),
    ),
  openExternal: (path, checkout) =>
    checkout ? openSourceWithSystemApp(checkout, path) : openWorkspacePathInDefaultApp(path),
  noteSaved: noteFileSaved,
  forgetSaved: forgetFileSaved,
};
