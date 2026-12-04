import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useAuth } from "../../auth/auth-context";
import { errorMessage } from "../../lib/api";
import { ConfirmStatusDialog } from "./confirm-status-dialog";
import { StatusBadge } from "./status-badge";
import { LaundryFacts } from "./laundry-facts";
import {
  actionLabel,
  dateLabel,
  statusLabel,
  type LaundryDetails,
  type LaundryStatus,
  type Page,
  type StatusChange,
  type StatusEvent,
} from "./types";

export function LaundryDetail({
  id,
  onChanged,
  onBack,
}: {
  id: string;
  onChanged: () => void;
  onBack: () => void;
}) {
  const { request } = useAuth();
  const [laundry, setLaundry] = useState<LaundryDetails | null>(null);
  const [history, setHistory] = useState<Page<StatusEvent>>({
    items: [],
    nextCursor: null,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [reason, setReason] = useState("");
  const [target, setTarget] = useState<LaundryStatus | "">("");
  const [change, setChange] = useState<StatusChange | null>(null);
  const [paging, setPaging] = useState(false);
  const generation = useRef(0);
  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    setRefresh((value) => value + 1);
  }, []);
  useEffect(() => {
    const version = ++generation.current;
    const controller = new AbortController();
    Promise.all([
      request<LaundryDetails>(`/admin/laundries/${id}`, {
        signal: controller.signal,
      }),
      request<Page<StatusEvent>>(`/admin/laundries/${id}/status-history`, {
        signal: controller.signal,
      }),
    ])
      .then(([detail, events]) => {
        if (generation.current !== version) return;
        setLaundry(detail);
        setHistory(events);
        setTarget("");
        setPaging(false);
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
  }, [id, request, refresh]);
  async function moreHistory() {
    if (!history.nextCursor || paging) return;
    const version = generation.current;
    setPaging(true);
    setError("");
    try {
      const next = await request<Page<StatusEvent>>(
        `/admin/laundries/${id}/status-history?cursor=${history.nextCursor}`,
      );
      if (version === generation.current)
        setHistory((previous) => ({
          items: [...previous.items, ...next.items],
          nextCursor: next.nextCursor,
        }));
    } catch (cause) {
      if (version === generation.current) setError(errorMessage(cause));
    } finally {
      if (version === generation.current) setPaging(false);
    }
  }
  function review(event: FormEvent) {
    event.preventDefault();
    const cleanReason = reason.normalize("NFC").trim();
    if (
      !laundry ||
      !target ||
      !laundry.allowedTransitions.includes(target) ||
      cleanReason.length < 10 ||
      /[\p{Cc}\p{Cf}]/u.test(cleanReason)
    ) {
      setError(
        "Selecciona una acción permitida y escribe un motivo de 10 a 500 caracteres, sin saltos de línea.",
      );
      return;
    }
    setError("");
    setSuccess("");
    setChange({
      status: target,
      expectedVersion: laundry.version,
      reason: cleanReason,
      requestId: crypto.randomUUID(),
      confirm: true,
    });
  }
  return (
    <section
      className="detail-panel"
      aria-labelledby="detail-title"
      aria-busy={loading}
    >
      <div className="section-heading">
        <h2 id="detail-title">{laundry?.name ?? "Detalle de lavandería"}</h2>
        <button className="text-button" onClick={onBack}>
          Cerrar detalle
        </button>
      </div>
      {loading && <p role="status">Consultando estado e historial…</p>}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {success && (
        <p role="status" className="notice">
          {success}
        </p>
      )}
      {laundry && (
        <>
          <LaundryFacts laundry={laundry} />
          <h3>Estado operativo</h3>
          <StatusBadge status={laundry.status} />
          <dl className="facts">
            <div>
              <dt>Registro</dt>
              <dd>{dateLabel(laundry.createdAt)}</dd>
            </div>
            <div>
              <dt>Última actualización</dt>
              <dd>{dateLabel(laundry.updatedAt)}</dd>
            </div>
          </dl>
          <p className="notice">
            {laundry.canReceiveNewOrders
              ? "Habilitada para pedidos nuevos."
              : "No admite pedidos nuevos."}{" "}
            La consulta y la gestión del equipo conservan los permisos
            existentes.
          </p>
          <form onSubmit={review} className="change-form">
            <h3>Cambiar estado</h3>
            <label>
              Acción
              <select
                required
                value={target}
                disabled={loading || !!change}
                onChange={(event) =>
                  setTarget(event.target.value as LaundryStatus | "")
                }
              >
                <option value="">Selecciona una acción</option>
                {laundry.allowedTransitions.map((status) => (
                  <option key={status} value={status}>
                    {actionLabel[status]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Motivo
              <input
                required
                minLength={10}
                maxLength={500}
                value={reason}
                disabled={loading || !!change}
                onChange={(event) => setReason(event.target.value)}
                aria-describedby="reason-help"
              />
            </label>
            <p id="reason-help" className="small muted">
              Motivo obligatorio para activar, suspender o reactivar: entre 10 y
              500 caracteres. Evita datos personales; quedará registrado en el
              historial.
            </p>
            <button disabled={loading || !!change}>Revisar cambio</button>
          </form>
          <section className="history" aria-labelledby="history-title">
            <h3 id="history-title">Historial de estados</h3>
            {!history.items.length && !loading && (
              <p className="muted">
                Aún no hay cambios administrativos registrados.
              </p>
            )}
            <ol>
              {history.items.map((entry) => (
                <li key={entry.id}>
                  <div className="history-transition">
                    {statusLabel[entry.previousStatus]}{" "}
                    <span aria-label="a">→</span> {statusLabel[entry.newStatus]}
                  </div>
                  <p>{entry.reason}</p>
                  <p className="small muted">
                    {entry.actorName} ·{" "}
                    <time dateTime={entry.createdAt}>
                      {dateLabel(entry.createdAt)}
                    </time>
                  </p>
                </li>
              ))}
            </ol>
            {history.nextCursor && (
              <button
                className="secondary"
                disabled={paging || loading}
                onClick={() => {
                  void moreHistory();
                }}
              >
                {paging ? "Cargando…" : "Ver cambios anteriores"}
              </button>
            )}
          </section>
        </>
      )}
      <button
        className="text-button"
        disabled={loading || !!change}
        onClick={reload}
      >
        Actualizar detalle
      </button>
      {laundry && change && (
        <ConfirmStatusDialog
          laundry={laundry}
          change={change}
          onClose={() => {
            setChange(null);
            reload();
          }}
          onConflict={() => {
            onChanged();
            reload();
          }}
          onChanged={(result) => {
            setChange(null);
            setReason("");
            setSuccess(
              `Cambio confirmado. Estado actual: ${statusLabel[result.laundry.status]}.`,
            );
            onChanged();
            reload();
          }}
        />
      )}
    </section>
  );
}
