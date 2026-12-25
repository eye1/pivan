#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

function readJson(relativePath) {
  const fullPath = path.join(repoRoot, relativePath);
  return JSON.parse(fs.readFileSync(fullPath, "utf8"));
}

function readCargoPackageVersion(relativePath) {
  const fullPath = path.join(repoRoot, relativePath);
  const content = fs.readFileSync(fullPath, "utf8");
  const packageMatch = content.match(/\[package\]([\s\S]*?)(?:\n\[|$)/);
  const packageBlock = packageMatch?.[1] ?? "";
  const versionMatch = packageBlock.match(/^version\s*=\s*"([^"]+)"/m);
  if (!versionMatch) {
    throw new Error(`Could not find [package] version in ${relativePath}`);
  }
  return versionMatch[1];
}

const packageVersion = readJson("package.json").version;
const tauriVersion = readJson("src-tauri/tauri.conf.json").version;
const cargoVersion = readCargoPackageVersion("src-tauri/Cargo.toml");
const semverPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const rows = [
  ["package.json", packageVersion, "source of truth"],
  ["src-tauri/tauri.conf.json", tauriVersion, "Tauri bundle metadata"],
  ["src-tauri/Cargo.toml", cargoVersion, "Rust/About metadata"],
];

console.log("Pivan version consistency");
for (const [file, version, note] of rows) {
  console.log(`- ${file}: ${version ?? "<missing>"} (${note})`);
}

const failures = [];
if (!semverPattern.test(packageVersion ?? "")) {
  failures.push(
    `package.json version must be semantic x.y.z[-prerelease][+build], got ${packageVersion ?? "<missing>"}`,
  );
}
if (tauriVersion !== packageVersion) {
  failures.push(
    `src-tauri/tauri.conf.json version ${tauriVersion ?? "<missing>"} does not match package.json ${packageVersion}`,
  );
}
if (cargoVersion !== packageVersion) {
  failures.push(
    `src-tauri/Cargo.toml version ${cargoVersion ?? "<missing>"} does not match package.json ${packageVersion}`,
  );
}

if (failures.length) {
  console.error("\n❌ Version metadata drift detected:");
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  console.error(
    "\nUpdate package.json first, then mirror that version into Tauri and Cargo metadata.",
  );
  process.exit(1);
}

console.log(`✅ Pivan app version ${packageVersion} is synchronized.`);
