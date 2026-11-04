import type { ContextSegmentId } from "../../../shared/contextComposition";

type Segment = { id: ContextSegmentId; percent: number };
export type ContextDisplayId = ContextSegmentId | "other";
type ContextDisplaySegment = {
  id: ContextDisplayId;
  percent: number;
  members: readonly Segment[];
};

/** Keep capacity shares unchanged; reserve negligible omitted area without rendering it. */
export function groupContextDisplay(segments: readonly Segment[]) {
  const ranked = segments
    .map((segment, index) => ({ ...segment, index }))
    .filter(({ percent }) => percent > 0)
    .sort((a, b) => b.percent - a.percent || a.index - b.index);
  const legend: ContextDisplaySegment[] = ranked.slice(0, 5).map(({ id, percent }) => ({
    id,
    percent,
    members: [{ id, percent }],
  }));
  const members = ranked.slice(5).map(({ id, percent }) => ({ id, percent }));
  const remainderTenths = members.reduce((sum, { percent }) => sum + Math.round(percent * 10), 0);
  if (remainderTenths > 1) legend.push({ id: "other", percent: remainderTenths / 10, members });
  const layout: { id: ContextDisplayId | "omitted"; percent: number }[] = legend.map(
    ({ id, percent }) => ({ id, percent }),
  );
  if (remainderTenths === 1) layout.push({ id: "omitted", percent: 0.1 });
  return { legend, layout };
}
