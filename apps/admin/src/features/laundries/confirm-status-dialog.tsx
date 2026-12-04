import { useEffect, useRef, useState } from "react";
import { ApiError, errorMessage } from "../../lib/api";
import { useAuth } from "../../auth/auth-context";
import {
  actionLabel,
  statusLabel,
  type ChangeResult,
  type Laundry,
  type StatusChange,
} from "./types";

interface Props {
  laundry: Laundry;
  change: StatusChange;
  onClose: () => void;
  onChanged: (result: ChangeResult) => void;
  onConflict: () => void;
}
export function ConfirmStatusDialog({
  laundry,
  change,
  onClose,
  onChanged,
  onConflict,
}: Props) {
  // Keep the reviewed state stable while background conflict refreshes complete.
  const [reviewedLaundry] = useState(laundry);
  const { request } = useAuth();
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [blocked, setBlocked] = useState(false);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  async function confirm() {
    if (submitting.current || blocked) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request<ChangeResult>(
        `/admin/laundries/${reviewedLaundry.id}/operating-status`,
        { method: "PATCH", body: JSON.stringify(change) },
      );
      onChanged(result);
    } catch (cause) {
      setError(errorMessage(cause));
      if (cause instanceof ApiError && cause.status === 409) {
        setBlocked(true);
        onConflict();
      } else if (
        cause instanceof ApiError &&
        (cause.status === 0 || cause.status >= 500)
      )
        setUncertain(true);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="confirm-title"
      aria-describedby="confirm-effect"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting.current) onClose();
      }}
    >
      <h2 id="confirm-title">
        {actionLabel[change.status]} {reviewedLaundry.name}
      </h2>
      <p>
        De <strong>{statusLabel[reviewedLaundry.status]}</strong> a{" "}
        <strong>{statusLabel[change.status]}</strong>.
      </p>
      <p id="confirm-effect">
        {change.status === "SUSPENDED"
          ? "Se bloqueará la recepción de pedidos nuevos. El equipo conservará sus permisos de consulta y gestión."
          : "La lavandería quedará habilitada para recibir pedidos nuevos cuando esa funcionalidad esté disponible."}
      </p>
      <div className="reason-preview">
        <span className="small muted">Motivo que quedará registrado</span>
        <p>{change.reason}</p>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {uncertain && !blocked && (
        <p role="status" className="notice">
          La respuesta no llegó. Reintenta para comprobar el mismo cambio sin
          duplicarlo.
        </p>
      )}
      {blocked && (
        <p className="notice">
          Cierra esta confirmación y revisa el estado actualizado antes de
          preparar otro cambio.
        </p>
      )}
      <div className="actions">
        <button className="secondary" disabled={busy} onClick={onClose}>
          {blocked ? "Volver al detalle" : "Cancelar"}
        </button>
        <button
          disabled={busy || blocked}
          className={change.status === "SUSPENDED" ? "danger-button" : ""}
          onClick={() => {
            void confirm();
          }}
        >
          {busy
            ? "Guardando…"
            : uncertain
              ? "Reintentar confirmación"
              : "Confirmar cambio"}
        </button>
      </div>
    </dialog>
  );
}
