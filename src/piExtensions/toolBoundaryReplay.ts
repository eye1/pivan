import { constants, createReadStream, openSync, fstatSync, closeSync } from "node:fs";
import { createHash } from "node:crypto";
import { isAbsolute, join, basename } from "node:path";
import { StringDecoder } from "node:string_decoder";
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
