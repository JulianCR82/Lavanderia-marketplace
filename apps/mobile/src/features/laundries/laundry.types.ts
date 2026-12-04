export interface LaundryDetails {
  id: string;
  name: string;
  address: string | null;
  addressComplement: string | null;
  contactPhone: string | null;
  createdAt: string;
  status: 'PENDING' | 'ACTIVE' | 'SUSPENDED';
  version: number;
  canReceiveNewOrders: boolean;
}
