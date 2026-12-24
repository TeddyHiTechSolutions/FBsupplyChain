// Authenticated REST API client holding JWT access token strictly in JS memory

let inMemoryAccessToken: string | null = null;
let inMemoryRefreshToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;
let onForbiddenCallback: (() => void) | null = null;

export function setAuthTokens(accessToken: string | null, refreshToken?: string | null) {
  inMemoryAccessToken = accessToken;
  if (refreshToken !== undefined) {
    inMemoryRefreshToken = refreshToken;
  }
}

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function registerUnauthorizedHandler(cb: () => void) {
  onUnauthorizedCallback = cb;
}

export function registerForbiddenHandler(cb: () => void) {
  onForbiddenCallback = cb;
}

async function refreshSession(): Promise<boolean> {
  try {
    const res = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify(inMemoryRefreshToken ? { refreshToken: inMemoryRefreshToken } : {}),
    });
    if (!res.ok) return false;
    const data = await res.json();
    inMemoryAccessToken = data.accessToken;
    if (data.refreshToken) inMemoryRefreshToken = data.refreshToken;
    return true;
  } catch {
    return false;
  }
}

export async function apiRequest<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; skipAuth?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (!options.skipAuth && inMemoryAccessToken) {
    headers.Authorization = `Bearer ${inMemoryAccessToken}`;
  }

  let res = await fetch(path, {
    method: options.method || 'GET',
    credentials: 'include',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (res.status === 401 && !options.skipAuth && path !== '/api/auth/login' && path !== '/api/auth/refresh') {
    const refreshed = await refreshSession();
    if (refreshed && inMemoryAccessToken) {
      headers.Authorization = `Bearer ${inMemoryAccessToken}`;
      res = await fetch(path, {
        method: options.method || 'GET',
        credentials: 'include',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      });
    } else if (onUnauthorizedCallback) {
      onUnauthorizedCallback();
    }
  }

  if (res.status === 403 && !options.skipAuth && onForbiddenCallback) {
    onForbiddenCallback();
  }

  const text = await res.text();
  const payload = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload as T;
}
