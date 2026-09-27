interface CockpitArtifacts {
  checklistPath: string | null;
  checklistContent: string;
  tracePath: string | null;
  traceContent: string | null;
  frictionPath: string | null;
  frictionContent: string | null;
  planPath: string | null;
  planContent: string | null;
  techSpecPath: string | null;
  techSpecContent: string | null;
}

export interface ArtifactReadCapabilities {
  session: (sessionId: number) => {
    taskPath: string | null;
    rpcSessionId: string | null;
    registered: boolean;
    artifacts: CockpitArtifacts;
  } | null;
  resolveTaskPath: (taskPath: string) => string | null;
  readFile: (path: string) => Promise<string>;
  publish: (sessionId: number, artifacts: CockpitArtifacts) => void;
}

const artifactNames = ["checklist", "trace", "friction", "plan", "techSpec"] as const;
type ArtifactName = (typeof artifactNames)[number];

/** Load and refresh share per-artifact publication ordering, not IO cancellation.
 * Disjoint reads may finish independently; neither can restore a captured snapshot. */
export function createCockpitArtifactReads() {
  const pending = new Map<number, Partial<Record<ArtifactName, symbol>>>();

  async function read(
    sessionId: number,
    filePaths: string[] | null,
    ports: ArtifactReadCapabilities,
  ): Promise<void> {
    const session = ports.session(sessionId);
    if (!session) return;
    const loading = filePaths === null;
    const paths = { ...session.artifacts };
    if (loading) {
      const taskPath = session.taskPath && ports.resolveTaskPath(session.taskPath);
      if (!taskPath) return;
      const root = taskPath.endsWith("/") ? taskPath : `${taskPath}/`;
      for (const name of artifactNames) {
        paths[`${name}Path`] = `${root}${name === "techSpec" ? "tech-spec" : name}.md`;
      }
    }
    const touched = new Set(filePaths);
    const names = artifactNames.filter((name) => {
      const path = paths[`${name}Path`];
      return path && (loading || touched.has(path));
    });
    if (!names.length) return;
    const tokens = pending.get(sessionId) ?? {};
    pending.set(sessionId, tokens);
    const token = Symbol();
    for (const name of names) tokens[name] = token;
    const results = await Promise.all(
      names.map(async (name) => {
        try {
          return { name, content: await ports.readFile(paths[`${name}Path`]!) };
        } catch {
          return { name, content: null };
        }
      }),
    );
    const current = ports.session(sessionId);
    if (
      !current ||
      current.taskPath !== session.taskPath ||
      current.rpcSessionId !== session.rpcSessionId ||
      current.registered !== session.registered ||
      (!loading &&
        artifactNames.some(
          (name) => current.artifacts[`${name}Path`] !== session.artifacts[`${name}Path`],
        ))
    )
      return;

    const next = { ...current.artifacts };
    let accepted = false;
    for (const { name, content } of results) {
      if (tokens[name] !== token) continue;
      accepted = true;
      next[`${name}Path`] = paths[`${name}Path`];
      // Refresh errors keep the latest cache, not the pre-read snapshot. Tech Spec
      // deliberately clears on failure; initial load keeps its empty/null defaults.
      if (content !== null || loading || name === "techSpec") {
        Object.assign(next, { [`${name}Content`]: content ?? (name === "checklist" ? "" : null) });
      }
    }
    if (accepted) ports.publish(sessionId, next);
  }

  return {
    load: (sessionId: number, ports: ArtifactReadCapabilities) => read(sessionId, null, ports),
    refresh: (sessionId: number, filePaths: string[], ports: ArtifactReadCapabilities) =>
      read(sessionId, filePaths, ports),
  };
}
