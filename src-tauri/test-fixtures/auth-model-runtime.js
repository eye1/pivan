import { readFileSync, writeFileSync } from "node:fs";
import { Interface } from "node:readline";

if (process.env.PIVAN_TEST_AUTH_READER_READY === "1" && process.argv.includes("--live-auth")) {
  const once = Interface.prototype.once;
  let sequence = 0;
  Interface.prototype.once = function (event, listener) {
    const result = once.call(this, event, listener);
    if (event === "line" && this.input === process.stdin) {
      process.stdout.write(`${JSON.stringify({ kind: "event", event: { type: "fixture_reader_ready", sequence: ++sequence } })}\n`);
    }
    return result;
  };
}

const store = new URL("./credentials.json", import.meta.url);
const config = new URL("./models.json", import.meta.url);
const read = () => JSON.parse(readFileSync(store, "utf8"));
const provider = {
  id: "synthetic", name: "Synthetic Provider",
  auth: { oauth: { loginLabel: "Synthetic account" }, apiKey: { name: "Synthetic key", login: true } },
};
export class ModelRuntime {
  static async create(options) {
    if (options.allowModelNetwork !== false) throw new Error("Network must be disabled");
    return new ModelRuntime();
  }
  async listCredentials() { return Object.keys(read()).map(providerId => ({ providerId })); }
  getProviders() { return [provider]; }
  getProvider(id) { return id === provider.id ? provider : undefined; }
  getProviderAuthStatus(id) {
    const stored = Boolean(read()[id]);
    const ambient = JSON.parse(readFileSync(config, "utf8")).ambient;
    return { configured: stored || ambient, source: stored ? "saved" : ambient ? "environment" : "" };
  }
  isUsingOAuth() { return false; }
  async refresh() { throw new Error("Synthetic refresh failure is intentionally tolerated"); }
  async login(id, method, { prompt, notify }) {
    if (method === "oauth") {
      notify({ type: "auth", url: "https://fixture.invalid/auth?state=" + "s".repeat(64), instructions: "Fixture only" });
      const code = await prompt({ type: "manual_code", message: "Enter fixture code" });
      if (code !== "fixture-code") throw new Error("Wrong fixture code");
      const choice = await prompt({ options: [{ id: "yes", label: "Continue" }], message: "Choose fixture account" });
      if (choice !== "yes") throw new Error("Wrong fixture selection");
      const text = await prompt({ type: "text", message: "Fixture label" });
      if (text !== "fixture-label") throw new Error("Wrong fixture label");
    }
    const secret = await prompt({ type: "secret", message: "Enter synthetic secret" });
    if (secret !== "synthetic-secret-012345678901234567890") throw new Error("Rejected " + secret);
    const credentials = read();
    credentials[id] = secret;
    writeFileSync(store, JSON.stringify(credentials));
  }
  async logout(id) {
    const credentials = read();
    delete credentials[id];
    writeFileSync(store, JSON.stringify(credentials));
  }
}
