#!/usr/bin/env node
// T1896 gate: the production bundle must contain no demo transport, demo bridge
// commands or demo mock data. Runs as the `postbuild` npm hook after every `npm run build`.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2] ?? "dist";
// Strings that exist only in demo code or committed demo mocks.
const MARKERS = [
  "pivan.demo-mock.v1",
  "pivan.demo-overlay.v1",
  "demo mock missing",
  "/__pivan_demo/",
  "demo-scene-patch",
  "demo-run-script",
  "demo-capture",
  "demo mode is not active",
  "/demo/northwind",
];

function files(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

const hits = files(root).flatMap((file) => {
  const text = readFileSync(file, "latin1");
  return MARKERS.filter((marker) => text.includes(marker)).map(
    (marker) => `${relative(root, file)}: ${marker}`,
  );
});
if (hits.length) {
  console.error(`Demo code or mocks reached the production bundle:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log(`production bundle has no demo code or mocks (${MARKERS.length} markers checked)`);
