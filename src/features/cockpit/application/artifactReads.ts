import type { EpicBriefArtifact } from "../../../shared/taskArtifacts";

interface CockpitArtifacts {
  brief?: EpicBriefArtifact;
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
  reviewPath: string | null;
  reviewContent: string | null;
}

export interface ArtifactReadCapabilities {
  session: (sessionId: number) => {
    taskPath: string | null;
    rpcSessionId: string | null;
    registered: boolean;
    artifacts: CockpitArtifacts;
  } | null;
  resolveTaskPath: (taskPath: string) => string | null;
  readFile: (path: string, name: ArtifactName) => Promise<string | null>;
  publish: (sessionId: number, artifacts: CockpitArtifacts) => void;
}

const taskArtifactNames = ["checklist", "trace", "friction", "plan", "techSpec", "review"] as const;
const artifactNames = [...taskArtifactNames, "brief"] as const;
type ArtifactName = (typeof artifactNames)[number];

function artifactPath(artifacts: CockpitArtifacts, name: ArtifactName) {
  return name === "brief" ? artifacts.brief?.path : artifacts[`${name}Path`];
}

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
      for (const name of taskArtifactNames) {
        paths[`${name}Path`] = `${root}${name === "techSpec" ? "tech-spec" : name}.md`;
      }
    }
    const touched = new Set(filePaths);
    const names = (loading ? taskArtifactNames : artifactNames).filter((name) => {
      const path = artifactPath(paths, name);
      return path && (loading || touched.has(path));
    });
    if (!names.length) return;
    const tokens = pending.get(sessionId) ?? {};
    pending.set(sessionId, tokens);
    const token = Symbol();
    for (const name of names) tokens[name] = token;
    const results = await Promise.all(
      names.map(async (name) => {
        const path = artifactPath(paths, name)!;
        try {
          return { name, path, content: await ports.readFile(path, name), error: null };
        } catch (error) {
          return { name, path, content: null, error: name === "brief" ? String(error) : null };
        }
      }),
    );
    const current = ports.session(sessionId);
    if (
      !current ||
      current.taskPath !== session.taskPath ||
      current.rpcSessionId !== session.rpcSessionId ||
      current.registered !== session.registered
    )
      return;

    const next = { ...current.artifacts };
    let accepted = false;
    for (const { name, path, content, error } of results) {
      if (tokens[name] !== token || (!loading && artifactPath(current.artifacts, name) !== path))
        continue;
      accepted = true;
      if (name === "brief") {
        next.brief = { path, read: { content, error } };
        continue;
      }
      next[`${name}Path`] = path;
      const decisionLogCleared = name === "trace" && !session.taskPath;
      if (
        content !== null ||
        loading ||
        name === "techSpec" ||
        name === "review" ||
        decisionLogCleared
      ) {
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
