import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const liveMode = process.argv.includes('--live-auth');
let lineReader = null;
let promptCounter = 0;

async function readInitialInput() {
  if (!liveMode) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  }
  lineReader = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const line = await readProtocolLine();
  return JSON.parse(line || '{}');
}

function readProtocolLine(signal) {
  if (!lineReader) throw new Error('Auth bridge protocol is not initialized');
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      lineReader.off('line', onLine);
      lineReader.off('close', onClose);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onLine = (line) => {
      cleanup();
      resolve(line);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('Login cancelled by closed auth bridge'));
    };
    const onAbort = () => {
      cleanup();
      reject(new Error('Timed out waiting for provider authentication'));
    };
    lineReader.once('line', onLine);
    lineReader.once('close', onClose);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

const input = await readInitialInput();
const cliPath = input.cliPath;
// The pinned bundled CLI is dist/bundle/cli.js; the auth runtime is its core sibling.
const { ModelRuntime } = await import(new URL('../core/model-runtime.js', pathToFileURL(cliPath)).href);

function sanitizeText(value) {
  return String(value ?? '')
    .replace(/[A-Za-z0-9_=-]{24,}/g, '[redacted]')
    .slice(0, 2000);
}

function sanitizeUrl(value) {
  return String(value ?? '')
    .replace(/[A-Za-z0-9_=-]{48,}/g, '[redacted]')
    .slice(0, 2000);
}

function send(record) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function authStatus(runtime, providerId) {
  const status = runtime.getProviderAuthStatus(providerId);
  if (!status || typeof status !== 'object') return { configured: false, sourceLabel: undefined };
  return {
    configured: Boolean(status.configured),
    sourceLabel: sanitizeText(status.label ?? status.source ?? ''),
    type: runtime.isUsingOAuth(providerId) ? 'oauth' : 'api_key',
  };
}

function providerOption(runtime, provider, storedSet) {
  if (provider.id === 'claude-code') {
    const status = authStatus(runtime, provider.id);
    return {
      id: provider.id,
      name: 'Claude Code Subscription (Experimental)',
      methods: [],
      status: status.configured ? 'configured' : 'missing',
      sourceLabel: 'Claude Code manages login. Run claude auth login in a terminal.',
      storedCredential: false,
    };
  }
  const methods = [];
  if (provider.auth?.oauth) {
    methods.push({
      type: 'oauth',
      label: sanitizeText(provider.auth.oauth.loginLabel ?? provider.auth.oauth.name ?? 'OAuth / subscription'),
      interactive: true,
    });
  }
  if (provider.auth?.apiKey) {
    methods.push({
      type: 'api_key',
      label: sanitizeText(provider.auth.apiKey.name ?? 'API key'),
      interactive: Boolean(provider.auth.apiKey.login),
    });
  }
  const status = authStatus(runtime, provider.id);
  return {
    id: provider.id,
    name: sanitizeText(provider.name ?? provider.id),
    methods,
    status: status.configured ? 'configured' : methods.some((m) => m.interactive) ? 'missing' : 'ambient',
    sourceLabel: status.sourceLabel || undefined,
    storedCredential: storedSet.has(provider.id),
  };
}

async function createRuntime() {
  const runtime = await ModelRuntime.create({
    allowModelNetwork: false,
    modelRefreshTimeoutMs: 15_000,
  });
  if (input.claudeCodeExtension) {
    const { loadExtensions } = await import(new URL('../core/extensions/loader.js', pathToFileURL(cliPath)).href);
    const loaded = await loadExtensions([input.claudeCodeExtension], process.cwd());
    const registrations = loaded.runtime.pendingNativeProviderRegistrations;
    if (loaded.errors.length || registrations.length !== 1 || registrations[0].provider.id !== 'claude-code') {
      throw new Error('Bundled Claude Code provider unavailable');
    }
    runtime.registerNativeProvider(registrations[0].provider);
    await runtime.refresh({
      providers: ['claude-code'],
      allowNetwork: false,
      signal: AbortSignal.timeout(25_000),
    });
  }
  return runtime;
}

