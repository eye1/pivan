import { readFileSync } from "node:fs";
import { join } from "node:path";

const app = process.argv[2];
if (!app) throw new Error("Usage: node scripts/check_notices_in_bundle.mjs <Pivan.app>");
const resources = join(app, "Contents", "Resources");
const expected = new Map([
  ["LICENSE", "../LICENSE"],
  ["THIRD-PARTY-NOTICES.txt", "../src-tauri/redistribution/THIRD-PARTY-NOTICES.txt"],
  ["IMAGE-ORIGINS.txt", "../src-tauri/redistribution/IMAGE-ORIGINS.txt"],
]);
for (const [name, source] of expected) {
  const contents = readFileSync(new URL(source, import.meta.url));
  const bundled = readFileSync(join(resources, name));
  if (!contents.length || !bundled.equals(contents))
    throw new Error(`Missing, empty or stale bundle resource: ${name}`);
}
console.log(`Verified ${[...expected.keys()].join(", ")} in ${resources}`);
