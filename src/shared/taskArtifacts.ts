export type EpicBriefArtifact = {
  path: string;
  read?: { content: string | null; error: string | null };
};

export type ParsedChecklistItem = {
  text: string;
  checked: boolean | null;
  cancelled?: boolean;
  children: ParsedChecklistItem[];
  sourceIndex?: number;
  kind?: "item" | "group";
};

export type ParsedChecklistSection = {
  heading: string;
  body: string;
};

export type ParsedChecklistDocument = {
  intro: string;
  sections: ParsedChecklistSection[];
  phases: ParsedChecklistItem[];
  outputs: ParsedChecklistItem[];
  narrativeSections: ParsedChecklistSection[];
  hasStructuredSurface: boolean;
};

export type ParsedTraceEntry = {
  heading: string;
  body: string;
  sourceIndex: number;
};

export type ParsedTraceDocument = {
  intro: string;
  entries: ParsedTraceEntry[];
  hasStructuredSurface: boolean;
};
