import { isExternalUrl, resolveMarkdownPath } from "../../../parsers/path-helpers";

export type MarkdownLinkTarget =
  | { type: "external"; href: string }
  | { type: "workspace"; path: string }
  | { type: "ignore" }
  | { type: "unsupported"; href: string };

function hasExplicitUnsupportedProtocol(href: string) {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:\/\//i.test(href) && !/^file:\/\//i.test(href)
  );
}

function workspacePathFromFileUrl(href: string) {
  try {
    const url = new URL(href);
    return url.protocol === "file:" ? decodeURIComponent(url.pathname) : null;
  } catch {
    return null;
  }
}

export function resolveMarkdownLinkTarget(
  baseFilePath: string,
  rawHref: string | undefined,
): MarkdownLinkTarget {
  const href = rawHref?.trim();
  if (!href || href.startsWith("#")) return { type: "ignore" };

  if (isExternalUrl(href)) return { type: "external", href };
  if (hasExplicitUnsupportedProtocol(href)) return { type: "unsupported", href };

  const path = href.startsWith("file://")
    ? workspacePathFromFileUrl(href)
    : resolveMarkdownPath(baseFilePath, href);
  if (!path || path.startsWith("#")) return { type: "ignore" };
  return { type: "workspace", path };
}
