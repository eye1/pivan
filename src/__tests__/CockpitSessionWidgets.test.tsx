import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  CockpitReadFilesWidget,
  CockpitSessionCounters,
} from "../components/CockpitSessionWidgets";
import type { SessionReadFileEntry } from "../lib/piRpcSessionObservability";

const FILE: SessionReadFileEntry = {
  path: "/workspace/src/App.tsx",
  displayPath: "src/App.tsx",
  fileName: "App.tsx",
  readCount: 2,
  errorCount: 0,
  firstReadTs: Date.now() - 5_000,
  lastReadTs: Date.now() - 1_000,
  latestOrder: 2,
  status: "available",
  latestMeta: "12 lines · 240 chars",
  latestRange: "offset 10 · limit 20",
};

describe("CockpitSessionCounters", () => {
  it("renders all counter values", () => {
    render(
      <CockpitSessionCounters
        counters={{ reads: 2, writes: 1, edits: 3, bash: 4, thinking: 5, messages: 6 }}
      />,
    );

    expect(screen.getByText("Reads")).toBeInTheDocument();
    expect(screen.getByText("Writes")).toBeInTheDocument();
    expect(screen.getByText("Edits")).toBeInTheDocument();
    expect(screen.getByText("Bash")).toBeInTheDocument();
    expect(screen.getByText("Thinking")).toBeInTheDocument();
    expect(screen.getByText("Messages")).toBeInTheDocument();
    expect(screen.getByText("6")).toBeInTheDocument();
  });
});

describe("CockpitReadFilesWidget", () => {
  it("renders an empty state", () => {
    render(
      <CockpitReadFilesWidget
        files={[]}
        onOpenFile={vi.fn()}
        onRevealFile={vi.fn()}
        onCopyPath={vi.fn()}
      />,
    );

    expect(screen.getByText("No successful read activity yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Read-file activity will appear here as tools complete."),
    ).toBeInTheDocument();
  });

  it("renders read-file metadata and actions", () => {
    const onOpenFile = vi.fn();
    const onRevealFile = vi.fn();
    const onCopyPath = vi.fn();

    render(
      <CockpitReadFilesWidget
        files={[FILE]}
        onOpenFile={onOpenFile}
        onRevealFile={onRevealFile}
        onCopyPath={onCopyPath}
      />,
    );

    fireEvent.click(screen.getByText("App.tsx"));
    fireEvent.click(screen.getByTitle("Reveal in project tree"));
    fireEvent.click(screen.getByTitle("Copy path"));

    expect(screen.getByText("src/App.tsx")).toBeInTheDocument();
    expect(screen.getByText("2×")).toBeInTheDocument();
    expect(screen.getByText("offset 10 · limit 20")).toBeInTheDocument();
    expect(screen.getByText("12 lines · 240 chars")).toBeInTheDocument();
    expect(onOpenFile).toHaveBeenCalledWith(FILE.path);
    expect(onRevealFile).toHaveBeenCalledWith(FILE.path);
    expect(onCopyPath).toHaveBeenCalledWith(FILE.path);
  });
});
