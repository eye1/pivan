import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";
import { store } from "./store/store";
import App from "./App";
import "./lib/promptTemplateCompatibility";
import { applyToolBoundaryGuard } from "./store/thunks/toolBoundaryGuardThunks";
import { startFrontendRecovery } from "./app/frontendRecovery";
import { startMemoryReset } from "./app/memoryReset";

const recovery = startFrontendRecovery(store);
startMemoryReset(store, recovery);

// Hydrate before any React startup/session effects. Failed hydration remains
// visible/retryable, and the native spawn boundary refuses uninitialized state.
void store.dispatch(applyToolBoundaryGuard()).then(() => {
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <Provider store={store}>
        <App />
      </Provider>
    </React.StrictMode>,
  );
});
