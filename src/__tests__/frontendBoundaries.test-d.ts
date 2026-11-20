// Test-only contract for JavaScript ESLint tooling, not a browser/runtime API.
declare module "*tooling/frontend-boundaries.mjs" {
  type Owners = Record<string, { files: string[] }>;

  export function createOwnerLookup(owners: Owners): (file: string) => string | undefined;
  export function productionFiles(directory: string): string[];
  export function createOwnership(owners: Owners, files: string[]): Map<string, string>;
}
