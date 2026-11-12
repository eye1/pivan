import type { DefaultPiModel as LaunchModel } from "../../../shared/piModel";

export type SavedSessionSettings = {
  model: LaunchModel | null;
  thinkingLevel: string | null;
};
export type ResumeRuntimeState = { model: LaunchModel | null; thinkingLevel: string | null };
export interface ResumePreferenceCapabilities {
  state(): Promise<ResumeRuntimeState>;
  setModel(model: LaunchModel): Promise<boolean>;
  levels(): Promise<readonly string[]>;
  setThinking(level: string): Promise<boolean>;
}

/** Pi owns restoration and auth. Only replace settings it could not restore. */
export async function restoreResumePreferences(
  saved: SavedSessionSettings | undefined,
  defaults: SavedSessionSettings,
  ports: ResumePreferenceCapabilities,
  isCurrent: () => boolean = () => true,
): Promise<void> {
  let state = await ports.state();
  if (!isCurrent()) return;
  const restoredModel =
    saved?.model &&
    state.model?.provider === saved.model.provider &&
    state.model.id === saved.model.id;
  if (!restoredModel && saved?.model?.provider === "claude-code") {
    if (!(await ports.setModel(saved.model))) {
      throw new Error(
        "Saved Claude Code model is unavailable. Enable the integration and verify CLI login, or explicitly choose another model. No fallback provider was selected by Pivan.",
      );
    }
    if (!isCurrent()) return;
    state = await ports.state();
    if (!isCurrent()) return;
    if (state.model?.provider !== saved.model.provider || state.model.id !== saved.model.id) {
      throw new Error(
        "Pi did not restore the saved Claude Code model; choose a model explicitly before continuing.",
      );
    }
  } else if (!restoredModel && defaults.model) {
    await ports.setModel(defaults.model);
    if (!isCurrent()) return;
    state = await ports.state();
    if (!isCurrent()) return;
  }
  if (!state.model)
    throw new Error("Resume has no usable model; configure a provider before continuing.");
  const levels = await ports.levels();
  if (!isCurrent()) return;
  const savedThinking = saved?.thinkingLevel;
  const desired =
    savedThinking && levels.includes(savedThinking)
      ? savedThinking
      : defaults.thinkingLevel && levels.includes(defaults.thinkingLevel)
        ? defaults.thinkingLevel
        : null;
  // Never write an unsupported level. Pi's already-clamped fallback remains when
  // App defaults are unset/unusable; off is a real saved value, not absence.
  if (desired && desired !== state.thinkingLevel) {
    const applied = await ports.setThinking(desired);
    if (!isCurrent()) return;
    const fallback = defaults.thinkingLevel;
    if (!applied && fallback && fallback !== desired && levels.includes(fallback)) {
      await ports.setThinking(fallback);
      if (!isCurrent()) return;
    }
  }
  await ports.state(); // confirmed effective values, not requested preferences
}
