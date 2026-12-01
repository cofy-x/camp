import { fileURLToPath } from 'node:url';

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
    manifestPath: fileURLToPath(
      new URL(`../.data/e2e-${port}.json`, import.meta.url),
    ),
  };
}
