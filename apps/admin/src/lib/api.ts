export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

/** A token belongs to one request; never read it from persistent browser storage. */
export async function api<T>(
  path: string,
  options: RequestInit = {},
  token?: string,
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("X-Client-Platform", "web");
  if (options.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const signal = options.signal
    ? AbortSignal.any([options.signal, AbortSignal.timeout(15_000)])
    : AbortSignal.timeout(15_000);
  let response: Response;
  try {
    response = await fetch(
      `${import.meta.env.VITE_API_BASE_URL ?? "/api"}${path}`,
      {
        ...options,
        headers,
        signal,
        cache: "no-store",
        credentials: "omit",
      },
    );
  } catch {
    throw new ApiError(
      0,
      "NETWORK",
      "No pudimos conectar. Comprueba tu conexión e inténtalo de nuevo.",
    );
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error =
      body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    throw new ApiError(
      response.status,
      typeof error.code === "string" ? error.code : "HTTP_ERROR",
      typeof error.message === "string"
        ? error.message
        : "No pudimos completar la solicitud.",
    );
  }
  if (response.status !== 204 && body === null) {
    throw new ApiError(
      0,
      "INVALID_RESPONSE",
      "No pudimos leer la respuesta. Vuelve a intentar la misma solicitud.",
    );
  }
  return body as T;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "No pudimos completar la solicitud.";
}
