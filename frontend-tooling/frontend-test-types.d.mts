export const testRoot: string;
export const manifestPath: string;
export const testTypes: string[];
export const nonRenderingTypes: string[];
export const nodeTypes: string[];
export const testGlobs: string[];
export const nodeTypeGlobs: string[];
export function isTestFile(file: string): boolean;
export function testType(file: string): { name: string; type: string; extension: string } | null;
