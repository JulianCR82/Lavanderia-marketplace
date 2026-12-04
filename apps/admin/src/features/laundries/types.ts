export type LaundryStatus = "PENDING" | "ACTIVE" | "SUSPENDED";
export interface Laundry {
  id: string;
  name: string;
  status: LaundryStatus;
  version: number;
  canReceiveNewOrders: boolean;
  allowedTransitions: LaundryStatus[];
  createdAt: string;
  updatedAt: string;
}
export interface LaundryDetails extends Laundry {
  address: string | null;
  addressComplement: string | null;
  contactPhone: string | null;
}
export interface StatusEvent {
  id: string;
  laundryId: string;
  actorId: string;
  actorName: string;
  previousStatus: LaundryStatus;
  newStatus: LaundryStatus;
  previousVersion: number;
  newVersion: number;
  reason: string;
  createdAt: string;
}
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface StatusChange {
  status: LaundryStatus;
  expectedVersion: number;
  reason: string;
  requestId: string;
  confirm: true;
}
export interface ChangeResult {
  laundry: Laundry;
  event: StatusEvent;
  replayed: boolean;
}
export const statusLabel: Record<LaundryStatus, string> = {
  PENDING: "Pendiente",
  ACTIVE: "Activa",
  SUSPENDED: "Suspendida",
};
export const actionLabel: Record<LaundryStatus, string> = {
  PENDING: "Pendiente",
  ACTIVE: "Activar",
  SUSPENDED: "Suspender",
};
export const dateLabel = (value: string) =>
  new Intl.DateTimeFormat("es-CO", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "America/Bogota",
  }).format(new Date(value));
