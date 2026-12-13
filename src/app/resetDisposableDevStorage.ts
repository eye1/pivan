if (import.meta.env.DEV) {
  const startToken = import.meta.env.VITE_PIVAN_DISPOSABLE_DEV_START;
  if (startToken) {
    try {
      const marker = "pivan.disposable-dev-start";
      const storage = globalThis.localStorage;
      if (storage.getItem(marker) !== startToken) {
        storage.clear();
        storage.setItem(marker, startToken);
      }
    } catch (error) {
      console.warn("Could not reset disposable dev WebView storage", error);
    }
  }
}
