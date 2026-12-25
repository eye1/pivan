import { expect, it } from "vitest";
import fixture from "../../src-tauri/test-fixtures/frontend_recovery_tabs.json";
import { recoveryTabs } from "../shared/recoveryTabs";

it("exposes exactly the shared frontend recovery wire tokens", () => {
  const sorted = (tabs: Record<string, readonly string[]>) =>
    Object.fromEntries(Object.entries(tabs).map(([field, values]) => [field, [...values].sort()]));
  expect(sorted(recoveryTabs)).toEqual(sorted(fixture));
});
