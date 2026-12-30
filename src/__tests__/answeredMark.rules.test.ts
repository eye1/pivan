import { expect, it } from "vitest";
import {
  compactSessionActivity,
  hasOpenFormDraft,
  planOpenInteractions,
} from "../features/session-interaction/domain/openQuestionnaire";
import {
  buildActivityFeedPresentationPlan,
  buildActivityFeedRenderPlan,
} from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import { hideAnsweredMarks } from "../shared/piAnsweredMark";
import type { PiRpcActivityEntry } from "../shared/piActivity";

const MARK = "<!-- pivan-answered: scope, colours -->";
const question = (id: string) => ({ id, prompt: `Pick ${id}`, options: ["a", "b"] });
const form = (extra: object = {}, ids = ["scope", "colours"]) =>
  JSON.stringify({ type: "pivan-questionnaire", questions: ids.map(question), ...extra });
const reply = (delta: string, traceId = delta): PiRpcActivityEntry => ({
  type: "text",
  delta,
  traceId,
  ts: 1,
});
const asked = reply(form(), "asked");
const askedKey = "protocol:asked:part:0";
const said = (text: string): PiRpcActivityEntry => ({ type: "user-input", text, ts: 1 });
const accepted = reply(`Done as you said.\n${MARK}`, "accepted");

const answerTo = (log: PiRpcActivityEntry[]) =>
  planOpenInteractions(log).answersByKey.get(askedKey);
const openKey = (log: PiRpcActivityEntry[]) => planOpenInteractions(log).openQuestion?.key;

it("settles the marked form once the operator has answered in their own words", () => {
  const log = [asked, said("yes to all"), accepted];
  expect(answerTo(log)).toBe("chat");
  expect(openKey(log)).toBeUndefined();
  expect(hasOpenFormDraft(log, [askedKey])).toBe(false);
});

it("keeps the question through an unrelated message, and settles it at a later mark", () => {
  const unrelated = [asked, said("what time is it?"), reply("Noon.")];
  expect(openKey(unrelated)).toBe(askedKey);
  expect(answerTo([...unrelated, said("yes to all"), accepted])).toBe("chat");
});

it.each(["Operator decision via coordinator 7", "Decision from duty session 7"])(
  "counts an attributed decision in words: %s",
  (source) => {
    const delivered: PiRpcActivityEntry = {
      type: "status",
      status: `[Pivan session delivery]\n\n${source}:\n${JSON.stringify({ text: "Yes to all" })}\n`,
      ts: 1,
    };
    expect(answerTo([asked, delivered, accepted])).toBe("chat");
  },
);

it("leaves a sent form as sent and a newer question open", () => {
  const sent: PiRpcActivityEntry = {
    type: "user-input",
    text: "Questionnaire answers:\n- Q1 (scope): user selected: a\n- Q2 (colours): user selected: b",
    ts: 1,
  };
  expect(answerTo([asked, sent, accepted])).toBe("operator");

  const newer = reply(form({}, ["next"]), "newer");
  const log = [asked, said("yes to all"), newer, accepted];
  expect(answerTo(log)).toBe("chat");
  expect(openKey(log)).toBe("protocol:newer:part:0");
});

it("settles only the newest form that asks exactly the listed ids", () => {
  const again = reply(form(), "again");
  const log = [asked, again, said("yes to all"), accepted];
  expect([...planOpenInteractions(log).answersByKey.keys()]).toEqual(["protocol:again:part:0"]);
  // Asked again after the last operator message: the mark does not fall back to the older form.
  expect([
    ...planOpenInteractions([asked, said("hm"), again, accepted]).answersByKey.keys(),
  ]).toEqual([]);
});

it.each([
  ["no operator message since the form", [asked, accepted]],
  ["a subset of the ids", [asked, said("ok"), reply("<!-- pivan-answered: scope -->", "accepted")]],
  ["a wrong id", [asked, said("ok"), reply("<!-- pivan-answered: scope, shapes -->", "accepted")]],
  ["a mark inside a code fence", [asked, said("ok"), reply(`\`\`\`\n${MARK}\n\`\`\``)]],
  ["a mark inside a sentence", [asked, said("ok"), reply(`Write ${MARK} then.`)]],
])("does nothing for %s", (_case, log) => {
  expect(openKey(log)).toBe(askedKey);
});

it("settles a confirmation and a native form", () => {
  const confirm = reply(form({ confirmation: {} }, ["create"]), "asked");
  const mark = reply("<!-- pivan-answered: create -->", "accepted");
  expect(answerTo([confirm, said("go ahead"), mark])).toBe("chat");

  const native: PiRpcActivityEntry = {
    type: "tool-use",
    id: "q",
    name: "questionnaire",
    input: { questions: [question("create")] },
    ts: 1,
  };
  const log = [native, said("go ahead"), mark];
  expect(planOpenInteractions(log).answersByKey.get("tool:q")).toBe("chat");
});

it("does not bring the line back once history is compacted", () => {
  const filler = Array.from({ length: 250 }, (_, index): PiRpcActivityEntry => ({
    type: "status",
    status: `step ${index}`,
    ts: 1,
  }));
  const compacted = compactSessionActivity([asked, said("yes to all"), accepted, ...filler]);
  expect(compacted[2]).toMatchObject({
    type: "compact",
    detail: "Done as you said.",
    answeredKeys: [askedKey],
  });
  // The mark's reply compacted while the form is still whole, as under the body budget.
  expect(openKey([asked, said("yes to all"), compacted[2]])).toBeUndefined();
});

it("never shows the mark, also while it is still streaming", () => {
  for (let length = 1; length <= MARK.length; length += 1) {
    expect(hideAnsweredMarks(`Done.\n${MARK.slice(0, length)}`, true)).toBe("Done.");
  }
  expect(hideAnsweredMarks(`\`\`\`\n${MARK}\n\`\`\``)).toContain(MARK);
  expect(hideAnsweredMarks("a <", false)).toBe("a <");

  const log = [asked, said("yes to all"), reply(MARK, "accepted")];
  const { rows } = buildActivityFeedPresentationPlan(log, buildActivityFeedRenderPlan(log), false);
  expect(rows.map((row) => row.index)).toEqual([0, 1]);
});
