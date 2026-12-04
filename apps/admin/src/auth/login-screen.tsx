import { useRef, useState, type FormEvent } from "react";
import { errorMessage } from "../lib/api";
import { useAuth } from "./auth-context";

export function LoginScreen() {
  const { login, notice } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      await login(email, password);
    } catch (cause) {
      setError(errorMessage(cause));
      setPassword("");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="login-title">
        <p className="eyebrow">Lavandería · Administración</p>
        <h1 id="login-title">Gestiona la operación</h1>
        <p className="muted">
          Acceso exclusivo para administradores de la plataforma.
        </p>
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        <form
          onSubmit={(event) => {
            void submit(event);
          }}
          aria-busy={busy}
        >
          <label>
            Correo electrónico
            <input
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            Contraseña
            <input
              type="password"
              autoComplete="current-password"
              required
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button disabled={busy}>
            {busy ? "Ingresando…" : "Iniciar sesión"}
          </button>
        </form>
        <p className="small muted">
          Al cerrar o recargar esta página deberás iniciar sesión nuevamente.
        </p>
      </section>
    </main>
  );
}
