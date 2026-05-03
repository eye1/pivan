import { invoke } from "@tauri-apps/api/core";
import type { TerminalSessionInfo } from "../types";

export function createTerminalSession(cwd: string) {
  return invoke<TerminalSessionInfo>("create_terminal_session", { cwd });
}

export function terminalWrite(sessionId: number, data: string) {
  return invoke<void>("terminal_write", { sessionId, data });
}

export function resizeTerminalSession(sessionId: number, cols: number, rows: number) {
  return invoke<void>("resize_terminal_session", { sessionId, cols, rows });
}

export function closeTerminalSession(sessionId: number) {
  return invoke<void>("close_terminal_session", { sessionId });
}
