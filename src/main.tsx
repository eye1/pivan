import React from "react";
import ReactDOM from "react-dom/client";
import { Provider } from "react-redux";
import { store } from "./store/store";
import App from "./App";
import "./lib/promptTemplateCompatibility";
import { startFrontendRecovery, sessionRecovery } from "./app/frontendRecovery";
import { startSessionTimingPersistence } from "./features/session-interaction/state/piTimingPersistence";

startFrontendRecovery(store);
startSessionTimingPersistence(store, (id) => Boolean(sessionRecovery(id)));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </React.StrictMode>,
);
