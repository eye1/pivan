import {
  usePiAuthDialogController,
  type PiAuthDialogProps,
} from "../hooks/usePiAuthDialogController";
import {
  methodDescription,
  methodLabel,
  promptInputType,
  promptSubmitLabel,
} from "../domain/piAuthDialogModel";

export function PiAuthDialog(props: PiAuthDialogProps) {
  const { mode } = props;
  const { state, actions } = usePiAuthDialogController(props);
  const {
    step,
    selectedProvider,
    selectedMethod,
    secret,
    message,
    events,
    currentPrompt,
    promptValue,
    authUrl,
    deviceCode,
    logoutProviders,
    loginMethodGroups,
    ambientOnlyProviders,
    loginMethods,
    selectedProviderMethodGroups,
  } = state;

  return (
    <div className="modal-backdrop pi-auth-backdrop" role="presentation">
      <section
        className="modal-card pi-auth-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={mode === "login" ? "Pi login" : "Pi logout"}
      >
        <header className="modal-header">
          <div>
            <div className="modal-eyebrow">Pi auth</div>
            <h3>{mode === "login" ? "Login to a Pi provider" : "Logout saved Pi credentials"}</h3>
            <p>
              {mode === "login"
                ? "Use Pi-owned provider metadata and credential storage from inside Pivan. Secrets are passed only to the Pi auth bridge and are never echoed."
                : "Remove credentials saved by Pi login. Environment variables and models.json configuration are unchanged."}
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={actions.close}
            aria-label="Close Pi auth dialog"
          >
            ×
          </button>
        </header>

        {message ? <div className="workspace-setup-message">{message}</div> : null}
        {events.length ? (
          <ul className="pi-auth-events" aria-label="Pi auth events">
            {events.map((event, index) => (
              <li key={`${event}-${index}`}>{event}</li>
            ))}
          </ul>
        ) : null}

        {step === "loading" || step === "running" ? (
          <div className="workspace-setup-message">
            {step === "loading" ? "Loading Pi providers…" : "Pi auth bridge is running…"}
          </div>
        ) : null}

        {authUrl ? (
          <div className="workspace-setup-message">
            <a href={authUrl} target="_blank" rel="noreferrer">
              Open provider sign-in
            </a>
          </div>
        ) : null}

        {deviceCode ? (
          <div className="workspace-setup-message pi-auth-device-code">
            <div>Verification URL: {deviceCode.verificationUri}</div>
            <div>
              Code: <strong>{deviceCode.userCode}</strong>
            </div>
            {deviceCode.expiresInSeconds ? (
              <small>Expires in {deviceCode.expiresInSeconds} seconds.</small>
            ) : null}
          </div>
        ) : null}

        {currentPrompt ? (
          <div className="pi-auth-method-list" aria-label="Pi auth prompt">
            <h4>{currentPrompt.message}</h4>
            {currentPrompt.type === "select" ? (
              (currentPrompt.options ?? []).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className="pi-auth-provider-option"
                  onClick={() => actions.choosePromptOption(option.id)}
                >
                  <span>{option.label}</span>
                  {option.description ? <small>{option.description}</small> : null}
                </button>
              ))
            ) : (
              <form
                className="pi-auth-secret-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  actions.submitPrompt();
                }}
              >
                <label>
                  <span>{currentPrompt.type === "secret" ? "Secret response" : "Response"}</span>
                  <input
                    className="modal-input"
                    type={promptInputType(currentPrompt)}
                    value={promptValue}
                    onChange={(event) => actions.changePromptValue(event.target.value)}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    placeholder={currentPrompt.placeholder ?? "Enter response"}
                  />
                </label>
                <button type="submit" className="primary-button" disabled={!promptValue.trim()}>
                  {promptSubmitLabel(currentPrompt)}
                </button>
              </form>
            )}
          </div>
        ) : null}

        {mode === "logout" && step === "provider" ? (
          <div className="pi-auth-provider-list">
            {logoutProviders.length === 0 ? (
              <div className="workspace-setup-message">
                No saved Pi login credentials were found. Ambient environment credentials and
                models.json provider config are not removed by /logout.
              </div>
            ) : null}
            {logoutProviders.map((provider) => (
              <button
                key={provider.id}
                type="button"
                className="pi-auth-provider-option"
                onClick={() => void actions.logout(provider)}
              >
                <span>{provider.name}</span>
                <small>{provider.sourceLabel ?? "stored credential"}</small>
              </button>
            ))}
          </div>
        ) : null}

        {mode === "login" && step === "provider" ? (
          <div className="pi-auth-provider-list">
            {loginMethodGroups.length === 0 && ambientOnlyProviders.length === 0 ? (
              <div className="workspace-setup-message">
                Pi did not report any login providers for this workspace.
              </div>
            ) : null}
            {loginMethodGroups.map((group) => (
              <section
                key={group.type}
                className="pi-auth-method-group"
                aria-labelledby={`pi-auth-provider-group-${group.type}`}
              >
                <h4 id={`pi-auth-provider-group-${group.type}`}>{group.title}</h4>
                <p>{group.description}</p>
                {group.entries.map(({ provider, method, methodIndex }) => (
                  <button
                    key={`${provider.id}-${method.type}-${methodIndex}`}
                    type="button"
                    className="pi-auth-provider-option"
                    onClick={() => actions.selectMethod(provider, method.type)}
                  >
                    <span>{provider.name}</span>
                    <small>
                      {methodLabel(method)} · {methodDescription(method.type)}
                    </small>
                  </button>
                ))}
              </section>
            ))}
            {ambientOnlyProviders.length ? (
              <section className="pi-auth-method-group" aria-labelledby="pi-auth-provider-ambient">
                <h4 id="pi-auth-provider-ambient">Ambient configuration</h4>
                <p>These providers rely on environment variables, local profiles, or config.</p>
                {ambientOnlyProviders.map((provider) => (
                  <button
                    key={provider.id}
                    type="button"
                    className="pi-auth-provider-option"
                    onClick={() => actions.selectProvider(provider)}
                  >
                    <span>{provider.name}</span>
                    <small>
                      {provider.methods.map(methodLabel).join(" · ") ||
                        "Ambient configuration only"}
                    </small>
                  </button>
                ))}
              </section>
            ) : null}
          </div>
        ) : null}

        {mode === "login" && step === "method" && selectedProvider ? (
          <div className="pi-auth-method-list">
            <h4>{selectedProvider.name}</h4>
            {loginMethods.length === 0 ? (
              <div className="workspace-setup-message warning">
                This provider is configured through ambient credentials such as environment
                variables, local profiles, or provider config. Pi did not expose an interactive
                login method.
              </div>
            ) : null}
            {selectedProviderMethodGroups.map((group) => (
              <section
                key={group.type}
                className="pi-auth-method-group"
                aria-labelledby={`pi-auth-selected-group-${group.type}`}
              >
                <h5 id={`pi-auth-selected-group-${group.type}`}>{group.title}</h5>
                {group.entries.map(({ method, methodIndex }) => (
                  <button
                    key={`${selectedProvider.id}-${method.type}-${methodIndex}`}
                    type="button"
                    className="pi-auth-provider-option"
                    onClick={() => actions.selectMethod(selectedProvider, method.type)}
                  >
                    <span>{methodLabel(method)}</span>
                    <small>{methodDescription(method.type)}</small>
                  </button>
                ))}
              </section>
            ))}
          </div>
        ) : null}

        {mode === "login" &&
        step === "secret" &&
        selectedProvider &&
        selectedMethod === "api_key" ? (
          <form
            className="pi-auth-secret-form"
            onSubmit={(event) => {
              event.preventDefault();
              actions.submitApiKey();
            }}
          >
            <label>
              <span>API key for {selectedProvider.name}</span>
              <input
                className="modal-input"
                type="password"
                value={secret}
                onChange={(event) => actions.changeSecret(event.target.value)}
                autoComplete="off"
                placeholder="Paste API key"
              />
            </label>
            <button type="submit" className="primary-button" disabled={!secret.trim()}>
              Save with Pi
            </button>
          </form>
        ) : null}

        <footer className="modal-actions">
          {step === "done" ? (
            <button type="button" className="primary-button" onClick={actions.close}>
              Done
            </button>
          ) : null}
          {step === "running" ? (
            <button type="button" className="secondary-button" onClick={actions.close}>
              Cancel login
            </button>
          ) : null}
          {step !== "running" ? (
            <button type="button" className="secondary-button" onClick={actions.close}>
              Cancel
            </button>
          ) : null}
        </footer>
      </section>
    </div>
  );
}
