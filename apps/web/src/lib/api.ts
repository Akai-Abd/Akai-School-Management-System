let cachedCsrfToken: string | null = null;
let pendingCsrfFetch: Promise<string> | null = null;

export function setCsrfToken(token: string | null) {
  cachedCsrfToken = token;
}

export async function getCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedCsrfToken) return cachedCsrfToken;
  if (!pendingCsrfFetch) {
    pendingCsrfFetch = fetch('/api/v1/auth/csrf', { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to verify this request. Please try again.');
        const data = (await response.json()) as { csrfToken: string };
        cachedCsrfToken = data.csrfToken;
        return data.csrfToken;
      })
      .finally(() => {
        pendingCsrfFetch = null;
      });
  }
  return pendingCsrfFetch;
}

export async function apiGet<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: 'include' });
  const result = (await response.json().catch(() => ({}))) as { message?: string } & T;
  if (!response.ok) throw new Error(result.message || 'Could not load data.');
  return result;
}

export async function writeApi<T = unknown>(
  url: string,
  body?: unknown,
  idempotencyKey?: string,
  method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
): Promise<T> {
  async function send(token: string) {
    return fetch(url, {
      method,
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'X-CSRF-Token': token,
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  }

  let token = await getCsrfToken();
  let response = await send(token);
  if (response.status === 403) {
    const errBody = (await response.clone().json().catch(() => ({}))) as { code?: string };
    if (errBody.code === 'CSRF_REJECTED') {
      token = await getCsrfToken(true);
      response = await send(token);
    }
  }
  if (response.status === 204) return undefined as T;
  const result = (await response.json().catch(() => ({}))) as { message?: string } & T;
  if (!response.ok) throw new Error(result.message || 'The request could not be saved.');
  return result;
}

export function patchApi<T = unknown>(url: string, body: unknown): Promise<T> {
  return writeApi<T>(url, body, undefined, 'PATCH');
}
