import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../auth/auth-context";
import { errorMessage } from "../../lib/api";
import { LaundryDetail } from "./laundry-detail";
import { StatusBadge } from "./status-badge";
import {
  dateLabel,
  statusLabel,
  type Laundry,
  type LaundryStatus,
  type Page,
} from "./types";

export function LaundriesScreen() {
  const { profile, logout, request } = useAuth();
  const [name, setName] = useState("");
  const [status, setStatus] = useState<LaundryStatus | "">("");
  const [query, setQuery] = useState({ name: "", status: "", cursor: "" });
  const [page, setPage] = useState<Page<Laundry>>({
    items: [],
    nextCursor: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    const version = ++generation.current;
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (query.name) params.set("q", query.name);
    if (query.status) params.set("status", query.status);
    if (query.cursor) params.set("cursor", query.cursor);
    request<Page<Laundry>>(`/admin/laundries?${params}`, {
      signal: controller.signal,
    })
      .then((result) => {
        if (generation.current === version) setPage(result);
      })
      .catch((cause: unknown) => {
        if (generation.current === version) setError(errorMessage(cause));
      })
      .finally(() => {
        if (generation.current === version) setLoading(false);
      });
    return () => {
      generation.current = version + 1;
      controller.abort();
    };
  }, [query, request]);
  function load(next: typeof query) {
    setLoading(true);
    setError("");
    setQuery(next);
  }
  function filter(event: FormEvent) {
    event.preventDefault();
    load({ name: name.trim(), status, cursor: "" });
  }
  return (
    <div className="workspace">
      <aside className="sidebar">
        <a className="brand" href="#laundries-title">
          Lavandería<span>Administración</span>
        </a>
        <nav aria-label="Principal">
          <a href="#laundries-title" aria-current="page">
            Lavanderías
          </a>
        </nav>
        <p className="sidebar-note">Operación en Bogotá</p>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <span>Plataforma</span>
          <div>
            <span className="account-name">
              {profile?.displayName ?? profile?.email}
            </span>
            <button
              className="secondary"
              onClick={() => {
                void logout();
              }}
            >
              Cerrar sesión
            </button>
          </div>
        </header>
        <main>
          <div className="page-heading">
            <p className="eyebrow">Control de operación</p>
            <h1 id="laundries-title">Lavanderías</h1>
            <p className="muted">
              Revisa registros, habilita la operación y consulta cada decisión.
            </p>
          </div>
          <div className={`content-grid${selected ? " with-detail" : ""}`}>
            <section
              className="list-panel"
              aria-label="Lista de lavanderías"
              aria-busy={loading}
            >
              <form className="filters" onSubmit={filter}>
                <label>
                  Nombre
                  <input
                    type="search"
                    maxLength={100}
                    placeholder="Buscar lavandería"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <label>
                  Estado
                  <select
                    value={status}
                    onChange={(event) =>
                      setStatus(event.target.value as LaundryStatus | "")
                    }
                  >
                    <option value="">Todos los estados</option>
                    {Object.entries(statusLabel).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <button disabled={loading}>Buscar</button>
              </form>
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              {loading && (
                <p role="status" className="list-message">
                  Cargando lavanderías…
                </p>
              )}
              {!loading && !error && !page.items.length && (
                <p className="list-message">
                  No encontramos lavanderías con esos filtros.
                </p>
              )}
              {!!page.items.length && (
                <div className="table-scroll">
                  <table>
                    <caption className="sr-only">
                      Lavanderías y estado de operación
                    </caption>
                    <thead>
                      <tr>
                        <th>Lavandería</th>
                        <th>Estado</th>
                        <th>Registro</th>
                        <th>
                          <span className="sr-only">Acción</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((laundry) => (
                        <tr
                          key={laundry.id}
                          className={
                            selected === laundry.id ? "selected-row" : ""
                          }
                        >
                          <th scope="row">{laundry.name}</th>
                          <td>
                            <StatusBadge status={laundry.status} />
                          </td>
                          <td className="small muted">
                            {dateLabel(laundry.createdAt)}
                          </td>
                          <td>
                            <button
                              className="text-button"
                              disabled={loading}
                              aria-label={`Gestionar ${laundry.name}`}
                              aria-pressed={selected === laundry.id}
                              onClick={() => setSelected(laundry.id)}
                            >
                              Gestionar
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="pagination">
                <button
                  className="secondary"
                  disabled={loading || !query.cursor}
                  onClick={() => load({ ...query, cursor: "" })}
                >
                  Volver al inicio
                </button>
                <button
                  className="secondary"
                  disabled={loading || !page.nextCursor}
                  onClick={() => load({ ...query, cursor: page.nextCursor! })}
                >
                  Siguiente página
                </button>
                <button
                  className="text-button"
                  disabled={loading}
                  onClick={() => load({ ...query })}
                >
                  Actualizar lista
                </button>
              </div>
            </section>
            {selected && (
              <LaundryDetail
                key={selected}
                id={selected}
                onBack={() => setSelected(null)}
                onChanged={() => load({ ...query })}
              />
            )}
          </div>
        </main>
        <footer>
          Los cambios de estado quedan registrados con su motivo y responsable.
        </footer>
      </div>
    </div>
  );
}
