import type { NativeEditMenuState } from "../services/nativeEditMenu";

export const EDIT_MENU_UNAVAILABLE: NativeEditMenuState = { selectAll: false };

export function createNativeEditMenuPublisher(
  setState: (state: NativeEditMenuState) => Promise<void>,
  onError: (error: unknown) => void,
) {
  let latest = EDIT_MENU_UNAVAILABLE;
  let published = "";
  let publishing = false;

  async function flush() {
    if (publishing) return;
    publishing = true;
    try {
      while (published !== JSON.stringify(latest)) {
        const state = latest;
        const signature = JSON.stringify(state);
        await setState(state);
        published = signature;
      }
    } catch (error) {
      onError(error);
    } finally {
      publishing = false;
    }
  }

  return (state: NativeEditMenuState) => {
    latest = state;
    void flush();
  };
}
