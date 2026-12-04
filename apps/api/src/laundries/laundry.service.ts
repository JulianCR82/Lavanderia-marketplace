import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { SessionService } from '../sessions/session.service';
import type { ClientPlatform, SessionContext } from '../sessions/session.types';
import { RegisterLaundryDto } from './laundry.dto';
import {
  canReceiveNewOrders,
  type LaundryStatus,
} from './laundry-status.types';

export interface LaundryDetails {
  id: string;
  name: string;
  address: string | null;
  addressComplement: string | null;
  contactPhone: string | null;
  createdAt: Date;
  status: LaundryStatus;
  version: number;
  canReceiveNewOrders: boolean;
}

@Injectable()
export class LaundryService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sessions: SessionService,
  ) {}

  async register(
    context: SessionContext,
    input: RegisterLaundryDto,
    platform: ClientPlatform | null,
  ) {
    return this.database.transaction(async (client) => {
      // Serialize conversion, including requests that passed the guard before another won.
      const account = await client.query<{
        platform_role: string;
        account_kind: string;
      }>(
        'SELECT platform_role,account_kind FROM accounts WHERE id=$1 FOR UPDATE',
        [context.profile.id],
      );
      const active = await client.query(
        'SELECT 1 FROM auth_sessions WHERE id=$1 AND account_id=$2 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE',
        [context.sessionId, context.profile.id],
      );
      if (!active.rowCount)
        throw new UnauthorizedException({
          code: 'SESSION_INVALID',
          message: 'Debes iniciar sesión nuevamente.',
        });
      if (
        account.rows[0]?.platform_role !== 'CUSTOMER' ||
        account.rows[0]?.account_kind !== 'CUSTOMER'
      )
        throw new ForbiddenException(
          'El registro está disponible solo para cuentas cliente.',
        );
      if (input.confirmExclusiveWork !== true)
        throw new BadRequestException(
          'Debes confirmar la conversión irreversible a cuenta de trabajo.',
        );

      const id = randomUUID();
      await client.query(
        'INSERT INTO laundries(id,name,address,address_complement,contact_phone) VALUES($1,$2,$3,$4,$5)',
        [
          id,
          input.name,
          input.address,
          input.addressComplement || null,
          input.contactPhone,
        ],
      );
      // Migration 008 converts the account irreversibly and revokes its prior sessions.
      await client.query(
        "INSERT INTO laundry_memberships(laundry_id,account_id,role) VALUES($1,$2,'OWNER')",
        [id, context.profile.id],
      );
      await client.query(
        "INSERT INTO laundry_registrations(laundry_id,owner_account_id,consent_version) VALUES($1,$2,'exclusive-work-v1')",
        [id, context.profile.id],
      );
      return {
        ...(await this.sessions.issue(client, context.profile.id, platform)),
        laundryId: id,
      };
    });
  }

  async details(context: SessionContext, id: string): Promise<LaundryDetails> {
    const result = await this.database.query<
      Omit<LaundryDetails, 'canReceiveNewOrders'>
    >(
      `SELECT l.id,l.name,l.address,l.address_complement AS "addressComplement",
       l.contact_phone AS "contactPhone",l.created_at AS "createdAt",l.status,l.status_version AS version
       FROM laundries l JOIN laundry_memberships m ON m.laundry_id=l.id
       WHERE l.id=$1 AND m.account_id=$2 AND m.role='OWNER'`,
      [id, context.profile.id],
    );
    if (!result.rows[0])
      throw new NotFoundException('No encontramos esa lavandería.');
    return {
      ...result.rows[0],
      canReceiveNewOrders: canReceiveNewOrders(result.rows[0].status),
    };
  }
}
