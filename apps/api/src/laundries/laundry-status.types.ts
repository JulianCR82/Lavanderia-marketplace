export const LAUNDRY_STATUSES = ['PENDING', 'ACTIVE', 'SUSPENDED'] as const;
export type LaundryStatus = (typeof LAUNDRY_STATUSES)[number];

const transitions: Record<LaundryStatus, readonly LaundryStatus[]> = {
  PENDING: ['ACTIVE'],
  ACTIVE: ['SUSPENDED'],
  SUSPENDED: ['ACTIVE'],
};

export const allowedTransitions = (status: LaundryStatus) =>
  transitions[status];
export const canReceiveNewOrders = (status: LaundryStatus) =>
  status === 'ACTIVE';

export interface LaundrySummaryRow {
  id: string;
  name: string;
  status: LaundryStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LaundryDetailsRow extends LaundrySummaryRow {
  address: string | null;
  addressComplement: string | null;
  contactPhone: string | null;
}

export const operationalSummary = (row: LaundrySummaryRow) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  version: row.version,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
  canReceiveNewOrders: canReceiveNewOrders(row.status),
  allowedTransitions: allowedTransitions(row.status),
});

export interface LaundryStatusEvent {
  id: string;
  laundryId: string;
  actorId: string;
  actorName: string;
  previousStatus: LaundryStatus;
  newStatus: LaundryStatus;
  previousVersion: number;
  newVersion: number;
  reason: string;
  createdAt: Date;
}
