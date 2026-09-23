type NetworkFailureKind = "dns" | "timeout" | "unreachable" | "refused" | "ssh" | "github-cli";

export interface NetworkFailureClassification {
  kind: NetworkFailureKind;
  dependency: "github" | "git" | "github-cli" | "network";
  summary: string;
}

const NON_NETWORK_PATTERNS = [
  /authentication/i,
  /authenticate/i,
  /not authenticated/i,
  /not logged/i,
  /auth login/i,
  /permission denied/i,
  /publickey/i,
  /repository not found/i,
  /not found/i,
  /gh\) is not installed/i,
  /git sync lock/i,
  /index\.lock/i,
  /unpushed commit/i,
  /dirty files/i,
  /merge conflict/i,
  /conflict/i,
  /protected branch/i,
];

const NETWORK_PATTERNS: Array<{ kind: NetworkFailureKind; pattern: RegExp }> = [
  {
    kind: "dns",
    pattern:
      /could not resolve (host|hostname)|no such host|temporary failure in name resolution|lookup [^\s]+: no such host/i,
  },
  {
    kind: "timeout",
    pattern:
      /connection timed out|operation timed out|i\/o timeout|request timeout|context deadline exceeded|timed out/i,
  },
  {
    kind: "unreachable",
    pattern: /network is unreachable|no route to host|host is down|network unreachable/i,
  },
  { kind: "refused", pattern: /connection refused|failed to connect/i },
  {
    kind: "ssh",
    pattern: /ssh: connect to host [^\s]+ port \d+|could not read from remote repository/i,
  },
  {
    kind: "github-cli",
    pattern: /api\.github\.com|github\.com\/graphql|gh (pr view|run list) failed/i,
  },
];

function cleanSummary(message: string): string {
  return message.replace(/\s+/g, " ").trim().slice(0, 220);
}

function inferDependency(
  message: string,
  kind: NetworkFailureKind,
): NetworkFailureClassification["dependency"] {
  const lower = message.toLowerCase();
  if (lower.includes("gh ") || lower.includes("api.github.com") || lower.includes("graphql")) {
    return "github-cli";
  }
  if (lower.includes("git") || lower.includes("ssh") || lower.includes("remote repository")) {
    return "git";
  }
  if (lower.includes("github.com")) return "github";
  return kind === "github-cli" ? "github-cli" : "network";
}

export function classifyNetworkFailure(error: unknown): NetworkFailureClassification | null {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const trimmed = message.trim();
  if (!trimmed) return null;
  if (NON_NETWORK_PATTERNS.some((pattern) => pattern.test(trimmed))) return null;

  const match = NETWORK_PATTERNS.find(({ pattern }) => pattern.test(trimmed));
  if (!match) return null;

  return {
    kind: match.kind,
    dependency: inferDependency(trimmed, match.kind),
    summary: cleanSummary(trimmed),
  };
}