async function listProviders(runtime) {
  const stored = await runtime.listCredentials({ signal: AbortSignal.timeout(15_000) });
  const storedSet = new Set(stored.map((item) => item.providerId));
  return runtime
    .getProviders()
    .map((provider) => providerOption(runtime, provider, storedSet))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function normalizePromptType(prompt) {
  const raw = String(prompt?.type ?? '').toLowerCase();
  if (raw === 'secret') return 'secret';
  if (raw === 'manual_code' || raw === 'code') return 'manual_code';
  if (Array.isArray(prompt?.options)) return 'select';
  return 'text';
}

async function waitForLivePromptResponse(promptId, signal) {
  while (true) {
    const line = await readProtocolLine(signal);
    let message;
    try {
      message = JSON.parse(line || '{}');
    } catch {
      continue;
    }
    if (message?.kind === 'cancel') throw new Error('Login cancelled by user');
    if (message?.kind === 'response' && message.promptId === promptId) {
      return typeof message.value === 'string' ? message.value : '';
    }
  }
}

function safeNotifyEvent(event) {
  const safe = { ...(event ?? {}) };
  if (safe.type === 'auth' && safe.url) safe.type = 'auth_url';
  if (safe.type === 'deviceCode') safe.type = 'device_code';
  const isActionableAuthUrl = (safe.type === 'auth_url' || safe.type === 'auth') && typeof safe.url === 'string';
  if (safe.message) safe.message = sanitizeText(safe.message);
  if (safe.instructions) safe.instructions = sanitizeText(safe.instructions);
  // The auth URL is the credential handoff itself. Keep it transient and raw for the UI link;
  // summaries/logs stay URL-free, and non-auth URLs remain conservatively sanitized.
  if (safe.url && !isActionableAuthUrl) safe.url = sanitizeUrl(safe.url);
  if (safe.verificationUri) safe.verificationUri = sanitizeUrl(safe.verificationUri);
  if (safe.userCode) safe.userCode = sanitizeText(safe.userCode);
  return safe;
}

try {
  const runtime = await createRuntime();
  if (input.op === 'list') {
    send({ kind: 'result', ok: true, providers: await listProviders(runtime) });
    process.exit(0);
  }

  const provider = runtime.getProvider(input.providerId);
  if (!provider) throw new Error(`Unknown provider ${input.providerId}`);
  if (provider.id === 'claude-code') throw new Error('Claude Code owns login and logout. Run claude auth login or claude auth logout in a terminal.');

  if (input.op === 'logout') {
    await runtime.logout(provider.id, { signal: AbortSignal.timeout(15_000) });
    await runtime.refresh({ providers: [provider.id], signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
    send({
      kind: 'result',
      ok: true,
      providerId: provider.id,
      providerName: sanitizeText(provider.name ?? provider.id),
      message: `Removed saved credentials for ${sanitizeText(provider.name ?? provider.id)}. Environment variables and models.json config are unchanged.`,
      providers: await listProviders(runtime),
    });
    process.exit(0);
  }

  if (input.op === 'login') {
    const method = input.method === 'oauth' ? 'oauth' : 'api_key';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('Timed out waiting for provider authentication')), AUTH_HELPER_TIMEOUT_MS_PLACEHOLDER);
    const promptResponses = Array.isArray(input.promptResponses) ? [...input.promptResponses] : [];
    if (typeof input.secret === 'string' && input.secret.length > 0) promptResponses.unshift(input.secret);
    try {
      await runtime.login(provider.id, method, {
        signal: controller.signal,
        notify(event) {
          send({ kind: 'event', event: safeNotifyEvent(event) });
        },
        async prompt(prompt) {
          const promptId = `prompt-${++promptCounter}`;
          const promptType = normalizePromptType(prompt);
          send({
            kind: 'event',
            event: {
              type: 'prompt',
              prompt: {
                id: promptId,
                type: promptType,
                message: sanitizeText(prompt.message),
                options: Array.isArray(prompt.options)
                  ? prompt.options.map((option) => ({
                      id: String(option.id),
                      label: sanitizeText(option.label),
                      description: sanitizeText(option.description ?? ''),
                    }))
                  : undefined,
              },
            },
          });
          if (liveMode) return await waitForLivePromptResponse(promptId, controller.signal);
          const response = promptResponses.shift();
          if (typeof response !== 'string' || response.length === 0) throw new Error('Prompt response unavailable');
          return response;
        },
      });
      await runtime.refresh({ providers: [provider.id], signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
      send({
        kind: 'result',
        ok: true,
        providerId: provider.id,
        providerName: sanitizeText(provider.name ?? provider.id),
        message: method === 'oauth' ? `Logged in to ${sanitizeText(provider.name ?? provider.id)}.` : `Saved API key for ${sanitizeText(provider.name ?? provider.id)}.`,
        providers: await listProviders(runtime),
      });
      process.exit(0);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error(`Unknown auth bridge operation ${input.op}`);
} catch (error) {
  send({ kind: 'result', ok: false, error: sanitizeText(error?.message ?? error) });
  process.exit(1);
}
