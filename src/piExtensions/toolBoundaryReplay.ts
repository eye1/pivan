import { constants, createReadStream, openSync, fstatSync, closeSync } from "node:fs";
import { createHash } from "node:crypto";
import { isAbsolute, join, basename } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { createInterface } from "node:readline";
import { decideBaselineTool } from "./toolBoundaryBaseline.ts";
import { decideToolCall, type AllowedRoots } from "./toolBoundaryLegacy.ts";
import { classifyBash, decision, type GuardDecision } from "./toolBoundaryPolicy.ts";

export type ReplayManifest = {
  sourceRoot: string;
  sources: Array<{ file: string; partition: "sample" | "holdout"; byteLimit?: number }>;
  baselineVersion: string;
  proposedVersion: string;
  // Optional explicit reconstruction, never silently inferred from today's env.
  baselineRoots?: AllowedRoots;
  baselineContextProvenance?:
    "declared-reconstruction-not-contemporaneous" | "recorded-contemporaneous";
  maxCalls?: number;
};
type Bucket = {
  calls: number;
  syntaxSupported: number;
  contextUnresolved: number;
  outcomes: Record<string, number>;
  rates: Record<string, number>;
};
const bucket = (): Bucket => ({
  calls: 0,
  syntaxSupported: 0,
  contextUnresolved: 0,
  outcomes: {},
  rates: {},
});
const increment = (counts: Record<string, number>, key: string) => {
  counts[key] = (counts[key] || 0) + 1;
};
const filesystemTools = new Set(["bash", "read", "write", "edit", "ls", "grep", "find"]);

