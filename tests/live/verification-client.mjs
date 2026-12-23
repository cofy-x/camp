import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import process from 'node:process';

export const requestCeilings = Object.freeze({
  maxTokens: 4096,
  maxSteps: 8,
  timeoutSeconds: 180,
});
const terminal = new Set(['succeeded', 'failed', 'cancelled', 'interrupted']);

export function isTerminalRun(status) {
  return terminal.has(status);
}

export class VerificationError extends Error {}

export function requireValue(condition, message) {
  if (!condition) throw new VerificationError(message);
}

export function identifier(value) {
  requireValue(
    typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value),
    'Expected an opaque API identifier.',
  );
  return value;
}

export function normalizeOrigin(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new VerificationError('Provide a valid Camp origin.');
  }
  requireValue(
    url.username === '' &&
      url.password === '' &&
      url.search === '' &&
      url.hash === '' &&
      url.pathname === '/' &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))),
    'Use an HTTPS origin, or loopback HTTP, without credentials or a path.',
  );
  return url.origin;
}

export function validatePreflight(
  settings,
  runner,
  expectedRevision,
  allowedCeilings = requestCeilings,
) {
  requireValue(
    settings?.apiKeyConfigured === true,
    'Configure the provider on Server first.',
  );
  const budget = {};
  for (const [key, limit] of Object.entries(allowedCeilings)) {
    requireValue(
      Number.isSafeInteger(settings[key]) &&
        settings[key] >= 1 &&
        settings[key] <= limit,
      `The actual ${key} setting must be between 1 and ${limit}.`,
    );
    budget[key] = settings[key];
  }
  identifier(settings.revision);
  requireValue(
    expectedRevision === undefined || settings.revision === expectedRevision,
    'Model configuration changed during verification; no further task will be sent.',
  );
  requireValue(
    runner?.enabled === true &&
      runner.revoked === false &&
      runner.online === true &&
      runner.capabilities?.executor === 'native' &&
      runner.capabilities.ready === true &&
      Number.isSafeInteger(runner.slots) &&
      runner.slots > 0,
    'The selected Runner must be enabled, online and ready with the native executor.',
  );
  return budget;
}

export async function syncDirectory(directory) {
  // Windows does not support opening directories for fsync through this API.
  if (process.platform === 'win32') return;
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function privateJSON(filename, value, flags = 'wx') {
  const handle = await open(filename, flags, 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function readAccess(filename, origin) {
  const handle = await open(
    filename,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = await handle.stat();
    requireValue(
      stat.isFile() && stat.size <= 65536,
      'Access JSON must be a small regular private file.',
    );
    requireValue(
      process.platform === 'win32' ||
        ((stat.mode & 0o077) === 0 && stat.uid === process.getuid()),
      'Access JSON must be owned by this user and inaccessible to group/other users (chmod 600).',
    );
    let value;
    try {
      value = JSON.parse(await handle.readFile('utf8'));
    } catch {
      throw new VerificationError('Access JSON is not valid JSON.');
    }
    requireValue(
      normalizeOrigin(value.origin) === origin,
      'Access JSON belongs to a different origin.',
    );
    requireValue(
      typeof value.admin?.username === 'string' &&
        value.admin.username.length > 0 &&
        typeof value.admin?.password === 'string' &&
        value.admin.password.length > 0,
      'Access JSON must contain admin.username and admin.password.',
    );
    return { username: value.admin.username, password: value.admin.password };
  } finally {
    await handle.close();
  }
}

export function client(origin) {
  let cookie = '';
  return async (route, method = 'GET', body, text = false) => {
    let response;
    try {
      response = await fetch(new URL(route, origin), {
        method,
        redirect: 'error',
        headers: {
          Origin: origin,
          ...(cookie ? { Cookie: cookie } : {}),
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new VerificationError(
        `${method} request failed; no request was retried. Inspect the ledger and Camp before any further paid work.`,
      );
    }
    for (const value of response.headers.getSetCookie()) {
      if (value.startsWith('camp_session=')) cookie = value.split(';')[0];
    }
    // Do not print provider messages, response bodies, credentials or cookies.
    requireValue(
      response.ok,
      `${method} request returned HTTP ${response.status}; no request was retried.`,
    );
    try {
      return text ? await response.text() : await response.json();
    } catch {
      throw new VerificationError(
        `${method} response could not be read; inspect the ledger and Camp.`,
      );
    }
  };
}

export function runSummary(run) {
  return {
    id: identifier(run.id),
    runnerId: identifier(run.runnerId),
    attemptId: run.attemptId ? identifier(run.attemptId) : '',
    status: isTerminalRun(run.status) ? run.status : 'pending',
    published: run.published === true,
    sessionId: run.sessionId ? identifier(run.sessionId) : '',
    sessionMode: ['new', 'resume', 'rebuild'].includes(run.sessionMode)
      ? run.sessionMode
      : '',
    sessionGeneration: run.sessionGeneration,
    baselineCommit: run.baselineCommit,
    resultCommit: run.resultCommit,
    maxTokens: run.maxTokens,
    maxSteps: run.maxSteps,
    timeoutSeconds: run.timeoutSeconds,
  };
}
