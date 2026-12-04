import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { registrationDatabase } from './registration-database';

describe('US-001.03 migration 009 reset reservations', () => {
  it('preserves existing credentials and grants and requires complete reservation state', async () => {
    const { db } = await registrationDatabase();
    try {
      const directory = join(__dirname, '../migrations');
      for (const name of readdirSync(directory)
        .filter((file) => file.endsWith('.sql') && file < '009')
        .sort())
        await db.exec(readFileSync(join(directory, name), 'utf8'));
      await db.exec(`
        INSERT INTO accounts(id,email) VALUES('d1000000-0000-4000-8000-000000000001','migration@example.test');
        INSERT INTO account_credentials(account_id,password_hash) VALUES('d1000000-0000-4000-8000-000000000001','existing-hash');
        INSERT INTO password_recovery_challenges(id,email,account_id,credential_hash,otp_digest,expires_at,grant_digest,grant_expires_at)
        VALUES('d2000000-0000-4000-8000-000000000001','migration@example.test','d1000000-0000-4000-8000-000000000001','existing-hash',repeat('0',64),now()+interval '10 minutes',repeat('1',64),now()+interval '5 minutes');
      `);
      const before = (
        await db.query('SELECT * FROM password_recovery_challenges')
      ).rows[0];
      await db.exec(
        readFileSync(
          join(directory, '009_password_reset_reservations.sql'),
          'utf8',
        ),
      );
      expect(
        (await db.query('SELECT * FROM password_recovery_challenges')).rows,
      ).toEqual([
        {
          ...before,
          reset_reservation_id: null,
          reset_reserved_until: null,
        },
      ]);
      expect(
        (await db.query('SELECT password_hash FROM account_credentials')).rows,
      ).toEqual([{ password_hash: 'existing-hash' }]);
      await expect(
        db.exec(
          "UPDATE password_recovery_challenges SET reset_reservation_id='d3000000-0000-4000-8000-000000000001'",
        ),
      ).rejects.toThrow();
      await expect(
        db.exec(
          "UPDATE password_recovery_challenges SET reset_reserved_until=now()+interval '1 minute'",
        ),
      ).rejects.toThrow();
    } finally {
      await db.close();
    }
  }, 30_000);
});