export async function replayManifest(
  manifest: ReplayManifest,
  parserRoot: string,
  localCorrelation?: (record: Record<string, string | number | boolean>) => void,
) {
  if (
    !isAbsolute(manifest.sourceRoot) ||
    !manifest.sources.length ||
    manifest.sources.length > 50 ||
    !/^[a-zA-Z0-9:._-]{1,160}$/.test(manifest.baselineVersion) ||
    !/^[a-zA-Z0-9:._-]{1,160}$/.test(manifest.proposedVersion) ||
    manifest.sources.some(
      (source) =>
        basename(source.file) !== source.file ||
        !source.file.endsWith(".jsonl") ||
        !["sample", "holdout"].includes(source.partition) ||
        (source.byteLimit !== undefined &&
          (!Number.isInteger(source.byteLimit) ||
            source.byteLimit < 1 ||
            source.byteLimit > 8 * 1024 * 1024)),
    ) ||
    new Set(manifest.sources.map((source) => source.file)).size !== manifest.sources.length ||
    (manifest.baselineRoots &&
      !["declared-reconstruction-not-contemporaneous", "recorded-contemporaneous"].includes(
        manifest.baselineContextProvenance || "",
      ))
  )
    throw new Error("invalid replay manifest");
  const maxCalls = manifest.maxCalls ?? 10000;
  if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 10000)
    throw new Error("invalid replay limit");
  const report = {
    schemaVersion: 1,
    versions: { baseline: manifest.baselineVersion, proposed: manifest.proposedVersion },
    counting:
      "physical assistant tool calls; duplicate IDs excluded per source; primary family is first recognized family; family totals do not double count",
    historicalContext:
      "Header cwd is session-level provenance only. No current filesystem/environment/executables are consulted for historical targets. No command executes.",
    baselineContext: manifest.baselineContextProvenance || "unavailable",
    selectedSources: manifest.sources.length,
    openedSources: 0,
    bytesRead: 0,
    calls: 0,
    headerCwdPresent: 0,
    exclusions: {} as Record<string, number>,
    partitions: { sample: bucket(), holdout: bucket() },
    families: {} as Record<string, Bucket>,
    matrix: {} as Record<string, number>,
    reasons: {} as Record<string, number>,
    disagreementDisposition:
      "Unadjudicated compatibility differences, not measured false positives/negatives or evidence of historical safety.",
  };
  for (const [sourceIndex, source] of manifest.sources.entries()) {
    if (report.calls >= maxCalls || report.bytesRead >= 64 * 1024 * 1024) {
      increment(report.exclusions, "global-cap");
      break;
    }
    let stream: ReturnType<typeof createReadStream>;
    try {
      const path = join(manifest.sourceRoot, source.file);
      const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      if (!fstatSync(fd).isFile()) {
        closeSync(fd);
        throw new Error("not a regular transcript");
      }
      stream = createReadStream(path, {
        fd,
        autoClose: true,
        highWaterMark: 65536,
        ...(source.byteLimit ? { end: source.byteLimit - 1 } : {}),
      });
      report.openedSources++;
    } catch {
      increment(report.exclusions, "source-unreadable");
      continue;
    }
    const seen = new Set<string>();
    let pending = "";
    let dropping = false;
    let fileBytes = 0;
    let physicalLine = 0;
    const sourceHash = createHash("sha256");
    let headerSeen = false;
    let capped = false;
    const decoder = new StringDecoder("utf8");
    async function line(text: string, final = false) {
      if (!text.trim()) return;
      let entry;
      try {
        entry = JSON.parse(text);
      } catch {
        increment(report.exclusions, final ? "truncated-final-line" : "malformed-line");
        return;
      }
      if (entry?.type === "session" && !headerSeen) {
        headerSeen = true;
        if (typeof entry.cwd === "string") report.headerCwdPresent++;
        return;
      }
      if (
        entry?.type !== "message" ||
        entry.message?.role !== "assistant" ||
        !Array.isArray(entry.message.content)
      )
        return;
      for (const raw of entry.message.content) {
        if (!["toolCall", "tool_use", "tool-call"].includes(raw?.type)) continue;
        const call = {
          id:
            raw.id !== undefined
              ? raw.id
              : raw.toolCallId !== undefined
                ? raw.toolCallId
                : raw.tool_use_id,
          name:
            raw.name !== undefined
              ? raw.name
              : raw.toolName !== undefined
                ? raw.toolName
                : raw.tool_name,
          arguments: raw.arguments !== undefined ? raw.arguments : raw.input,
        };
        if (!filesystemTools.has(call.name)) {
          increment(report.exclusions, "tool-outside-scope");
          continue;
        }
        if (report.calls >= maxCalls) {
          increment(report.exclusions, "call-cap");
          return;
        }
        if (typeof call.id !== "string" || !call.id || call.id.length > 512) {
          increment(report.exclusions, "missing-call-identity");
          continue;
        }
        if (seen.has(call.id)) {
          increment(report.exclusions, "duplicate-call");
          continue;
        }
        seen.add(call.id);
        if (
          !call.arguments ||
          typeof call.arguments !== "object" ||
          Array.isArray(call.arguments)
        ) {
          increment(report.exclusions, "malformed-arguments");
          continue;
        }
        let proposed: GuardDecision;
        if (call.name === "bash" && typeof call.arguments.command === "string")
          proposed = await classifyBash(call.arguments.command, undefined, parserRoot);
        else
          proposed = decision(
            "unknown",
            "historical-context-missing",
            [call.name],
            true,
            "missing",
          );
        const legacy = manifest.baselineRoots
          ? decideToolCall(call.name, call.arguments, manifest.baselineRoots).action
          : "unreplayable";
        const family =
          proposed.commandFamilies[0] || (call.name === "bash" ? "compound-or-other" : call.name);
        const familyBucket = (report.families[family] ||= bucket());
        for (const target of [familyBucket, report.partitions[source.partition]]) {
          target.calls++;
          target.syntaxSupported += Number(proposed.syntaxSupported);
          target.contextUnresolved += Number(proposed.contextCompleteness !== "complete");
          increment(target.outcomes, proposed.outcome);
        }
        report.calls++;
        increment(report.matrix, `${legacy}:${proposed.outcome}`);
        increment(report.reasons, proposed.reasonCode);
        localCorrelation?.({
          kind: "call",
          sourceIndex,
          physicalLine,
          callId: call.id,
          family,
          legacy,
          outcome: proposed.outcome,
          reasonCode: proposed.reasonCode,
        });
      }
    }
    try {
      for await (const chunk of stream) {
        fileBytes += chunk.length;
        sourceHash.update(chunk as Buffer);
        report.bytesRead += chunk.length;
        if (fileBytes > 8 * 1024 * 1024 || report.bytesRead > 64 * 1024 * 1024) {
          increment(report.exclusions, "byte-cap");
          capped = true;
          break;
        }
        pending += decoder.write(chunk as Buffer);
        let newline;
        while ((newline = pending.indexOf("\n")) >= 0) {
          physicalLine++;
          const text = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (dropping || Buffer.byteLength(text) > 512 * 1024) {
            if (!dropping) increment(report.exclusions, "oversize-line");
            dropping = false;
          } else await line(text);
          if (report.calls >= maxCalls) break;
        }
        if (report.calls >= maxCalls) break;
        if (Buffer.byteLength(pending) > 512 * 1024) {
          if (!dropping) increment(report.exclusions, "oversize-line");
          dropping = true;
          pending = "";
        }
      }
      if (!capped && report.calls < maxCalls && !dropping && pending) {
        physicalLine++;
        await line(pending + decoder.end(), true);
      }
      if (source.byteLimit && !capped && report.calls < maxCalls && fileBytes < source.byteLimit)
        increment(report.exclusions, "source-prefix-short");
    } catch {
      increment(report.exclusions, "source-unreadable");
    } finally {
      stream.destroy();
      localCorrelation?.({
        kind: "source-read-prefix",
        sourceIndex,
        readBytes: fileBytes,
        sha256: sourceHash.digest("hex"),
        complete: !capped && report.calls < maxCalls,
      });
    }
  }
  for (const target of [...Object.values(report.families), ...Object.values(report.partitions)]) {
    for (const outcome of ["permitted", "forbidden", "unknown"])
      target.rates[outcome] = target.calls ? (target.outcomes[outcome] || 0) / target.calls : 0;
    target.rates.syntaxSupported = target.calls ? target.syntaxSupported / target.calls : 0;
    target.rates.contextUnresolved = target.calls ? target.contextUnresolved / target.calls : 0;
  }
  return report;
}

