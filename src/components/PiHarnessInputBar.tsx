import React from "react";

interface AutocompleteItem {
  name: string;
  description: string;
  source: string;
}

/** Return explicit static CSS class for autocomplete source badge (no template literals). */
function acSourceClass(source: string): string {
  switch (source) {
    case "extension":
      return "pi-ac-source-extension";
    case "prompt":
      return "pi-ac-source-prompt";
    case "skill":
      return "pi-ac-source-skill";
    case "agent-command":
      return "pi-ac-source-agent-command";
    case "claude-command":
      return "pi-ac-source-claude-command";
    default:
      return "pi-ac-source-builtin";
  }
}

export function PiHarnessInputBar({
  inputRef,
  acRef,
  inputText,
  isConnected,
  isRunning,
  isCompacting,
  showAutocomplete,
  autocompleteItems,
  autocompleteIdx,
  onInputChange,
  onKeyDown,
  onSend,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  acRef: React.RefObject<HTMLDivElement | null>;
  inputText: string;
  isConnected: boolean;
  isRunning: boolean;
  isCompacting: boolean;
  showAutocomplete: boolean;
  autocompleteItems: AutocompleteItem[];
  autocompleteIdx: number;
  onInputChange: (value: string) => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  onSend: () => void;
}) {
  return (
    <div className="pi-input-bar">
      {showAutocomplete && autocompleteItems.length > 0 && (
        <div className="pi-autocomplete" ref={acRef}>
          {autocompleteItems.map((item, i) => (
            <div
              key={item.name}
              className={`pi-autocomplete-item${i === autocompleteIdx ? " pi-autocomplete-selected" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onInputChange(`/${item.name} `);
              }}
            >
              <span className={`pi-ac-source ${acSourceClass(item.source)}`}>
                {(item.source || "builtin").charAt(0).toUpperCase()}
              </span>
              <span className="pi-autocomplete-name">/{item.name}</span>
              {item.description && <span className="pi-autocomplete-desc">{item.description}</span>}
            </div>
          ))}
        </div>
      )}
      <textarea
        ref={inputRef}
        className="pi-input-textarea"
        placeholder={!isConnected ? "Connecting..." : "Type a message for pi..."}
        value={inputText}
        onChange={(e) => onInputChange(e.target.value)}
        onKeyDown={onKeyDown}
        disabled={!isConnected}
        rows={2}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        data-gramm="false"
        data-gramm_editor="false"
      />
      <button
        className="secondary-button"
        onClick={onSend}
        disabled={!isConnected || isRunning || isCompacting || !inputText.trim()}
      >
        Send
      </button>
    </div>
  );
}
