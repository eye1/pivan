import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppSelector } from "../store/hooks";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import { onQuitConfirmationRequested, resolveQuitConfirmation } from "../services/quitConfirmation";

function QuitDialog({
  requestId,
  onCancelled,
}: {
  requestId: number;
  onCancelled: (id: number) => void;
}) {
  const sessionCount = useAppSelector((state) => state.harness.piRpcSessionIds.length);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const quitRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const bodyId = useId();
  const [error, setError] = useState<string | null>(null);
  const resolving = useRef(false);

  const resolve = async (action: "confirm" | "cancel") => {
    if (resolving.current) return;
    resolving.current = true;
    try {
      await resolveQuitConfirmation(requestId, action);
      if (action === "cancel") onCancelled(requestId);
    } catch (reason) {
      setError(String(reason));
    } finally {
      resolving.current = false;
    }
  };
  useModalEscapeClose(() => {
    void resolve("cancel");
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = document.activeElement;
    dialog?.showModal();
    quitRef.current?.focus({ preventScroll: true });
    void resolveQuitConfirmation(requestId, "acknowledge").catch((reason) =>
      setError(String(reason)),
    );
    return () => {
      dialog?.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [requestId]);

  return createPortal(
    <dialog
      ref={dialogRef}
      className="modal-card quit-confirmation"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onCancel={(event) => {
        event.preventDefault();
        void resolve("cancel");
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === quitRef.current) {
          event.preventDefault();
          void resolve("confirm");
        }
      }}
    >
      <h2 id={titleId} className="hero-title modal-title">
        Quit Pivan?
      </h2>
      <p id={bodyId} className="pi-select-description">
        {sessionCount > 0
          ? `${sessionCount} AI ${sessionCount === 1 ? "session" : "sessions"} will stop.`
          : "Pivan will close."}
      </p>
      {error ? <p role="alert">Could not complete the request: {error}</p> : null}
      <div className="artifact-actions modal-actions">
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => {
            void resolve("cancel");
          }}
        >
          Cancel
        </button>
        <button
          ref={quitRef}
          type="button"
          className="primary-button compact-button"
          onClick={() => {
            void resolve("confirm");
          }}
        >
          Quit
        </button>
      </div>
    </dialog>,
    document.body,
  );
}

export function QuitConfirmation() {
  const [requestId, setRequestId] = useState<number | null>(null);
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void onQuitConfirmationRequested((id) => {
      if (!disposed) setRequestId(id);
    })
      .then((release) => {
        if (disposed) release();
        else unlisten = release;
      })
      .catch((reason) => console.error("Quit confirmation listener unavailable", reason));
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  return requestId === null ? null : (
    <QuitDialog
      key={requestId}
      requestId={requestId}
      onCancelled={(id) => setRequestId((current) => (current === id ? null : current))}
    />
  );
}