export type BlockedCallIndexEntry = { session: string; timestamp: string; tool: string };
/** Frozen result-index replay: only indexed blocked calls are classified; bodies never leave memory. */
export async function replayBlockedCalls(
  index: BlockedCallIndexEntry[],
  context: {
    sourceRoot: string;
    roots: AllowedRoots;
    cwd: string;
    baselineVersion: string;
    proposedVersion: string;
  },
  parserRoot: string,
  correlate?: (record: Record<string, string | number>) => void,
) {
  if (
    !isAbsolute(context.sourceRoot) ||
    !isAbsolute(context.cwd) ||
    !context.roots.home ||
    !isAbsolute(context.roots.home) ||
    !index.length ||
    index.length > 10000 ||
    index.some(
      (row) =>
        basename(row.session) !== row.session ||
        !row.session.endsWith(".jsonl") ||
        typeof row.timestamp !== "string" ||
        !filesystemTools.has(row.tool),
    )
  )
    throw new Error("invalid blocked-call index");
  const sources = new Map<string, Array<BlockedCallIndexEntry & { index: number }>>();
  index.forEach((row, i) => {
    if (!sources.has(row.session)) sources.set(row.session, []);
    sources.get(row.session)!.push({ ...row, index: i });
  });
  if (sources.size > 512) throw new Error("indexed source cap");
  const report = {
    schemaVersion: 1,
    versions: { baseline: context.baselineVersion, proposed: context.proposedVersion },
    counting:
      "indexed physical blocked results, matched to in-memory assistant calls; no history executes",
    context:
      "declared reconstruction, not contemporaneous; no current target filesystem observation",
    indexed: index.length,
    sources: sources.size,
    bytes: 0,
    matched: 0,
    exclusions: {} as Record<string, number>,
    categories: {} as Record<string, Record<string, number>>,
    matrix: {} as Record<string, number>,
    reasons: {} as Record<string, number>,
    remainingBlocks: [] as Array<{
      index: number;
      category: string;
      reasonCode: string;
      label: string;
    }>,
    latencyMs: { first: 0, warmMedian: 0, warmP95: 0, maximum: 0 },
  };
  const elapsed: number[] = [],
    matched = new Set<number>();
  for (const [file, rows] of sources) {
    const fd = openSync(
      join(context.sourceRoot, file),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > 128 * 1024 * 1024 ||
      report.bytes + stat.size > 3 * 1024 ** 3
    ) {
      closeSync(fd);
      throw new Error("indexed byte cap");
    }
    report.bytes += stat.size;
    const targets = new Map<string, typeof rows>();
    for (const row of rows) {
      if (!targets.has(row.timestamp)) targets.set(row.timestamp, []);
      targets.get(row.timestamp)!.push(row);
    }
    const calls = new Map<string, { name: string; arguments: Record<string, unknown> }>();
    const stream = createReadStream(join(context.sourceRoot, file), {
      fd,
      autoClose: true,
      end: stat.size - 1,
    });
    try {
      for await (const text of createInterface({ input: stream, crlfDelay: Infinity })) {
        if (Buffer.byteLength(text) > 512 * 1024) {
          increment(report.exclusions, "oversize-line");
          continue;
        }
        let record;
        try {
          record = JSON.parse(text);
        } catch {
          increment(report.exclusions, "malformed-line");
          continue;
        }
        const msg = record.message;
        if (msg?.role === "assistant" && Array.isArray(msg.content)) {
          for (const call of msg.content)
            if (call.type === "toolCall" && typeof call.id === "string") calls.set(call.id, call);
          if (calls.size > 10000) throw new Error("pending-call cap");
        }
        if (msg?.role !== "toolResult") continue;
        const call = calls.get(msg.toolCallId);
        calls.delete(msg.toolCallId);
        const body = (msg.content || []).map((part: { text?: string }) => part.text || "").join("");
        if (!body.startsWith("Blocked by Pivan tool boundary")) continue;
        const row = targets.get(record.timestamp)?.shift();
        if (!row || matched.has(row.index)) continue;
        if (!call || call.name !== row.tool) {
          increment(report.exclusions, "indexed-call-unmatched");
          continue;
        }
        const command = String(call.arguments?.command || call.arguments?.path || "");
        const root = body.match(/privacy root \((.*?)\)\. Retry/)?.[1] || "";
        const category = intakeCategory(command, root);
        const started = performance.now();
        const proposed = await decideBaselineTool(
          call.name,
          call.arguments,
          { home: context.roots.home, cwd: context.cwd, observeFilesystem: false },
          parserRoot,
        );
        const ms = performance.now() - started;
        elapsed.push(ms);
        const legacy = decideToolCall(call.name, call.arguments, context.roots);
        matched.add(row.index);
        report.matched++;
        const counts = (report.categories[category] ||= {});
        increment(counts, proposed.action);
        increment(report.matrix, `${legacy.action}:${proposed.action}`);
        const reasonCode = proposed.action === "block" ? proposed.reasonCode : "allowed";
        increment(report.reasons, reasonCode);
        if (proposed.action === "block")
          report.remainingBlocks.push({
            index: row.index,
            category,
            reasonCode,
            label: proposed.matchedRoot,
          });
        correlate?.({
          index: row.index,
          category,
          baseline: legacy.action,
          proposed: proposed.action,
          reasonCode,
        });
      }
    } finally {
      stream.destroy();
    }
  }
  report.exclusions.unmatched = index.length - report.matched;
  const warm = elapsed.slice(1).sort((a, b) => a - b);
  report.latencyMs = {
    first: elapsed[0] || 0,
    warmMedian: warm[Math.floor(warm.length / 2)] || 0,
    warmP95: warm[Math.ceil(warm.length * 0.95) - 1] || 0,
    maximum: Math.max(0, ...elapsed),
  };
  return report;
}
function intakeCategory(command: string, root: string): string {
  if (command.includes("harness-skills/") && root.endsWith("Application Support")) return "A";
  if (
    /com\.pivan\.app\/(task-created-receipts|task-start-channels|pi-rpc-shell-contexts|session-timing|workspace\.json|artifact-backup|storage-usage|response-measure)/.test(
      command,
    )
  )
    return "B";
  if (
    /com\.pivan\.app\/(repositories|worktrees)/.test(command) ||
    command.includes("PIVAN_REPOSITORIES_ROOT:-")
  )
    return "C";
  if (
    /Application Support\/com\.(?!pivan)/.test(command) ||
    (command.includes("Path.home()") && command.includes("Application Support/com."))
  )
    return "E";
  if (
    /\b(find|rg|grep|du|ls)\b[^\n;|&]*\s(\/|~\/Library\/Logs|~\/Downloads)/.test(command) &&
    ["/", "~"].includes(root)
  )
    return "F";
  return "D";
}
