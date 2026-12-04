import { Platform } from "react-native";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly retryAfterSeconds?: number,
    readonly status?: number,
  ) {
    super(message);
  }
}

export function isSessionInvalid(cause: unknown): cause is ApiError {
  return (
    cause instanceof ApiError &&
    (cause.status === 401 || cause.code === "SESSION_INVALID")
  );
}

/** Tokens are passed explicitly, never placed in URLs, analytics or logs. */
export async function apiRequest<T>(
  path: string,
  body?: object,
  token?: string,
  method = body ? "POST" : "GET",
): Promise<T> {
  const base =
    Platform.OS === "web"
      ? (process.env.EXPO_PUBLIC_WEB_API_URL ?? process.env.EXPO_PUBLIC_API_URL)
      : process.env.EXPO_PUBLIC_API_URL;
  if (!base || (!__DEV__ && !base.startsWith("https://")))
    throw new ApiError(
      "No se pudo establecer una conexión segura con el servicio.",
    );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let response: Response;
  let data: unknown = {};
  try {
    response = await fetch(`${base.replace(/\/$/, "")}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Client-Platform": Platform.OS,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    try {
      data = response.status === 204 ? {} : await response.json();
    } catch {
      // An HTTP rejection remains definitive even if its body is unreadable.
      if (response.ok)
        throw new ApiError(
          "No pudimos interpretar la respuesta del servicio. Vuelve a intentarlo.",
          undefined,
          undefined,
          response.status,
        );
    }
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError(
      "No pudimos confirmar la respuesta. Revisa tu conexión y vuelve a intentarlo.",
    );
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const details =
      typeof data === "object" && data !== null
        ? (data as Record<string, unknown>)
        : {};
    throw new ApiError(
      typeof details.message === "string"
        ? details.message
        : "Revisa los datos e intenta de nuevo.",
      typeof details.code === "string" ? details.code : undefined,
      typeof details.retryAfterSeconds === "number"
        ? details.retryAfterSeconds
        : undefined,
      response.status,
    );
  }
  return data as T;
}
