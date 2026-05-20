import { useEffect, useRef, useState } from "react";

export type ComposerState = {
  visible: boolean;
  top: number;
  lineStart: number;
  lineEnd: number;
  body: string;
  editId: string | null;
  instanceId?: string; // unique per composer instance, for key-prop remount
};

export function InlineCommentComposer({
  state,
  onSave,
  onCancel,
  onDelete,
}: {
  state: ComposerState;
  onSave: (body: string) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [body, setBody] = useState(state.body);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  return (
    <div className="review-composer-overlay" style={{ top: `${state.top}px` }}>
      <div className="review-composer-header">
        L{state.lineStart}
        {state.lineEnd !== state.lineStart ? `–${state.lineEnd}` : ""}
        {state.editId ? " · edit" : " · new"}
      </div>
      <textarea
        ref={textareaRef}
        className="review-composer-textarea"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={3}
        placeholder="Write your review comment..."
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <div className="review-composer-actions">
        <button className="secondary-button compact-button" onClick={onCancel}>
          Cancel
        </button>
        {state.editId && onDelete ? (
          <button className="secondary-button compact-button danger-button" onClick={onDelete}>
            Delete
          </button>
        ) : null}
        <button
          className="secondary-button compact-button active-toggle"
          onClick={() => onSave(body)}
          disabled={!body.trim()}
        >
          {state.editId ? "Update" : "Save"}
        </button>
      </div>
    </div>
  );
}
