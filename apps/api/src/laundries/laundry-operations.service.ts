import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import {
  canReceiveNewOrders,
  type LaundryStatus,
} from './laundry-status.types';

@Injectable()
export class LaundryOperationsService {
  /** Future order creation must use this lock in the SAME transaction as its insert.
   * Suspension takes the same row lock, so availability cannot change between both.
   * Existing order reads and team management do not use this admission rule.
   */
  async assertCanReceiveNewOrders(
    client: PoolClient,
    laundryId: string,
  ): Promise<void> {
    const result = await client.query<{ status: LaundryStatus }>(
      'SELECT status FROM laundries WHERE id=$1 FOR UPDATE',
      [laundryId],
    );
    if (!result.rows[0])
      throw new NotFoundException('No encontramos esa lavandería.');
    if (!canReceiveNewOrders(result.rows[0].status))
      throw new ConflictException({
        code: 'LAUNDRY_NOT_ACTIVE',
        message: 'La lavandería no está disponible para pedidos nuevos.',
      });
  }
}
