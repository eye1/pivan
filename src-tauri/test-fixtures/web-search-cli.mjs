#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const root = process.env.WEB_SEARCH_FIXTURE_ROOT;
const mode = readFileSync(`${root}/mode`, "utf8").trim();
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);

if (process.argv[2] === "auth") {
  if (mode === "status-broken") {
    process.stdout.write("not json\n");
    process.exit(2);
  }
  const loggedIn = mode !== "signed-out";
  emit({ loggedIn, subscriptionType: loggedIn && mode !== "no-plan" ? "fixture" : undefined });
  process.exit(loggedIn ? 0 : 1);
}

let question = "";
for await (const chunk of process.stdin) question += chunk;
const leftover = spawn("sleep", ["60"], { stdio: ["ignore", "inherit", "inherit"] });
writeFileSync(
  `${root}/run-${process.pid}.json`,
  JSON.stringify({
    args: process.argv.slice(2),
    env: process.env,
    cwd: process.cwd(),
    files: readdirSync(process.cwd()),
    question,
    pids: [process.pid, leftover.pid],
  }),
);
leftover.unref();

const lookup = (name, failed = false) => {
  emit({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: `use-${name}`, name, input: {} }] },
  });
  emit({
    type: "user",
    message: {
      content: [{ type: "tool_result", tool_use_id: `use-${name}`, is_error: failed, content: "" }],
    },
  });
};
const result = (text, extra = {}) =>
  emit({ type: "result", subtype: "success", is_error: false, result: text, ...extra });
const failed = (text) => result(text, { is_error: true });
const limit = (info) => emit({ type: "rate_limit_event", rate_limit_info: info });
const hang = () => setInterval(() => {}, 1000);

const behaviors = {
  ready() {
    limit({ status: "allowed", isUsingOverage: false });
    lookup("WebSearch");
    result(`Answer for ${question} https://example.com 2026-12-01`);
  },
  "no-lookup": () => result("From memory"),
  "failed-lookup"() {
    lookup("WebSearch", true);
    result("From memory");
  },
  empty() {
    lookup("WebFetch");
    result("  ");
  },
  long() {
    lookup("WebSearch");
    result("é".repeat(20_000));
  },
  garbage: () => process.stdout.write("this is not an event\n"),
  crash() {
    process.stderr.write("fixture crashed\n");
    process.exitCode = 3;
  },
  credits: () => failed("API Error: 400 You're out of extra usage."),
  limit() {
    limit({ status: "rejected", resetsAt: 1_800_000_000 });
    failed("You've hit your limit");
  },
  expired: () => failed("Failed to authenticate. API Error: 401 synthetic"),
  throttled: () => failed("API Error: Request rejected (429) · synthetic"),
  offline: () =>
    failed("API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)"),
  "too-costly": () => emit({ type: "result", subtype: "error_max_budget_usd", is_error: true }),
  overage() {
    limit({ status: "allowed", isUsingOverage: true });
    lookup("WebSearch");
    result("Paid answer");
  },
  "overage-hang"() {
    limit({ status: "allowed", isUsingOverage: true });
    hang();
  },
  flood() {
    const chunk = "x".repeat(1 << 20);
    const write = () => process.stdout.write(chunk, write);
    write();
  },
  hang,
};
behaviors[mode]();
