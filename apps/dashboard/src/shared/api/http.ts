export class APIError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public saved?: unknown,
  ) {
    super(message);
  }
}

// Only a denial from the current login may expire the desktop session.
let sessionRevision = 0;

export function changeRequestSession() {
  sessionRevision++;
}

type RequestOptions = Omit<RequestInit, 'body'> &
  ({ json?: object; body?: never } | { body: FormData; json?: never });

export async function request<T>(
  path: string,
  { json, ...init }: RequestOptions = {},
): Promise<T> {
  const startedIn = sessionRevision;
  const options: RequestInit = init;
  if (json !== undefined) {
    const body = JSON.stringify(json);
    const headers = new Headers(init.headers);
    if (!headers.has('Content-Type'))
      headers.set('Content-Type', 'application/json');
    options.headers = headers;
    options.body = body;
    // Browsers cap the shared keepalive request budget at 64 KiB.
    if (options.keepalive && new TextEncoder().encode(body).byteLength > 60_000)
      options.keepalive = false;
  }
  let response: Response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch (error) {
    if (
      init.signal?.aborted ||
      (error instanceof Error && error.name === 'AbortError')
    )
      throw error;
    throw new APIError(
      'Cannot reach the desktop server. Check your connection and try again.',
      0,
      'network_error',
    );
  }
  if (!response.ok) {
    if (
      response.status === 401 &&
      startedIn === sessionRevision &&
      !path.startsWith('/auth/')
    )
      window.dispatchEvent(new Event('camp:session-expired'));
    const body = await response
      .json()
      .catch(() => ({ error: response.statusText, code: 'http_error' }));
    throw new APIError(
      body.error || 'The server could not complete this operation.',
      response.status,
      body.code,
      body.saved,
    );
  }
  return response.json() as Promise<T>;
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
