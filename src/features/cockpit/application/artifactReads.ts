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
  session: (sessionId: number) => { taskPath: string | null; artifacts: CockpitArtifacts } | null;
  resolveTaskPath: (taskPath: string) => string | null;
  readFile: (path: string) => Promise<string>;
  publish: (sessionId: number, artifacts: CockpitArtifacts) => void;
}

const artifactNames = ["checklist", "trace", "friction", "plan", "techSpec"] as const;

/** One owner for read ordering. Separate load/refresh generations intentionally
 * preserve existing semantics; this is publication rejection, not IO cancellation. */
export function createCockpitArtifactReads() {
  const loads = new Map<number, number>();
  const refreshes = new Map<number, number>();
  return {
    async load(sessionId: number, ports: ArtifactReadCapabilities): Promise<void> {
      const generation = (loads.get(sessionId) ?? 0) + 1;
      loads.set(sessionId, generation);
      const taskPath = ports.session(sessionId)?.taskPath;
      if (!taskPath) return;
      const path = ports.resolveTaskPath(taskPath);
      if (!path) return;
      const root = path.endsWith("/") ? path : `${path}/`;
      const checklistPath = `${root}checklist.md`;
      const tracePath = `${root}trace.md`;
      const frictionPath = `${root}friction.md`;
      const planPath = `${root}plan.md`;
      const techSpecPath = `${root}tech-spec.md`;
      const [checklistContent, traceContent, frictionContent, planContent, techSpecContent] =
        await Promise.all([
          ports.readFile(checklistPath).catch(() => ""),
          ports.readFile(tracePath).catch(() => null),
          ports.readFile(frictionPath).catch(() => null),
          ports.readFile(planPath).catch(() => null),
          ports.readFile(techSpecPath).catch(() => null),
        ]);
      const current = ports.session(sessionId);
      if (loads.get(sessionId) !== generation || !current || current.taskPath !== taskPath) return;
      ports.publish(sessionId, {
        checklistPath,
        checklistContent,
        tracePath,
        traceContent,
        frictionPath,
        frictionContent,
        planPath,
        planContent,
        techSpecPath,
        techSpecContent,
      });
    },
    async refresh(
      sessionId: number,
      filePaths: string[],
      ports: ArtifactReadCapabilities,
    ): Promise<void> {
      const session = ports.session(sessionId);
      if (!session) return;
      const generation = (refreshes.get(sessionId) ?? 0) + 1;
      refreshes.set(sessionId, generation);
      const artifacts = session.artifacts;
      const touched = new Set(filePaths);
      const hit = (path: string | null) => Boolean(path && touched.has(path));
      if (!artifactNames.some((name) => hit(artifacts[`${name}Path`]))) return;
      const read = (path: string | null, previous: string | null, fallback = previous) =>
        path && hit(path) ? ports.readFile(path).catch(() => fallback) : Promise.resolve(previous);
      const [checklistContent, traceContent, frictionContent, planContent, techSpecContent] =
        await Promise.all([
          read(artifacts.checklistPath, artifacts.checklistContent),
          read(artifacts.tracePath, artifacts.traceContent),
          read(artifacts.frictionPath, artifacts.frictionContent),
          read(artifacts.planPath, artifacts.planContent),
          read(artifacts.techSpecPath, artifacts.techSpecContent, null),
        ]);
      const current = ports.session(sessionId);
      if (
        refreshes.get(sessionId) !== generation ||
        !current ||
        artifactNames.some((name) => current.artifacts[`${name}Path`] !== artifacts[`${name}Path`])
      )
        return;
      ports.publish(sessionId, {
        ...artifacts,
        checklistContent: checklistContent!,
        traceContent,
        frictionContent,
        planContent,
        techSpecContent,
      });
    },
  };
}
