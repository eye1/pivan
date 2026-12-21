import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActivityFeed } from "../features/session-interaction/ui/ActivityFeed";
import { PiTextBody } from "../features/session-interaction/ui/PiMarkdown";
import type { PiRpcActivityEntry } from "../shared/piActivity";

function handoff(state?: string) {
  return `Choose the next step before work resumes.\n\n## Task handoff${state ? ` <!-- pivan-task-handoff: ${state} -->` : ""}\nStatus: ${state ?? "unknown"}.\n[Checklist](/fixture/checklist.md)`;
}

const counts = { files: 1, linesAdded: 12, linesRemoved: 3, charsAdded: 7479, charsRemoved: 1133 };
const changeSize = {
  schemaVersion: 1,
  baseCommit: "a".repeat(40),
  mergeCommit: "b".repeat(40),
  rulesSource: "default",
  rulesVersion: "1",
  fallback: { used: false, reason: null },
  totals: { headline: counts, all: counts },
  categories: [{ ...counts, id: "production", label: "Production code", languages: [] }],
};

function changeSizeBlock(json: string) {
  return `\n\n\`\`\`pivan-change-size\n${json}\n\`\`\``;
}

function feed(text: string, isRunning = false) {
  const activityLog: PiRpcActivityEntry[] = [{ type: "text", delta: text, ts: 1 }];
  return <ActivityFeed activityLog={activityLog} isRunning={isRunning} />;
}

