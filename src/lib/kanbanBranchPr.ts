import type { GitRepoStatus, KanbanMetadata, MultiRepoGitStatus } from "../types";

export type KanbanBranchPrSnapshot = {
  repoLabel: string;
  baseBranch: string;
  featureBranch: string;
  prLabel: string;
  prHref: string | null;
  prNumberLabel: string;
  prStateLabel: string;
  prCiLabel: string;
  prTaskLinkLabel: string;
  dirtyStateLabel: string;
  dirtyTone: "clean" | "dirty" | "unknown";
  dirtyFileCount: number | null;
  matchedRootLabel: string | null;
  matchedRootKindLabel: string | null;
  branchLabel: string | null;
  upstreamLabel: string | null;
  aheadBehindLabel: string | null;
  targetConfidenceLabel: string;
  approvalBoundaryLabel: string;
};

function normalize(value: string | null | undefined) {
  return (value ?? "").trim();
}

function normalizeComparable(value: string | null | undefined) {
  return normalize(value).toLowerCase();
}

function normalizedRepoNames(metadata: KanbanMetadata | null) {
  return (metadata?.repos ?? []).map(normalizeComparable).filter(Boolean);
}

function metadataFeatureBranch(metadata: KanbanMetadata | null) {
  const value = normalize(metadata?.featureBranch);
  if (!value || value.toLowerCase() === "none" || value.toLowerCase() === "pending") return "";
  return value;
}

function normalizedMetadataValue(value: string | null | undefined) {
  const normalized = normalize(value);
  if (!normalized || normalized.toLowerCase() === "none") return "";
  return normalized;
}

function metadataPr(metadata: KanbanMetadata | null) {
  return normalizedMetadataValue(metadata?.prUrl) || normalizedMetadataValue(metadata?.pr);
}

