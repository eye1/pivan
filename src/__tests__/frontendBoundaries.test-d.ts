declare module "*frontend-tooling/frontend-boundaries.mjs" {
  type Owners = Record<string, { files: string[] }>;

  export function createOwnerLookup(owners: Owners): (file: string) => string | undefined;
  export function productionFiles(directory: string): string[];
  export function createOwnership(owners: Owners, files: string[]): Map<string, string>;
}
