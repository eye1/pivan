export const SOURCES_ROOT = "pivan:sources";

/** Frontend catalog membership is a projection; native operations retain path admission. */
export interface SourceCapability {
  path: string;
  repository: string;
}
export function checkoutForPath<T extends SourceCapability>(
  catalog: readonly T[],
  path: string,
): T | undefined {
  return catalog.find((checkout) => path === checkout.path || path.startsWith(`${checkout.path}/`));
}

/** Collapsed repository/ancestor rows suspend descendant reads, without deleting expansion intent. */
export function visibleSourceCheckout(
  catalog: readonly SourceCapability[],
  expanded: readonly string[],
  path: string,
): SourceCapability | undefined {
  const checkout = checkoutForPath(catalog, path);
  if (!checkout || !expanded.includes(`pivan:repository:${checkout.repository}`)) return;
  let parent = path;
  while (parent !== checkout.path) {
    parent = parent.slice(0, parent.lastIndexOf("/"));
    if (!expanded.includes(parent)) return;
  }
  return checkout;
}
