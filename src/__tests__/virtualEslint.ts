import { createRequire } from "node:module";
import { resolve } from "node:path";
import { ESLint, type Linter } from "eslint";

export function createVirtualPathEslint() {
  const requireConfig = createRequire(resolve("package.json"));
  const { default: config }: { default: Linter.Config[] } = requireConfig("./eslint.config.mjs");
  return new ESLint({
    overrideConfigFile: true,
    overrideConfig: config.filter((entry) => entry.name !== "frontend-production/typed"),
  });
}
