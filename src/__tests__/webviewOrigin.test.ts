import { describe, expect, it } from "vitest";
import { getWebviewOriginIdentity } from "../lib/webviewOrigin";

function identity(url: string) {
  const parsed = new URL(url);
  return getWebviewOriginIdentity({
    href: parsed.href,
    origin: parsed.origin,
    protocol: parsed.protocol,
    hostname: parsed.hostname,
  });
}

describe("getWebviewOriginIdentity", () => {
  it("recognizes the supported production custom protocol", () => {
    const result = identity("pivan://localhost");

    expect(result).toMatchObject({
      mode: "production",
      protocol: "pivan:",
      hostname: "localhost",
      pivanIdentifiable: true,
    });
  });

  it("recognizes the branded loopback development host with any isolated port", () => {
    const result = identity("http://pivan.localhost:15559/task");

    expect(result).toMatchObject({
      mode: "development",
      origin: "http://pivan.localhost:15559",
      pivanIdentifiable: true,
    });
  });

  it.each(["tauri://localhost", "http://localhost:1420", "https://example.com"])(
    "rejects a generic or remote origin: %s",
    (url) => {
      expect(identity(url)).toMatchObject({
        mode: "unexpected",
        pivanIdentifiable: false,
      });
    },
  );
});
