/** Empty = the API is on this same site (production, through the Cloudflare /api proxy). */
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000"
).replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  /** For money-creating requests (close, counter sale). */
  idempotencyKey?: string;
  /** Set false on screens that handle 401 themselves (the login page). */
  redirectOnAuthFailure?: boolean;
}

let refreshInFlight: Promise<boolean> | null = null;

/** Single-flight: concurrent 401s share one refresh call. */
function refreshSession(): Promise<boolean> {
  refreshInFlight ??= fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
    method: "POST",
    credentials: "include",
    headers: { "X-Requested-With": "snooker-web" },
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      refreshInFlight = null;
    });
  return refreshInFlight;
}

function redirectTo(path: string, withNext: boolean) {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith(path)) return;
  const next = withNext
    ? `?next=${encodeURIComponent(window.location.pathname + window.location.search)}`
    : "";
  // Full page load on purpose: drops all cached data from the old session. No router outside React.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`${path}${next}`);
}

async function send(path: string, opts: RequestOptions) {
  return fetch(`${API_BASE_URL}/api/v1${path}`, {
    method: opts.method ?? "GET",
    credentials: "include",
    cache: "no-store",
    headers: {
      "X-Requested-With": "snooker-web",
      ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(opts.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    if (body?.error)
      return new ApiError(res.status, body.error.code, body.error.message, body.error.details);
  } catch {
    /* not JSON */
  }
  return new ApiError(res.status, "HTTP_" + res.status, "Something went wrong. Please try again");
}

/**
 * The only way the app talks to the API. Always sends cookies and the CSRF header,
 * retries once after a silent refresh on 401, and sends the user to login if that fails.
 */
export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await send(path, opts);
    const isAuthCall = path.startsWith("/auth/login") || path.startsWith("/auth/refresh");
    if (res.status === 401 && !isAuthCall) {
      if (await refreshSession()) {
        res = await send(path, opts);
      }
      if (res.status === 401 && opts.redirectOnAuthFailure !== false) {
        redirectTo("/login/", true);
      }
    }
  } catch {
    throw new ApiError(
      0,
      "NETWORK_ERROR",
      "Cannot reach the server. Check the internet connection",
    );
  }

  if (!res.ok) {
    const err = await toError(res);
    if (err.code === "PASSWORD_CHANGE_REQUIRED") redirectTo("/change-password/", false);
    throw err;
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}
