import type { PiBriefAccess } from "../../../shared/piActivity";

export function briefAccessesInDirectory(accesses: readonly PiBriefAccess[], directory: string) {
  return accesses.filter(({ path }) => {
    if (!path.startsWith(`${directory}/`)) return false;
    return /^[^/]+\.md$/.test(path.slice(directory.length + 1));
  });
}

export function chooseEpicBrief(available: readonly PiBriefAccess[], picked: string | undefined) {
  if (picked && available.some(({ path }) => path === picked)) return picked;
  for (let index = available.length - 1; index >= 0; index--) {
    if (available[index].written) return available[index].path;
  }
  return available.at(-1)?.path ?? null;
}
