import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export const PROJECT_ROOT = path.resolve(import.meta.dirname, '../../..');
export const APP_ENTRY_PATH = path.join(PROJECT_ROOT, 'src', 'app.js');
export const DEFAULT_CSV_PATH = path.join(PROJECT_ROOT, 'tests', 'fixtures', 'seed.csv');
export const PROD_DB_PATH = path.join(PROJECT_ROOT, 'expenses.db');

function isPlainJsonBody(body) {
  if (body == null) return false;
  if (typeof body === 'string') return false;
  if (Buffer.isBuffer(body) || body instanceof Uint8Array) return false;
  if (typeof FormData !== 'undefined' && body instanceof FormData) return false;
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) return false;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return false;
  if (typeof ReadableStream !== 'undefined' && body instanceof ReadableStream) return false;
  return typeof body === 'object';
}

function hasHeader(headers, name) {
  const lower = name.toLowerCase();
  return Object.keys(headers).some((k) => k.toLowerCase() === lower);
}

function resolveCreateApp(mod) {
  if (typeof mod?.createApp === 'function') return mod.createApp;
  if (typeof mod?.default?.createApp === 'function') return mod.default.createApp;
  if (typeof mod?.default === 'function') return mod.default;
  return null;
}

export function assertErrorShape(res, expectedStatus, expectedCodePattern) {
  if (Array.isArray(expectedStatus)) {
    assert.ok(
      expectedStatus.includes(res.status),
      `Expected HTTP status in [${expectedStatus.join(', ')}], got ${res.status}: ${res.text}`
    );
  } else {
    assert.equal(
      res.status,
      expectedStatus,
      `Expected HTTP status ${expectedStatus}, got ${res.status}: ${res.text}`
    );
  }

  assert.ok(
    res.body && typeof res.body === 'object',
    `Expected JSON error object body, got: ${res.text}`
  );
  assert.equal(
    typeof res.body.error,
    'string',
    `Expected error.error string, got: ${JSON.stringify(res.body)}`
  );
  assert.ok(
    res.body.error.trim().length > 0,
    `Expected non-empty error.error string, got: ${JSON.stringify(res.body)}`
  );
  assert.equal(
    typeof res.body.code,
    'string',
    `Expected error.code string, got: ${JSON.stringify(res.body)}`
  );
  assert.ok(
    res.body.code.trim().length > 0,
    `Expected non-empty error.code string, got: ${JSON.stringify(res.body)}`
  );

  if (expectedCodePattern instanceof RegExp) {
    assert.match(res.body.code, expectedCodePattern);
  } else if (typeof expectedCodePattern === 'string') {
    assert.equal(res.body.code, expectedCodePattern);
  }
}

