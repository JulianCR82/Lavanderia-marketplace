import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';

export interface RecoveryChallenge {
  id: string;
  email: string;
  account_id: string | null;
  credential_hash: string | null;
  otp_digest: string;
  failed_attempts: number;
  created_at: Date;
  expires_at: Date;
  grant_digest: string | null;
  grant_expires_at: Date | null;
  consumed_at: Date | null;
  reset_reservation_id: string | null;
  reset_reserved_until: Date | null;
}
@Injectable()
export class RecoveryStore {
  constructor(private readonly database: DatabaseService) {}
  locked<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.database.transaction(async (client) => {
      // Same lock as registration: a single race-free email budget.
      await client.query('SELECT pg_advisory_xact_lock(74102519)');
      await client.query(
        "DELETE FROM password_recovery_challenges WHERE created_at<now()-interval '24 hours'",
      );
      await client.query(
        "DELETE FROM password_recovery_notifications WHERE created_at<now()-interval '24 hours'",
      );
      await client.query(
        "DELETE FROM registration_events WHERE created_at<now()-interval '24 hours'",
      );
      return work(client);
    });
  }
  async find(
    client: PoolClient,
    id: string,
  ): Promise<RecoveryChallenge | undefined> {
    return (
      await client.query<RecoveryChallenge>(
        'SELECT * FROM password_recovery_challenges WHERE id=$1 FOR UPDATE',
        [id],
      )
    ).rows[0];
  }

  async reserveReset(
    grantDigest: string,
    reservationId: string,
  ): Promise<boolean> {
    return this.locked(async (client) => {
      const result = await client.query(
        `UPDATE password_recovery_challenges AS challenge
         SET reset_reservation_id=$2, reset_reserved_until=now()+interval '1 minute'
         FROM account_credentials AS credential
         WHERE challenge.grant_digest=$1 AND challenge.consumed_at IS NULL
           AND challenge.grant_expires_at>now()
           AND (challenge.reset_reserved_until IS NULL OR challenge.reset_reserved_until<=now())
           AND credential.account_id=challenge.account_id
           AND credential.password_hash=challenge.credential_hash
         RETURNING challenge.id`,
        [grantDigest, reservationId],
      );
      return result.rowCount === 1;
    });
  }

  async releaseReset(
    grantDigest: string,
    reservationId: string,
  ): Promise<void> {
    await this.locked(async (client) => {
      await client.query(
        `UPDATE password_recovery_challenges
         SET reset_reservation_id=NULL, reset_reserved_until=NULL
         WHERE grant_digest=$1 AND reset_reservation_id=$2`,
        [grantDigest, reservationId],
      );
    });
  }
}
