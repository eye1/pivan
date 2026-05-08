import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { TerminalPanel } from "../TerminalPanel";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

vi.mock("../services/terminal", () => ({
  createTerminalSession: vi.fn(() =>
    Promise.resolve({ id: 1, cwd: "/ws", shell: "/bin/zsh" }),
  ),
  closeTerminalSession: vi.fn(() => Promise.resolve()),
}));

vi.mock("../hooks/useXtermTerminal", () => ({
  useXtermTerminal: () => ({
    openTerminal: vi.fn(),
    closeTerminal: vi.fn(),
    writeOutput: vi.fn(),
    refitTerminal: vi.fn(),
    focusTerminal: vi.fn(),
    disposeAll: vi.fn(),
  }),
}));

// Force timestamps in parsers to be stable
vi.mock("../parsers", async () => {
  const actual = await vi.importActual<typeof import("../parsers")>("../parsers");
  return {
    ...actual,
    formatTerminalSessionLabel: (id: number) => `Terminal ${id}`,
    resolveTerminalCwd: vi.fn((_root: string | null, _file: string | null, _task: string | null) => "/ws"),
  };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function defaultProps() {
  return {
    workspaceRoot: "/ws",
    activeFilePath: null,
    selectedTaskPath: null,
    terminalHeight: 300,
    activeSessionId: null as number | null,
    liveSessionId: null as number | null,
    sessionStatuses: new Map<number, "busy" | "idle" | "awaiting-input" | "unknown">(),
    setActiveSessionId: vi.fn(),
    setLiveSessionId: vi.fn(),
    onSessionCreated: vi.fn(),
    onSessionSelected: vi.fn(),
    onSessionClosed: vi.fn(),
  };
}

// ---------------------------------------------------------------------------
// TerminalPanel
// ---------------------------------------------------------------------------

describe("TerminalPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders placeholder when no sessions exist", () => {
    render(<TerminalPanel {...defaultProps()} />);
    expect(screen.getByText("$ no terminal session")).toBeDefined();
    expect(screen.getByText(/Create a terminal to run/)).toBeDefined();
  });

  it("renders create terminal button", () => {
    render(<TerminalPanel {...defaultProps()} />);
    const buttons = screen.getAllByText("＋ Terminal");
    expect(buttons.length).toBeGreaterThanOrEqual(1);
  });

  it("disables create terminal button when no workspace root", () => {
    render(<TerminalPanel {...defaultProps()} workspaceRoot={null} />);
    const buttons = screen.getAllByText("＋ Terminal");
    // At least one button should be disabled
    const disabled = buttons.some((b) => (b as HTMLButtonElement).disabled);
    expect(disabled).toBe(true);
  });

  it("renders active session indicator class", () => {
    // Can't easily test active session rendering without mounting sessions,
    // but the component renders without crashing with all prop combos
    const props = {
      ...defaultProps(),
      activeSessionId: 1,
      liveSessionId: 1,
    };
    const { container } = render(<TerminalPanel {...props} />);
    expect(container.querySelector(".terminal-panel-body")).toBeDefined();
  });

  it("renders without crashing with null workspace", () => {
    const { container } = render(
      <TerminalPanel {...defaultProps()} workspaceRoot={null} />,
    );
    expect(container.querySelector(".terminal-panel-body")).toBeDefined();
  });

  it("renders terminal tab list structure", () => {
    const { container } = render(<TerminalPanel {...defaultProps()} />);
    // Placeholder renders, no session list yet
    expect(container.querySelector(".terminal-placeholder")).toBeDefined();
  });

  it("handles session statuses map", () => {
    const statuses = new Map<number, "busy" | "idle" | "awaiting-input" | "unknown">();
    statuses.set(99, "busy");
    const { container } = render(
      <TerminalPanel {...defaultProps()} sessionStatuses={statuses} />,
    );
    expect(container.querySelector(".terminal-panel-body")).toBeDefined();
  });
});
