const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, '') ?? '';

let cachedCsrfToken: string | null = null;
let pendingCsrfFetch: Promise<string> | null = null;

export function apiUrl(path: string) {
  return `${API_BASE}${path}`;
}

export function setCsrfToken(token: string | null) {
  cachedCsrfToken = token;
}

export async function getCsrfToken(forceRefresh = false): Promise<string> {
  if (!forceRefresh && cachedCsrfToken) return cachedCsrfToken;
  if (!pendingCsrfFetch) {
    pendingCsrfFetch = fetch(apiUrl('/api/v1/auth/csrf'), { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to verify this request.');
        const data = (await response.json()) as { csrfToken: string };
        cachedCsrfToken = data.csrfToken;
        return data.csrfToken;
      })
      .finally(() => { pendingCsrfFetch = null; });
  }
  return pendingCsrfFetch;
}

export async function apiGet<T>(url: string): Promise<T> {
  const response = await fetch(apiUrl(url), { credentials: 'include' });
  const result = (await response.json().catch(() => ({}))) as { message?: string } & T;
  if (!response.ok) throw new Error(result.message || 'Could not load data.');
  return result;
}

export async function writeApi<T = unknown>(
  url: string,
  body?: unknown,
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'POST',
): Promise<T> {
  async function send(token: string) {
    return fetch(apiUrl(url), {
      method,
      credentials: 'include',
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        'X-CSRF-Token': token,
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
  if (!response.ok) throw new Error(result.message || 'The request failed.');
  return result;
}

export function formatInr(paise: number): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format((paise || 0) / 100);
}
