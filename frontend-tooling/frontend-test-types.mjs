export const testRoot = "src/__tests__/";
export const manifestPath = "frontend-tooling/frontend-test-types.json";
export const testTypes = ["rules", "flow", "journey", "ui", "repo"];
export const nonRenderingTypes = ["rules", "flow", "repo"];
export const nodeTypes = nonRenderingTypes;

export const testGlobs = [`${testRoot}**/*.test.ts`, `${testRoot}**/*.test.tsx`];
export const nodeTypeGlobs = nodeTypes.map((type) => `${testRoot}**/*.${type}.test.ts`);
export const isTestFile = (file) => /\.test\.tsx?$/.test(file);

const typedName = new RegExp(`(?:^|/)([^/]+)\\.(${testTypes.join("|")})\\.test\\.(tsx?)$`);

export function testType(file) {
  const match = typedName.exec(file);
  return match && { name: match[1], type: match[2], extension: match[3] };
}