describe("Task handoff presentation", () => {
  it.each([
    "The task simplifies unfinished replies. Guidance is updated; validation remains. Smoke failed to show the decision. Choose whether to repair it or defer delivery. [Checklist](/fixture/checklist.md)",
    "The task simplifies unfinished replies. The change is ready, but delivery is blocked by unavailable GitHub credentials. The operator must restore access before the PR can be published. [Checklist](/fixture/checklist.md)",
    "The task simplifies unfinished replies. The PR is ready; the external review service is unavailable. That service owns recovery, then this session can verify delivery. No operator action is needed. [Checklist](/fixture/checklist.md)",
  ])("keeps an integrated unfinished reply visible with working links: %s", (text) => {
    const onOpenMarkdownLink = vi.fn();
    const { container } = render(
      <ActivityFeed
        activityLog={[{ type: "text", delta: text, ts: 1 }]}
        isRunning={false}
        onOpenMarkdownLink={onOpenMarkdownLink}
      />,
    );
    expect(container.querySelector(".pi-task-handoff")).toBeNull();
    expect(container.querySelector<HTMLDetailsElement>(".pi-entry-assistant")!.open).toBe(true);
    expect(container).toHaveTextContent(text.split(" [Checklist]")[0]);
    fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
    expect(onOpenMarkdownLink).toHaveBeenCalledExactlyOnceWith("/fixture/checklist.md");
  });

  it.each(["unfinished", "blocked", "needs-operator", "session-ended", "unknown", undefined])(
    "collapses only the handoff for %s, not the visible decision",
    (state) => {
      const { container } = render(feed(handoff(state)));
      const details = container.querySelector<HTMLDetailsElement>(".pi-task-handoff")!;
      expect(details).not.toBeNull();
      expect(details.open).toBe(false);
      expect(details.querySelector(".pi-entry-body")).toBeNull();
      expect(details.querySelector("summary")).toHaveTextContent("Task handoff");
      expect(
        screen.getByText("Choose the next step before work resumes.").closest(".pi-task-handoff"),
      ).toBeNull();
      expect(container.querySelector<HTMLDetailsElement>(".pi-entry-assistant")!.open).toBe(true);
    },
  );

  it.each(["done", "cancelled"])(
    "expands explicit message-bound %s, preserving manual close",
    (state) => {
      const text = handoff(state);
      const { container, rerender } = render(feed(text));
      const details = container.querySelector<HTMLDetailsElement>(".pi-task-handoff")!;
      expect(details.open).toBe(true);
      details.open = false;
      fireEvent(details, new Event("toggle"));
      rerender(feed(text));
      expect(details.open).toBe(false);
      expect(container.textContent).not.toContain("<!--");
    },
  );

  it("keeps Done expanded with all embedded PR charts visible", () => {
    const block = changeSizeBlock(
      JSON.stringify([
        { number: 7, changeSize },
        { number: 8, changeSize },
      ]),
    );
    const { container } = render(feed(handoff("done") + block));
    expect(container.querySelector(".pi-task-handoff")).toHaveAttribute("open");
    expect(screen.getByText("Status: done.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Change size" })).toBeVisible();
    for (const number of [7, 8]) {
      expect(
        screen.getByRole("img", { name: new RegExp(`^Change size for PR #${number}, chars`) }),
      ).toBeVisible();
    }
    expect(container.querySelector("pre")).toBeNull();
  });

  it("keeps a legacy summary visible and puts Change size on its own", () => {
    const text =
      "**T2132 · Guided Create setup: ✅ Done.**\n\n**Needs you:** Nothing.\n\n" +
      "## Task handoff <!-- pivan-task-handoff: done -->" +
      changeSizeBlock(JSON.stringify([{ number: 7, changeSize }]));
    const { container } = render(feed(text));
    expect(screen.getByText("T2132 · Guided Create setup: ✅ Done.")).toBeVisible();
    expect(container.querySelector(".pi-task-handoff")).toBeNull();
    expect(screen.getByRole("heading", { name: "Change size" })).toBeVisible();
    expect(screen.getByRole("img", { name: /^Change size for PR #7, chars/ })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table", { name: "Change size for PR #7" })).toBeVisible();
    expect(container.querySelector("pre")).toBeNull();
  });

  it("renders no disclosure for a whitespace-only handoff before another heading", () => {
    const text = "## Task handoff <!-- pivan-task-handoff: done -->\n\n \t\n## Next\nStill here.";
    const { container } = render(feed(text));
    expect(container.querySelector(".pi-task-handoff, .pi-handoff-change-size")).toBeNull();
    expect(screen.getByRole("heading", { name: "Next" })).toBeVisible();
    expect(screen.getByText("Still here.")).toBeVisible();
  });

  it.each([
    ["no record", handoff("done")],
    ["empty record list", handoff("done") + changeSizeBlock("[]")],
    ["invalid record", handoff("done") + changeSizeBlock('[{"number":7}]')],
    [
      "Cancelled",
      handoff("cancelled") + changeSizeBlock(JSON.stringify([{ number: 7, changeSize }])),
    ],
    ["ordinary reply", "Example" + changeSizeBlock(JSON.stringify([{ number: 7, changeSize }]))],
    [
      "nested code example",
      handoff("done") +
        "\n````md" +
        changeSizeBlock(JSON.stringify([{ number: 7, changeSize }])) +
        "\n````",
    ],
  ])("does not render a Change size section for %s", (_, text) => {
    render(feed(text));
    expect(screen.queryByRole("heading", { name: "Change size", hidden: true })).toBeNull();
  });

  it("keeps manual opening across rerenders and routes links inside and outside details", () => {
    const onOpenMarkdownLink = vi.fn();
    const text = `[Outside](/outside)\n${handoff()}\n## More context\nStill visible.`;
    const view = (isRunning = false) => (
      <ActivityFeed
        activityLog={[{ type: "text", delta: text, ts: 1 }]}
        isRunning={isRunning}
        onOpenMarkdownLink={onOpenMarkdownLink}
      />
    );
    const { container, rerender } = render(view());
    const details = container.querySelector<HTMLDetailsElement>(".pi-task-handoff")!;
    details.querySelector("summary")!.focus();
    expect(document.activeElement).toBe(details.querySelector("summary"));
    details.open = true;
    fireEvent(details, new Event("toggle"));
    rerender(view());
    expect(details.open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
    fireEvent.click(screen.getByRole("button", { name: "Outside" }));
    expect(onOpenMarkdownLink.mock.calls).toEqual([["/fixture/checklist.md"], ["/outside"]]);
    expect(screen.getByText("Still visible.").closest(".pi-task-handoff")).toBeNull();
  });

  it("highlights only the Done handoff friction link and keeps it openable", () => {
    const onOpenMarkdownLink = vi.fn();
    const text = `${handoff("done")}\nNeeds you: Nothing.\n[Friction recorded: 1 entry](/ws/epics/E0005/T2379/friction.md)`;
    const { container } = render(
      <ActivityFeed
        activityLog={[{ type: "text", delta: text, ts: 1 }]}
        isRunning={false}
        onOpenMarkdownLink={onOpenMarkdownLink}
      />,
    );
    const friction = screen.getByRole("button", { name: "Friction recorded: 1 entry" });
    expect(friction).toHaveClass("pi-markdown-link-button--friction");
    fireEvent.click(friction);
    expect(onOpenMarkdownLink).toHaveBeenCalledExactlyOnceWith("/ws/epics/E0005/T2379/friction.md");
    const checklist = screen.getByRole("button", { name: "Checklist" });
    expect(checklist).not.toHaveClass("pi-markdown-link-button--friction");
    expect(container.querySelectorAll(".pi-markdown-link-button--friction")).toHaveLength(1);
    expect(screen.getByText("Needs you: Nothing.").closest(".pi-task-handoff")).not.toBeNull();
  });

  it.each([
    ["singular count", "[Friction recorded: 1 entry](/ws/T2379/friction.md)", "done", 1],
    ["plural count", "[Friction recorded: 2 entries](/ws/T2379/friction.md)", "done", 1],
    ["Cancelled handoff", "[Friction recorded: 1 entry](/ws/T2379/friction.md)", "cancelled", 0],
    ["ordinary reply", "[Friction recorded: 1 entry](/ws/T2379/friction.md)", undefined, 0],
    ["other target", "[Friction recorded: 1 entry](/ws/T2379/trace.md)", "done", 0],
  ])("marks friction links only for %s", (_, link, state, expected) => {
    const body = state ? handoff(state) : "Ordinary answer.";
    render(feed(`${body}\n${link}`));
    expect(document.querySelectorAll(".pi-markdown-link-button--friction")).toHaveLength(expected);
  });

  it("does not infer completion from prose, a merge, or later messages", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "text", delta: `Final: done, PR merged.\n${handoff()}`, ts: 1 },
      { type: "text", delta: handoff("done"), ts: 2 },
    ];
    const { container } = render(<ActivityFeed activityLog={log} isRunning={false} />);
    expect(
      Array.from(
        container.querySelectorAll<HTMLDetailsElement>(".pi-task-handoff"),
        (el) => el.open,
      ),
    ).toEqual([false, true]);
  });

  it("keeps plain, quoted, fenced, initial, thinking, raw and streaming content unchanged", () => {
    const samples = [
      "Ordinary answer.",
      "## Task handoff without protocol\nUnrecognized content stays readable.",
      `> ${handoff("done").split("\n").join("\n> ")}`,
      `~~~md\n${handoff("done")}\n~~~`,
      `\`\`\`md\n${handoff("done")}\n\`\`\``,
    ];
    for (const text of samples) {
      const result = render(feed(text));
      expect(result.container.querySelector(".pi-task-handoff")).toBeNull();
      result.unmount();
    }
    const running = render(feed(handoff("done"), true));
    expect(running.container.querySelector("pre")?.textContent).toBe(handoff("done"));
    running.unmount();
    const raw = render(<PiTextBody text={handoff("done")} renderMarkdown />);
    expect(raw.container.querySelector(".pi-task-handoff")).toBeNull();
    raw.unmount();
    const literal = render(
      <PiTextBody text={handoff("done")} renderMarkdown={false} taskHandoff />,
    );
    expect(literal.container.querySelector("pre")?.textContent).toBe(handoff("done"));
    literal.unmount();
    const other = render(
      <ActivityFeed
        activityLog={[
          { type: "initial-prompt", text: handoff("done"), source: "kanban-dispatcher", ts: 1 },
          { type: "thinking", delta: handoff("done"), ts: 2 },
        ]}
        isRunning={false}
      />,
    );
    expect(other.container.querySelector(".pi-task-handoff")).toBeNull();
  });

  it("does not interpret fenced headings inside the handoff and preserves mixed questionnaire transport", () => {
    const questionnaire = {
      type: "pivan-questionnaire",
      title: "Choose scope",
      questions: [
        {
          id: "scope",
          label: "Scope",
          prompt: "Which scope?",
          options: [{ value: "minimal", label: "Minimal" }],
          allowOther: true,
        },
      ],
    };
    const text = `Visible decision.\n~~~json\n${JSON.stringify(questionnaire)}\n~~~\n${handoff()}\n~~~md\n## Literal heading\n~~~\nTail inside handoff.`;
    const { container } = render(feed(text));
    expect(screen.getByText("Which scope?")).toBeInTheDocument();
    expect(screen.getByText("Visible decision.").closest(".pi-task-handoff")).toBeNull();
    const details = container.querySelector<HTMLDetailsElement>(".pi-task-handoff")!;
    details.open = true;
    fireEvent(details, new Event("toggle"));
    expect(screen.getByText("Tail inside handoff.").closest(".pi-task-handoff")).toBe(details);
  });
});
