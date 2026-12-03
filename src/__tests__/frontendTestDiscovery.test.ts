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
    expect(parsed.options.noCheck, "A12: Remove noCheck from tsconfig.json.").not.toBe(true);

    const testFiles = ts.sys.readDirectory(resolve("src"), [".ts", ".tsx"], undefined, [
      "__tests__/**/*",
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.spec.ts",
      "**/*.spec.tsx",
    ]);
    expect(testFiles.length).toBeGreaterThan(0);
    const roots = new Set(parsed.fileNames.map((file) => resolve(file)));
    const excluded = testFiles.filter((file) => !roots.has(resolve(file)));
    expect(
      excluded.length,
      `A12: Include all frontend tests in tsconfig.json. Missing: ${excluded.slice(0, 3).join(", ")}`,
    ).toBe(0);
  },
);