function metadataPrNumber(metadata: KanbanMetadata | null, prValue: string) {
  const explicit = normalizedMetadataValue(metadata?.prNumber);
  if (explicit) return explicit.startsWith("#") ? explicit : `#${explicit}`;
  const match = /(?:pull\/|#)(\d+)\b/.exec(prValue);
  return match ? `#${match[1]}` : "";
}

function metadataPrState(metadata: KanbanMetadata | null) {
  return normalizedMetadataValue(metadata?.prState);
}

function metadataPrCi(metadata: KanbanMetadata | null) {
  return normalizedMetadataValue(metadata?.prCi);
}

function metadataPrTaskLink(metadata: KanbanMetadata | null) {
  return normalizedMetadataValue(metadata?.prTaskLink);
}

function firstRecordedRepo(metadata: KanbanMetadata | null) {
  return normalize(metadata?.repos?.[0]) || "—";
}

function isPrUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

function prState(value: string, explicitState: string, explicitCi: string) {
  if (!value) return { label: "No PR recorded", href: null };
  if (value.toLowerCase() === "pending") return { label: "PR pending", href: null };
  const stateParts = [explicitState, explicitCi ? `CI ${explicitCi}` : null].filter(
    (part): part is string => Boolean(part),
  );
  const label = stateParts.length > 0 ? `PR recorded · ${stateParts.join(" · ")}` : "PR recorded";
  if (isPrUrl(value)) return { label, href: value };
  if (/^#\d+/.test(value)) return { label, href: null };
  return {
    label:
      stateParts.length > 0
        ? `PR metadata recorded · ${stateParts.join(" · ")}`
        : "PR metadata recorded",
    href: null,
  };
}

function repoMatches(status: GitRepoStatus, repoNames: string[]) {
  if (repoNames.length === 0) return false;
  const candidates = [status.repoName, status.displayName].map(normalizeComparable);
  return repoNames.some((repoName) => candidates.includes(repoName));
}

function scoreStatus(status: GitRepoStatus, repoNames: string[], featureBranch: string) {
  if (!repoMatches(status, repoNames)) return -1;
  let score = 10;
  if (status.rootKind === "feature-worktree") score += 20;
  if (status.rootKind === "canonical-clone") score += 10;
  if (status.rootKind === "harness-control") score += 5;
  const branch = normalizeComparable(status.branch);
  const worktreeName = normalizeComparable(status.worktreeName);
  const feature = normalizeComparable(featureBranch);
  if (feature && (branch === feature || worktreeName === feature)) score += 50;
  if (feature && branch && branch !== feature && worktreeName !== feature) score -= 15;
  return score;
}

function findBestKanbanGitStatus(
  metadata: KanbanMetadata | null,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
) {
  const statuses = allReposGitStatus ?? [];
  const repoNames = normalizedRepoNames(metadata);
  const featureBranch = metadataFeatureBranch(metadata);
  let best: { status: GitRepoStatus; score: number } | null = null;

  for (const status of statuses) {
    const score = scoreStatus(status, repoNames, featureBranch);
    if (score < 0) continue;
    if (!best || score > best.score) best = { status, score };
  }

  return best ? best.status : null;
}

function formatAheadBehind(status: GitRepoStatus | null) {
  if (!status) return null;
  const parts: string[] = [];
  if (status.aheadBy && status.aheadBy > 0) parts.push(`ahead ${status.aheadBy}`);
  if (status.behindBy && status.behindBy > 0) parts.push(`behind ${status.behindBy}`);
  return parts.length > 0 ? parts.join(" · ") : "up to date with upstream";
}

function confidenceLabel(metadata: KanbanMetadata | null, status: GitRepoStatus | null) {
  const repo = firstRecordedRepo(metadata);
  const feature = metadataFeatureBranch(metadata);
  if (!status) {
    return feature
      ? `No dirty git root matched ${repo}/${feature}; branch state is manual or clean but unconfirmed.`
      : `No dirty git root matched ${repo}; branch state is manual or clean but unconfirmed.`;
  }
  if (feature && (status.branch === feature || status.worktreeName === feature)) {
    return `Matched recorded feature branch in ${status.rootKindLabel}.`;
  }
  if (feature) {
    return `Matched repo ${status.displayName}, but current branch differs from recorded feature branch ${feature}.`;
  }
  return `Matched repo ${status.displayName}; no feature branch recorded in kanban.json.`;
}

export function buildKanbanBranchPrSnapshot(
  metadata: KanbanMetadata | null,
  allReposGitStatus: MultiRepoGitStatus | null | undefined,
): KanbanBranchPrSnapshot {
  const status = findBestKanbanGitStatus(metadata, allReposGitStatus);
  const pr = metadataPr(metadata);
  const prNumber = metadataPrNumber(metadata, pr);
  const prStateValue = metadataPrState(metadata);
  const prCi = metadataPrCi(metadata);
  const taskLink = metadataPrTaskLink(metadata);
  const prInfo = prState(pr, prStateValue, prCi);
  const dirtyFileCount = status?.files.length ?? null;
  const dirtyTone = status ? "dirty" : "unknown";
  const dirtyStateLabel = status
    ? `${status.files.length} dirty ${status.files.length === 1 ? "file" : "files"}`
    : "No dirty root matched in current scan";

  return {
    repoLabel: firstRecordedRepo(metadata),
    baseBranch: normalize(metadata?.baseBranch) || "—",
    featureBranch: metadataFeatureBranch(metadata) || "—",
    prLabel: pr || "—",
    prHref: prInfo.href,
    prNumberLabel: prNumber || "—",
    prStateLabel: prInfo.label,
    prCiLabel: prCi || "—",
    prTaskLinkLabel: taskLink || "—",
    dirtyStateLabel,
    dirtyTone,
    dirtyFileCount,
    matchedRootLabel: status?.displayName ?? null,
    matchedRootKindLabel: status?.rootKindLabel ?? null,
    branchLabel: status?.branch ?? null,
    upstreamLabel: status?.upstream ?? null,
    aheadBehindLabel: formatAheadBehind(status),
    targetConfidenceLabel: confidenceLabel(metadata, status),
    approvalBoundaryLabel:
      "Read-only: push, merge, deploy, and bypass actions require explicit operator approval.",
  };
}
