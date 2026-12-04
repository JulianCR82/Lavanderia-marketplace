import { statusLabel, type LaundryStatus } from "./types";
export function StatusBadge({ status }: { status: LaundryStatus }) {
  return (
    <span className={`status status-${status.toLowerCase()}`}>
      {statusLabel[status]}
    </span>
  );
}
