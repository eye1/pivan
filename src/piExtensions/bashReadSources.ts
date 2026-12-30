import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, open, readdir } from "node:fs/promises";
import { delimiter, dirname, isAbsolute, join, relative } from "node:path";
import { env } from "node:process";
import type { BashReadOperand } from "./bashReadInference.ts";

export type ReadSource = { operand: BashReadOperand; path: string; content: string | null };

const MAX_FILE_READ_BYTES = 4 * 1024 * 1024;
const MAX_CALL_READ_BYTES = 16 * 1024 * 1024;
const MAX_SOURCES = 256;
const MAX_DIRECTORY_ENTRIES = 10_000;
const MAX_PATH_CHARS = 4096;
const MAX_REPOSITORIES = 4;
const GIT_MS = 200;
const ADAPTER_MARKER = "# Pivan Git/gh adapter";
const MANAGED_GIT_ENTRY = "/Library/Pivan/git-tools/bin/git";

type Budget = { bytes: number; entries: number };

function braces(pattern: string): string[] {
  const group = pattern.match(/^((?:\\.|[^\\{])*)\{([^{}]*,[^{}]*)\}(.*)$/s);
  if (!group) return [pattern];
  return group[2]
    .split(",")
    .slice(0, MAX_SOURCES)
    .flatMap((choice) => braces(group[1] + choice + group[3]))
    .slice(0, MAX_SOURCES);
}

function segmentPattern(segment: string): RegExp | undefined {
  let source = "";
  let meta = false;
  for (const [token] of segment.matchAll(/\\.|\[[!^]?\]?[^\]]*\]|./gs)) {
    if (token === "*" || token === "?") source += token === "*" ? ".*" : ".";
    else if (token.length > 1 && token.startsWith("["))
      source += `[${token.slice(1, -1).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
    else {
      source += (token.length > 1 ? token[1] : token).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      continue;
    }
    meta = true;
  }
  return meta ? new RegExp(`^${source}$`, "s") : undefined;
}

const unescapeGlob = (text: string) => text.replace(/\\(.)/g, "$1");

async function matchPattern(pattern: string, budget: Budget): Promise<string[]> {
  let matches = ["/"];
  for (const segment of pattern.split("/").filter(Boolean)) {
    const expression = segmentPattern(segment);
    if (!expression) {
      matches = matches.map((base) => join(base, unescapeGlob(segment)));
      continue;
    }
    const next: string[] = [];
    for (const base of matches) {
      if (budget.entries <= 0 || next.length >= MAX_SOURCES) break;
      const names = await readdir(base).catch(() => []);
      budget.entries -= names.length;
      for (const name of names.sort())
        if ((!name.startsWith(".") || segment.startsWith(".")) && expression.test(name))
          next.push(join(base, name));
    }
    matches = next.slice(0, MAX_SOURCES);
  }
  return matches;
}

async function operandPaths(operand: BashReadOperand, budget: Budget): Promise<string[]> {
  if (!operand.glob) return [operand.path];
  const paths: string[] = [];
  for (const pattern of braces(operand.path)) {
    const matches = await matchPattern(pattern, budget);
    paths.push(...(matches.length ? matches : [unescapeGlob(pattern)]));
  }
  return paths.slice(0, MAX_SOURCES);
}

async function fileContent(path: string, budget: Budget): Promise<string | null | undefined> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile()) return undefined;
    const size = stat.size;
    if (size > MAX_FILE_READ_BYTES || size > budget.bytes) return null;
    budget.bytes -= size;
    const buffer = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(buffer, offset, size - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return buffer.toString("utf8", 0, offset);
  } finally {
    await file.close();
  }
}

async function repositoryRoot(directory: string): Promise<string | undefined> {
  for (let current = directory; ; current = dirname(current)) {
    if (await lstat(join(current, ".git")).catch(() => undefined)) return current;
    if (dirname(current) === current) return undefined;
  }
}

async function scriptHead(path: string): Promise<string> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const head = Buffer.alloc(512);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    return head.toString("utf8", 0, bytesRead);
  } finally {
    await file.close();
  }
}

async function managedSource(): Promise<string | undefined> {
  const head = await scriptHead(MANAGED_GIT_ENTRY).catch(() => "");
  const metadata = head.match(/^# Pivan Git\/gh source: (\{.*\})$/m)?.[1];
  const source: unknown = metadata && JSON.parse(metadata).source;
  return typeof source === "string" && isAbsolute(source) ? source : undefined;
}

async function plainGit(): Promise<string | undefined> {
  const onPath = (env.PATH ?? "")
    .split(delimiter)
    .filter(isAbsolute)
    .map((directory) => join(directory, "git"));
  const managed = await managedSource().catch(() => undefined);
  for (const candidate of managed ? [managed, ...onPath] : onPath) {
    try {
      await access(candidate, constants.X_OK);
      if (!(await scriptHead(candidate)).includes(ADAPTER_MARKER)) return candidate;
    } catch {
      continue;
    }
  }
  return undefined;
}

function catFile(git: string, root: string, objects: string[]): Promise<Buffer> {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("GIT_")),
  );
  return new Promise((done, fail) => {
    const child = spawn(git, ["cat-file", "--batch"], {
      cwd: root,
      env: { ...clean, GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0" },
      stdio: ["pipe", "pipe", "ignore"],
      timeout: GIT_MS,
    });
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > MAX_CALL_READ_BYTES) child.kill();
    });
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.on("close", (code) =>
      code === 0 ? done(Buffer.concat(chunks)) : fail(new Error("cat-file failed")),
    );
    child.stdin.end(`${objects.join("\n")}\n`);
  });
}

function batchContents(
  output: Buffer,
  count: number,
  budget: Budget,
): Array<string | null | undefined> {
  const contents: Array<string | null | undefined> = [];
  let offset = 0;
  while (contents.length < count) {
    const newline = output.indexOf(10, offset);
    if (newline < 0) break;
    const header = output.toString("utf8", offset, newline).match(/^[0-9a-f]+ (\w+) (\d+)$/);
    offset = newline + 1;
    if (!header) {
      contents.push(undefined);
      continue;
    }
    const size = Number(header[2]);
    if (header[1] !== "blob") contents.push(undefined);
    else if (size > MAX_FILE_READ_BYTES || size > budget.bytes) contents.push(null);
    else {
      budget.bytes -= size;
      contents.push(output.toString("utf8", offset, offset + size));
    }
    offset += size + 1;
  }
  return contents;
}

type Blob = { index: number; object: string; path: string };

async function blobSources(
  operands: BashReadOperand[],
  budget: Budget,
): Promise<Map<number, ReadSource>> {
  const repositories = new Map<string, Blob[]>();
  for (const [index, operand] of operands.entries()) {
    if (!operand.git) continue;
    const root = await repositoryRoot(operand.git.directory);
    const separator = operand.git.object.indexOf(":");
    const named = operand.git.object.slice(separator + 1);
    if (!root || named.startsWith("/")) continue;
    const path = /^\.\.?\//.test(named) ? operand.path : join(root, named);
    const inside = relative(root, path);
    if (!inside || inside.startsWith("..")) continue;
    if (!repositories.has(root) && repositories.size >= MAX_REPOSITORIES) continue;
    const blobs = repositories.get(root) ?? [];
    blobs.push({ index, object: `${operand.git.object.slice(0, separator)}:${inside}`, path });
    repositories.set(root, blobs);
  }
  const sources = new Map<number, ReadSource>();
  if (!repositories.size) return sources;
  const git = await plainGit();
  for (const [root, blobs] of repositories) {
    let contents: Array<string | null | undefined>;
    try {
      if (!git) throw new Error("git unavailable");
      const output = await catFile(
        git,
        root,
        blobs.map((blob) => blob.object),
      );
      contents = batchContents(output, blobs.length, budget);
    } catch {
      contents = blobs.map(() => null);
    }
    blobs.forEach(({ index, path }, i) => {
      const content = contents[i];
      if (content !== undefined) sources.set(index, { operand: operands[index], path, content });
    });
  }
  return sources;
}

export async function loadReadSources(operands: BashReadOperand[]): Promise<ReadSource[]> {
  const budget = { bytes: MAX_CALL_READ_BYTES, entries: MAX_DIRECTORY_ENTRIES };
  const blobs = await blobSources(operands, budget);
  const sources: ReadSource[] = [];
  for (const [index, operand] of operands.entries()) {
    if (operand.git) {
      const blob = blobs.get(index);
      if (blob && sources.length < MAX_SOURCES) sources.push(blob);
      continue;
    }
    for (const path of await operandPaths(operand, budget)) {
      if (sources.length >= MAX_SOURCES) break;
      if (path.length > MAX_PATH_CHARS) continue;
      try {
        const content = await fileContent(path, budget);
        if (content !== undefined) sources.push({ operand, path, content });
      } catch {
        continue;
      }
    }
  }
  return sources;
}