export async function startTestServer(options = {}) {
  const {
    seed = true,
    csvPath = DEFAULT_CSV_PATH,
    csvContent = null,
    dbFileName = 'test.db',
    dbPath: customDbPath = null,
    keepTmpDir = false
  } = options;

  if (!fs.existsSync(APP_ENTRY_PATH)) {
    throw new Error(
      `E2E_PREREQ_MISSING: src/app.js not found at ${APP_ENTRY_PATH}. M1 must export createApp({ dbPath, csvPath, seed }).`
    );
  }

  const mod = await import(pathToFileURL(APP_ENTRY_PATH).href);
  const createApp = resolveCreateApp(mod);
  if (!createApp) {
    throw new Error(
      `E2E_PREREQ_INVALID: ${APP_ENTRY_PATH} must export createApp({ dbPath, csvPath, seed }). Found exports: [${Object.keys(mod || {}).join(', ')}]`
    );
  }

  const resolvedTmpRoot = path.resolve(os.tmpdir());
  let tmpDir;
  let dbPath;
  if (customDbPath) {
    dbPath = path.resolve(customDbPath);
    tmpDir = path.dirname(dbPath);
    assert.ok(
      dbPath.startsWith(`${resolvedTmpRoot}${path.sep}`),
      `Custom dbPath must reside inside os.tmpdir() (${resolvedTmpRoot}), got ${dbPath}`
    );
  } else {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-e2e-'));
    dbPath = path.join(tmpDir, dbFileName);
  }

  assert.notEqual(
    path.resolve(dbPath),
    path.resolve(PROD_DB_PATH),
    'Test DB path must never point to production expenses.db'
  );

  let appResult = null;
  let server = null;
  const activeSSEClients = new Set();
  let effectiveCsvPath = csvPath;

  const removeTmpArtifacts = () => {
    for (const suffix of ['', '-wal', '-shm']) {
      const target = `${dbPath}${suffix}`;
      try {
        if (fs.existsSync(target)) fs.unlinkSync(target);
      } catch {
        // Ignore cleanup errors for missing/locked sidecars after rmSync
      }
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup
    }
  };

  try {
    fs.mkdirSync(tmpDir, { recursive: true });
    if (csvContent != null) {
      effectiveCsvPath = path.join(tmpDir, 'fixture.csv');
      fs.writeFileSync(effectiveCsvPath, csvContent, 'utf8');
    }

    appResult = await createApp({ dbPath, csvPath: effectiveCsvPath, seed });
    const app = typeof appResult === 'function' ? appResult : appResult?.app;
    if (!app) {
      throw new Error(
        `E2E_PREREQ_INVALID: createApp() must return { app, db, close } or an Express app.`
      );
    }

    server = http.createServer(app);
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
  } catch (err) {
    try {
      await appResult?.close?.();
    } catch {
      // Ignore secondary cleanup failure
    }
    try {
      appResult?.db?.close?.();
    } catch {
      // Ignore secondary cleanup failure
    }
    if (server?.listening) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
    if (!customDbPath && !keepTmpDir) {
      removeTmpArtifacts();
    }
    throw err;
  }

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  function createTempFile(name, content) {
    const targetPath = path.resolve(tmpDir, name);
    const resolvedTmp = path.resolve(tmpDir);
    if (targetPath !== resolvedTmp && !targetPath.startsWith(`${resolvedTmp}${path.sep}`)) {
      throw new Error(`createTempFile path escapes tmpDir: ${name}`);
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content, 'utf8');
    return targetPath;
  }

  async function request(urlPath, fetchOptions = {}) {
    const opts = { ...fetchOptions };
    const headers = { ...(opts.headers || {}) };

    if (isPlainJsonBody(opts.body)) {
      opts.body = JSON.stringify(opts.body);
      if (!hasHeader(headers, 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }
    opts.headers = headers;

    const res = await fetch(new URL(urlPath, baseUrl), opts);
    const text = await res.text();
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const trimmed = text.trim();

    let parsed = null;
    if (trimmed.length > 0 && (contentType.includes('application/json') || trimmed.startsWith('{') || trimmed.startsWith('['))) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        parsed = null;
      }
    }

    return {
      status: res.status,
      ok: res.ok,
      headers: res.headers,
      body: parsed,
      json: parsed,
      text
    };
  }

  async function rawRequest(urlPath, fetchOptions = {}) {
    const res = await fetch(new URL(urlPath, baseUrl), fetchOptions);
    const buffer = Buffer.from(await res.arrayBuffer());
    const text = buffer.toString('utf8');
    return {
      status: res.status,
      ok: res.ok,
      headers: res.headers,
      text,
      buffer
    };
  }

  async function connectSSE(urlPath = '/api/events', { timeoutMs = 5000 } = {}) {
    const controller = new AbortController();
    let connectTimer = null;

    const connectPromise = (async () => {
      connectTimer = setTimeout(() => {
        controller.abort(new Error(`SSE connection to ${urlPath} timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      const res = await fetch(new URL(urlPath, baseUrl), {
        headers: { Accept: 'text/event-stream' },
        signal: controller.signal
      });
      clearTimeout(connectTimer);
      connectTimer = null;

      if (res.status !== 200) {
        const bodyText = await res.text().catch(() => '');
        throw new Error(`Expected SSE 200 for ${urlPath}, got ${res.status}: ${bodyText}`);
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/event-stream')) {
        throw new Error(`Expected text/event-stream content-type for ${urlPath}, got "${ct}"`);
      }
      return res;
    })();

    const res = await connectPromise;
    const events = [];
    const waiters = new Set();
    let streamClosed = false;
    let reader = null;

    const matches = (ev, matcher) => {
      if (typeof matcher === 'function') return Boolean(matcher(ev));
      if (typeof matcher === 'string') {
        return ev.event === matcher || ev.data?.type === matcher;
      }
      return true;
    };

    const dispatchFrame = (rawFrame) => {
      const lines = rawFrame.split(/\r?\n/);
      let eventName = 'message';
      let hasExplicitEvent = false;
      const dataLines = [];

      for (const line of lines) {
        if (!line || line.startsWith(':')) continue;
        const colonIdx = line.indexOf(':');
        const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
        let value = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
        if (value.startsWith(' ')) value = value.slice(1);

        if (field === 'event') {
          eventName = value || 'message';
          hasExplicitEvent = true;
        } else if (field === 'data') {
          dataLines.push(value);
        }
      }

      if (dataLines.length === 0 && !hasExplicitEvent) return;

      const raw = dataLines.join('\n');
      let data = raw;
      if (raw.length > 0) {
        try {
          data = JSON.parse(raw);
        } catch {
          data = raw;
        }
      }

      const ev = { event: eventName, data, raw };
      events.push(ev);

      for (const waiter of Array.from(waiters)) {
        if (matches(ev, waiter.matcher)) {
          waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(ev);
        }
      }
    };

    const client = {
      events,
      waitForEvent(matcher, waitTimeoutMs = 3000) {
        const existing = events.find((ev) => matches(ev, matcher));
        if (existing) return Promise.resolve(existing);

        if (streamClosed) {
          return Promise.reject(
            new Error(`SSE stream closed before matching event arrived. Buffered events: ${JSON.stringify(events)}`)
          );
        }

        return new Promise((resolve, reject) => {
          const waiter = {
            matcher,
            resolve,
            reject,
            timer: null
          };
          waiter.timer = setTimeout(() => {
            waiters.delete(waiter);
            reject(
              new Error(
                `Timed out after ${waitTimeoutMs}ms waiting for SSE event. Buffered events (${events.length}): ${JSON.stringify(events)}`
              )
            );
          }, waitTimeoutMs);
          waiters.add(waiter);
        });
      },
      async close() {
        if (streamClosed) return;
        streamClosed = true;
        activeSSEClients.delete(client);
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }
        controller.abort();
        try {
          await reader?.cancel();
        } catch {
          // Ignore stream cancel errors on shutdown
        }
        for (const waiter of Array.from(waiters)) {
          waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.reject(new Error('SSE stream closed while waiting for event'));
        }
      }
    };

    activeSSEClients.add(client);

    if (res.body) {
      reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      (async () => {
        try {
          while (!streamClosed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split(/\r?\n\r?\n/);
            buffer = frames.pop() ?? '';
            for (const frame of frames) {
              if (frame.trim().length > 0) {
                dispatchFrame(frame);
              }
            }
          }
        } catch {
          // Expected when AbortController aborts during close/cleanup
        } finally {
          streamClosed = true;
          activeSSEClients.delete(client);
          for (const waiter of Array.from(waiters)) {
            waiters.delete(waiter);
            clearTimeout(waiter.timer);
            waiter.reject(new Error(`SSE stream ended before event matched. Buffered: ${JSON.stringify(events)}`));
          }
        }
      })();
    }

    return client;
  }

  let cleanupPromise = null;
  async function closeServerOnly() {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      try {
        for (const client of Array.from(activeSSEClients)) {
          await client.close();
        }
        if (server?.listening) {
          server.closeAllConnections?.();
          await new Promise((resolve) => server.close(() => resolve()));
        }
      } finally {
        if (typeof appResult?.close === 'function') {
          await appResult.close();
        } else if (typeof appResult?.db?.close === 'function') {
          appResult.db.close();
        }
      }
    })();
    return cleanupPromise;
  }

  async function cleanup() {
    try {
      await closeServerOnly();
    } finally {
      if (!keepTmpDir) {
        removeTmpArtifacts();
      }
    }
  }

  async function restart(nextOptions = {}) {
    await closeServerOnly();
    return startTestServer({
      seed: nextOptions.seed ?? true,
      csvPath: nextOptions.csvPath ?? effectiveCsvPath,
      csvContent: nextOptions.csvContent ?? null,
      dbPath,
      keepTmpDir: nextOptions.keepTmpDir ?? false
    });
  }

  return {
    baseUrl,
    port,
    dbPath,
    tmpDir,
    createTempFile,
    request,
    rawRequest,
    connectSSE,
    restart,
    cleanup,
    close: cleanup
  };
}
