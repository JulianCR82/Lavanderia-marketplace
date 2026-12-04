import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { SessionContext } from '../sessions/session.types';
import {
  allowedTransitions,
  operationalSummary,
  type LaundryDetailsRow,
  type LaundrySummaryRow,
  type LaundryStatusEvent,
} from './laundry-status.types';
import type {
  AdminLaundryPageDto,
  ChangeLaundryStatusDto,
} from './admin-laundry.dto';

const summaryFields = `l.id,l.name,l.status,l.status_version AS "version",l.created_at AS "createdAt",l.updated_at AS "updatedAt"`;
const eventFields = `e.id,e.laundry_id AS "laundryId",e.actor_account_id AS "actorId",
  COALESCE(a.display_name,a.email,'Administrador') AS "actorName",e.previous_status AS "previousStatus",
  e.new_status AS "newStatus",e.previous_version AS "previousVersion",e.new_version AS "newVersion",
  e.reason,e.created_at AS "createdAt"`;
const PAGE_SIZE = 20;

@Injectable()
export class AdminLaundryService {
  constructor(private readonly database: DatabaseService) {}

  async list(input: AdminLaundryPageDto) {
    const result = await this.database.query<LaundrySummaryRow>(
      `SELECT ${summaryFields} FROM laundries l
       WHERE ($1::laundry_status IS NULL OR l.status=$1)
         AND ($2::text IS NULL OR strpos(lower(l.name),lower($2))>0)
         AND ($3::uuid IS NULL OR (l.created_at,l.id)<(SELECT created_at,id FROM laundries WHERE id=$3))
       ORDER BY l.created_at DESC,l.id DESC LIMIT $4`,
      [
        input.status ?? null,
        input.q || null,
        input.cursor ?? null,
        PAGE_SIZE + 1,
      ],
    );
    const items = result.rows.slice(0, PAGE_SIZE).map(operationalSummary);
    return {
      items,
      nextCursor: result.rows.length > PAGE_SIZE ? items.at(-1)!.id : null,
    };
  }

  async details(id: string) {
    const result = await this.database.query<LaundryDetailsRow>(
      `SELECT ${summaryFields},l.address,l.address_complement AS "addressComplement",
       l.contact_phone AS "contactPhone" FROM laundries l WHERE id=$1`,
      [id],
    );
    if (!result.rows[0])
      throw new NotFoundException('No encontramos esa lavandería.');
    const row = result.rows[0];
    return {
      ...operationalSummary(row),
      address: row.address,
      addressComplement: row.addressComplement,
      contactPhone: row.contactPhone,
    };
  }

  async history(id: string, cursor?: string) {
    await this.details(id);
    const result = await this.database.query<LaundryStatusEvent>(
      `SELECT ${eventFields} FROM laundry_status_events e JOIN accounts a ON a.id=e.actor_account_id
       WHERE e.laundry_id=$1 AND ($2::uuid IS NULL OR e.new_version<
         (SELECT new_version FROM laundry_status_events WHERE id=$2 AND laundry_id=$1))
       ORDER BY e.new_version DESC LIMIT $3`,
      [id, cursor ?? null, PAGE_SIZE + 1],
    );
    const items = result.rows.slice(0, PAGE_SIZE);
    return {
      items,
      nextCursor: result.rows.length > PAGE_SIZE ? items.at(-1)!.id : null,
    };
  }

  private async requireLiveAdmin(client: PoolClient, context: SessionContext) {
    const account = await client.query<{ platform_role: string }>(
      'SELECT platform_role FROM accounts WHERE id=$1 FOR UPDATE',
      [context.profile.id],
    );
    const session = await client.query(
      'SELECT 1 FROM auth_sessions WHERE id=$1 AND account_id=$2 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE',
      [context.sessionId, context.profile.id],
    );
    if (!session.rowCount)
      throw new UnauthorizedException({
        code: 'SESSION_INVALID',
        message: 'Debes iniciar sesión nuevamente.',
      });
    if (account.rows[0]?.platform_role !== 'PLATFORM_ADMIN')
      throw new ForbiddenException(
        'Acceso restringido a administración de plataforma.',
      );
  }

  async changeStatus(
    context: SessionContext,
    id: string,
    input: ChangeLaundryStatusDto,
  ) {
    if (input.confirm !== true)
      throw new BadRequestException('Debes confirmar el cambio de estado.');
    return this.database.transaction(async (client) => {
      // Serializing per actor also makes a reused request ID safe across different laundries.
      await this.requireLiveAdmin(client, context);
      const previous = await client.query<LaundryStatusEvent>(
        `SELECT ${eventFields} FROM laundry_status_events e JOIN accounts a ON a.id=e.actor_account_id
         WHERE e.actor_account_id=$1 AND e.request_id=$2`,
        [context.profile.id, input.requestId],
      );
      const replay = previous.rows[0];
      if (
        replay &&
        (replay.laundryId !== id.toLowerCase() ||
          replay.newStatus !== input.status ||
          replay.previousVersion !== input.expectedVersion ||
          replay.reason !== input.reason)
      )
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message:
            'Esta solicitud ya se usó para un cambio diferente. Revisa el estado actual.',
        });
      const result = await client.query<LaundrySummaryRow>(
        `SELECT ${summaryFields} FROM laundries l WHERE l.id=$1 FOR UPDATE`,
        [id],
      );
      const current = result.rows[0];
      if (!current)
        throw new NotFoundException('No encontramos esa lavandería.');
      if (replay)
        return {
          laundry: operationalSummary(current),
          event: replay,
          replayed: true,
        };
      if (current.version !== input.expectedVersion)
        throw new ConflictException({
          code: 'STATUS_CONFLICT',
          message:
            'Otro administrador cambió esta lavandería. Actualiza y revisa el cambio nuevamente.',
        });
      if (!allowedTransitions(current.status).includes(input.status))
        throw new ConflictException({
          code: 'STATUS_TRANSITION_INVALID',
          message: 'Ese cambio no está permitido desde el estado actual.',
        });
      const updated = await client.query<LaundrySummaryRow>(
        `UPDATE laundries l SET status=$2,status_version=status_version+1,updated_at=clock_timestamp()
         WHERE l.id=$1 RETURNING ${summaryFields}`,
        [id, input.status],
      );
      const event = await client.query<{ id: string }>(
        `INSERT INTO laundry_status_events(laundry_id,actor_account_id,request_id,previous_status,new_status,previous_version,new_version,reason)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          id,
          context.profile.id,
          input.requestId,
          current.status,
          input.status,
          current.version,
          updated.rows[0].version,
          input.reason,
        ],
      );
      const recorded = await client.query<LaundryStatusEvent>(
        `SELECT ${eventFields} FROM laundry_status_events e JOIN accounts a ON a.id=e.actor_account_id WHERE e.id=$1`,
        [event.rows[0].id],
      );
      return {
        laundry: operationalSummary(updated.rows[0]),
        event: recorded.rows[0],
        replayed: false,
      };
    });
  }
}
