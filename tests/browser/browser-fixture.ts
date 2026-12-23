import { readFile, writeFile } from 'node:fs/promises';
import type { BrowserContext } from '@playwright/test';

type BrowserManifest = {
  binary: string;
  dataDir: string;
  ownerCookies?: Awaited<ReturnType<BrowserContext['cookies']>>;
};

export async function readBrowserManifest(
  fixture = process.env.CAMP_E2E_MANIFEST,
) {
  if (!fixture)
    throw new Error('The browser Server did not provide its session manifest.');
  const url = new URL(fixture);
  const manifest: BrowserManifest = JSON.parse(await readFile(url, 'utf8'));
  return { url, manifest };
}

export async function writeBrowserManifest(
  url: URL,
  manifest: BrowserManifest,
) {
  await writeFile(url, JSON.stringify(manifest), { mode: 0o600 });
}

export function browserFixture(requestedPort = process.env.E2E_PORT) {
  const value = requestedPort || '13009';
  const port = Number(value);
  if (
    !/^[0-9]+$/.test(value) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new Error('E2E_PORT must be a decimal integer between 1 and 65535.');

  return {
    port,
    baseURL: `http://127.0.0.1:${port}`,
  };
}
