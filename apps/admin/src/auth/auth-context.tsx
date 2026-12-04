import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { api, ApiError, type ApiRequest } from "../lib/api";

interface Profile {
  id: string;
  email: string | null;
  displayName: string | null;
  platformRole: "CUSTOMER" | "PLATFORM_ADMIN";
}
interface Session {
  token: string;
  expiresAt: number;
  profile: Profile;
}
interface AuthContextValue {
  profile: Profile | null;
  notice: string;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  request: ApiRequest;
}
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const current = useRef<Session | null>(null);
  const [notice, setNotice] = useState("");
  const loginAttempt = useRef(0);
  const clear = useCallback((expected: Session, message = "") => {
    if (current.current !== expected) return;
    current.current = null;
    setSession(null);
    setNotice(message);
  }, []);
  const request = useCallback<ApiRequest>(
    async <T,>(path: string, options?: RequestInit) => {
      const expected = current.current;
      if (!expected)
        throw new ApiError(401, "SESSION_INVALID", "Debes iniciar sesión.");
      try {
        const result = await api<T>(path, options, expected.token);
        if (current.current !== expected)
          throw new ApiError(401, "SESSION_CHANGED", "La sesión cambió.");
        return result;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          clear(expected, "Tu sesión terminó. Inicia sesión nuevamente.");
        throw error;
      }
    },
    [clear],
  );
  const login = useCallback(async (email: string, password: string) => {
    const attempt = ++loginAttempt.current;
    const grant = await api<{ sessionToken: string; expiresAt: string }>(
      "/auth/login",
      {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      },
    );
    try {
      const profile = await api<Profile>("/auth/me", {}, grant.sessionToken);
      if (profile.platformRole !== "PLATFORM_ADMIN")
        throw new ApiError(
          403,
          "ADMIN_REQUIRED",
          "Esta cuenta no tiene acceso al panel administrativo.",
        );
      if (attempt !== loginAttempt.current)
        throw new ApiError(401, "SESSION_CHANGED", "La sesión cambió.");
      const next = {
        token: grant.sessionToken,
        expiresAt: Date.parse(grant.expiresAt),
        profile,
      };
      if (!Number.isFinite(next.expiresAt) || next.expiresAt <= Date.now())
        throw new Error("La sesión recibida no es válida.");
      current.current = next;
      setSession(next);
      setNotice("");
    } catch (error) {
      await api("/auth/logout", { method: "POST" }, grant.sessionToken).catch(
        () => undefined,
      );
      throw error;
    }
  }, []);
  const logout = useCallback(async () => {
    ++loginAttempt.current;
    const expected = current.current;
    if (!expected) return;
    clear(expected);
    await api("/auth/logout", { method: "POST" }, expected.token).catch(
      () => undefined,
    );
  }, [clear]);

  useEffect(() => {
    if (!session) return;
    let disposed = false;
    let checking = false;
    const check = async () => {
      if (document.visibilityState === "hidden" || checking) return;
      checking = true;
      try {
        const profile = await api<Profile>("/auth/me", {}, session.token);
        if (!disposed && profile.platformRole !== "PLATFORM_ADMIN")
          clear(session, "Ya no tienes acceso administrativo.");
      } catch (error) {
        if (!disposed && error instanceof ApiError && error.status === 401)
          clear(session, "Tu sesión terminó. Inicia sesión nuevamente.");
      } finally {
        checking = false;
      }
    };
    const interval = setInterval(() => {
      void check();
    }, 15_000);
    // Session lifetime is seven days, below the browser's maximum timeout.
    const expiry = setTimeout(
      () => clear(session, "Tu sesión venció. Inicia sesión nuevamente."),
      Math.max(0, session.expiresAt - Date.now()),
    );
    const onVisible = () => {
      void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      clearInterval(interval);
      clearTimeout(expiry);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [session, clear]);

  return (
    <AuthContext.Provider
      value={{
        profile: session?.profile ?? null,
        notice,
        login,
        logout,
        request,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("AuthProvider requerido.");
  return value;
}
