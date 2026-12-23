import { expect, it } from "vitest";
import { projectLogRoute, type OpenDocumentRequest } from "../features/editor/domain/documents";
import { wantsLogRefresh } from "../features/editor/application/logRefresh";
import { toolLogLinkUnavailable } from "../features/session-interaction/domain/toolLogLink";

it.each<{ request: OpenDocumentRequest; fallback: boolean | null }>([
  { request: { path: "/ws/run.LOG", source: "project" }, fallback: true },
  { request: { path: "/ws/ci-wait.PROGRESS", source: "project" }, fallback: true },
  { request: { path: "/checkout/merge.StdErr", source: "project" }, fallback: false },
  { request: { path: "/ws/ci-wait-1.err", source: "project" }, fallback: true },
  { request: { path: "/checkout/ci-wait-1.ERR", source: "project" }, fallback: false },
  { request: { path: "/checkout-other/x.log", source: "project" }, fallback: true },
  {
    request: { path: "/ws/run.log", source: "project", sourceCheckout: "/other" },
    fallback: false,
  },
  { request: { path: "/ws/run.log.txt", source: "project" }, fallback: null },
  { request: { path: "/ws/wait.progress.json", source: "project" }, fallback: null },
  { request: { path: "/ws/run.stderr.txt", source: "project" }, fallback: null },
  { request: { path: "/ws/ci-wait-1.err.json", source: "project" }, fallback: null },
  { request: { path: "/ws/ci-wait-1.err.txt", source: "project" }, fallback: null },
  { request: { path: "/ws/run.log", source: "task-artifact" }, fallback: null },
  { request: { path: "/ws/wait.progress", source: "task-artifact" }, fallback: null },
  { request: { path: "/ws/merge.stderr", source: "task-cockpit" }, fallback: null },
])("routes project log request $request with fallback $fallback", ({ request, fallback }) => {
  expect(projectLogRoute(request, [{ path: "/checkout" }])).toEqual(
    fallback === null ? null : { path: request.path, allowFallback: fallback },
  );
});

it.each([
  ["automatic", true, 0, 0, true],
  ["paused idle", false, 1, 1, false],
  ["explicit pending", false, 2, 1, true],
] as const)(
  "decides refresh need for %s",
  (_, autoRefresh, refreshRequest, refreshSettled, wants) => {
    expect(wantsLogRefresh({ autoRefresh, refreshRequest, refreshSettled })).toBe(wants);
  },
);

it.each([
  ["no workspace", undefined, "/ws", "No workspace is selected"],
  ["foreign origin", "/other", "/ws", "Origin workspace is no longer selected"],
  ["current origin", "/ws", "/ws", undefined],
  ["no recorded origin", "/ws", undefined, undefined],
] as const)("checks availability with %s", (_, selected, origin, reason) => {
  expect(toolLogLinkUnavailable(selected, origin)).toBe(reason);
});
