import { resolve } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it.each([false, true])(
  "includes every frontend test in TypeScript with case-sensitive filenames = %s",
  (useCaseSensitiveFileNames) => {
    const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
    expect(config.error).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      { ...ts.sys, useCaseSensitiveFileNames },
      process.cwd(),
    );
    expect(parsed.errors).toEqual([]);

    // TypeScript prioritizes .ts over .tsx for equal stems. Case-folded names
    // can therefore hide a component suite locally while Linux still checks it.
    const testFiles = ts.sys.readDirectory(resolve("src"), [".ts", ".tsx"], undefined, [
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.spec.ts",
      "**/*.spec.tsx",
    ]);
    expect(testFiles.length).toBeGreaterThan(0);
    const roots = new Set(parsed.fileNames.map((file) => resolve(file)));
    expect(testFiles.filter((file) => !roots.has(resolve(file)))).toEqual([]);
  },
);
