import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import {
  DatabaseService,
  POSTGRES_POOL,
} from '../src/database/database.service';
import { SessionService } from '../src/sessions/session.service';
import type { SessionGrant } from '../src/sessions/session.types';
import { RegistrationCrypto } from '../src/registration/registration-crypto.service';
import { registrationDatabase } from './registration-database';

interface Registration extends SessionGrant {
  laundryId: string;
}
describe('US-002.01 laundry registration HTTP and SQL', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof registrationDatabase>>['db'];
  let passwordHash: string;
  const oldKey = process.env.REGISTRATION_HMAC_KEY;
  const customer = 'e1000000-0000-4000-8000-000000000001';
  const owner = 'e1000000-0000-4000-8000-000000000002';
  const staff = 'e1000000-0000-4000-8000-000000000003';
  const admin = 'e1000000-0000-4000-8000-000000000004';
  const existingLaundry = 'e2000000-0000-4000-8000-000000000001';
  const password = 'Una lavandería para mi primera prueba';
  const input = {
    name: '  Lavandería Café  ',
    address: '  Carrera 15 # 93-20  ',
    addressComplement: ' Local 2 ',
    contactPhone: '300 123-4567',
    confirmExclusiveWork: true,
  };
  beforeAll(async () => {
    process.env.REGISTRATION_HMAC_KEY =
      'laundry-registration-test-only-key-32-bytes';
    const database = await registrationDatabase();
    db = database.db;
    const directory = join(__dirname, '../migrations');
    for (const name of readdirSync(directory)
      .filter((file) => file.endsWith('.sql'))
      .sort())
      await db.exec(readFileSync(join(directory, name), 'utf8'));
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(POSTGRES_POOL)
      .useValue(database.pool)
      .compile();
    app = fixture.createNestApplication();
    await app.init();
    passwordHash = await app
      .get<RegistrationCrypto>(RegistrationCrypto)
      .hashPassword(password);
  }, 30_000);
  beforeEach(async () => {
    await db.exec(
      'TRUNCATE accounts,laundries,registration_events,auth_attempts CASCADE',
    );
    for (const [id, email, role] of [
      [customer, 'laundry-customer@example.test', 'CUSTOMER'],
      [owner, 'laundry-owner@example.test', 'CUSTOMER'],
      [staff, 'laundry-staff@example.test', 'CUSTOMER'],
      [admin, 'laundry-admin@example.test', 'PLATFORM_ADMIN'],
    ])
      await db.query(
        'INSERT INTO accounts(id,email,platform_role) VALUES($1,$2,$3)',
        [id, email, role],
      );
    await db.query(
      'INSERT INTO account_credentials(account_id,password_hash) VALUES($1,$2)',
      [customer, passwordHash],
    );
    await db.query(
      "INSERT INTO account_identities(provider,subject,account_id) VALUES('google','retained-identity',$1)",
      [customer],
    );
    await db.query(
      "INSERT INTO laundries(id,name) VALUES($1,'Existing laundry')",
      [existingLaundry],
    );
    for (const [id, role] of [
      [owner, 'OWNER'],
      [staff, 'STAFF'],
    ])
      await db.query(
        'INSERT INTO laundry_memberships(laundry_id,account_id,role) VALUES($1,$2,$3)',
        [existingLaundry, id, role],
      );
  });
  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      await db?.close();
      if (oldKey === undefined) delete process.env.REGISTRATION_HMAC_KEY;
      else process.env.REGISTRATION_HMAC_KEY = oldKey;
    }
  });
  const token = async (id = customer) => {
    const database = app.get<DatabaseService>(DatabaseService);
    const grant = await database.transaction((client) =>
      app.get<SessionService>(SessionService).issue(client, id, 'android'),
    );
    return grant.sessionToken;
  };
  const register = (session: string, body: object = input) =>
    request(app.getHttpServer())
      .post('/laundries')
      .auth(session, { type: 'bearer' })
      .set('X-Client-Platform', 'android')
      .send(body);
  const get = (path: string, session: string) =>
    request(app.getHttpServer()).get(path).auth(session, { type: 'bearer' });

  it('atomically creates OWNER, preserves identity and credentials, audits consent and replaces all prior sessions', async () => {
    const first = await token(),
      second = await token();
    const before = (
      await db.query('SELECT id,email,created_at FROM accounts WHERE id=$1', [
        customer,
      ])
    ).rows;
    const response = await register(first).expect(201);
    const result = response.body as Registration;
    expect(response.headers['cache-control']).toBe('no-store');
    expect(result.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(
      (
        await db.query('SELECT id,email,created_at FROM accounts WHERE id=$1', [
          customer,
        ])
      ).rows,
    ).toEqual(before);
    expect(
      (
        await db.query(
          'SELECT password_hash FROM account_credentials WHERE account_id=$1',
          [customer],
        )
      ).rows,
    ).toEqual([{ password_hash: passwordHash }]);
    expect(
      (
        await db.query(
          'SELECT subject FROM account_identities WHERE account_id=$1',
          [customer],
        )
      ).rows,
    ).toEqual([{ subject: 'retained-identity' }]);
    expect(
      (
        await db.query('SELECT account_kind FROM accounts WHERE id=$1', [
          customer,
        ])
      ).rows,
    ).toEqual([{ account_kind: 'LAUNDRY' }]);
    expect(
      (
        await db.query(
          'SELECT laundry_id,role FROM laundry_memberships WHERE account_id=$1',
          [customer],
        )
      ).rows,
    ).toEqual([{ laundry_id: result.laundryId, role: 'OWNER' }]);
    expect(
      (
        await db.query(
          'SELECT laundry_id,owner_account_id,consent_version FROM laundry_registrations',
        )
      ).rows,
    ).toEqual([
      {
        laundry_id: result.laundryId,
        owner_account_id: customer,
        consent_version: 'exclusive-work-v1',
      },
    ]);
    await get('/auth/me', first).expect(401);
    await get('/auth/me', second).expect(401);
    expect(
      (await get('/auth/me', result.sessionToken).expect(200)).body as unknown,
    ).toMatchObject({
      id: customer,
      accountKind: 'LAUNDRY',
      memberships: [{ laundryId: result.laundryId, role: 'OWNER' }],
    });
    await get('/customer/access', result.sessionToken).expect(403);
    const details = (
      await get(`/laundries/${result.laundryId}`, result.sessionToken).expect(
        200,
      )
    ).body as unknown;
    expect(details).toMatchObject({
      name: 'Lavandería Café',
      address: 'Carrera 15 # 93-20',
      addressComplement: 'Local 2',
      contactPhone: '+573001234567',
    });
    await get(`/laundries/${existingLaundry}`, result.sessionToken).expect(403);
    await get(
      `/laundries/${result.laundryId}/staff-invitations`,
      result.sessionToken,
    ).expect(200);
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'laundry-customer@example.test', password })
      .expect(200);
    await get('/auth/me', (login.body as SessionGrant).sessionToken).expect(
      200,
    );
    expect(
      (
        await db.query('SELECT status FROM laundries WHERE id=$1', [
          result.laundryId,
        ])
      ).rows,
    ).toEqual([{ status: 'PENDING' }]);
  });

  it('requires explicit boolean consent without changing account, sessions or laundries', async () => {
    const session = await token();
    for (const value of [false, undefined, 'true', 1])
      await register(session, { ...input, confirmExclusiveWork: value }).expect(
        400,
      );
    expect(
      (await db.query('SELECT * FROM laundry_registrations')).rows,
    ).toHaveLength(0);
    expect((await db.query('SELECT * FROM laundries')).rows).toHaveLength(1);
    expect(
      (await get('/auth/me', session).expect(200)).body as unknown,
    ).toMatchObject({ accountKind: 'CUSTOMER' });
  });

  it('validates required fields, lengths, controls and phone and rejects assignment of identity, roles, state or city', async () => {
    const session = await token();
    for (const patch of [
      { name: '' },
      { name: 'x' },
      { name: 'x'.repeat(121) },
      { name: 'Test\u0000name' },
      { address: 'a' },
      { address: 'x'.repeat(201) },
      { address: null },
      { addressComplement: {} },
      { addressComplement: 'x'.repeat(121) },
      { contactPhone: '123' },
      { contactPhone: '+14155552671' },
      { role: 'OWNER' },
      { accountId: admin },
      { laundryId: existingLaundry },
      { status: 'ACTIVE' },
      { city: 'Medellín' },
      { accountKind: 'LAUNDRY' },
    ])
      await register(session, { ...input, ...patch }).expect(400);
    expect(
      (await db.query('SELECT * FROM laundry_registrations')).rows,
    ).toHaveLength(0);
    await get('/customer/access', session).expect(200);
  });

  it.each([owner, staff, admin])(
    'denies registration to work or platform administration accounts (%s)',
    async (id) => {
      await register(await token(id)).expect(403);
      expect(
        (await db.query('SELECT * FROM laundry_registrations')).rows,
      ).toHaveLength(0);
    },
  );

  it('denies guests and revoked sessions', async () => {
    await request(app.getHttpServer())
      .post('/laundries')
      .send(input)
      .expect(401);
    const session = await token();
    await db.exec('UPDATE auth_sessions SET revoked_at=now()');
    await register(session).expect(401);
  });

  it('creates only one laundry and event under concurrent submissions and retries', async () => {
    const session = await token();
    const responses = await Promise.all(
      Array.from({ length: 4 }, () => register(session)),
    );
    expect(responses.filter((result) => result.status === 201)).toHaveLength(1);
    expect(
      responses.filter(
        (result) => result.status === 401 || result.status === 403,
      ),
    ).toHaveLength(3);
    expect((await db.query('SELECT * FROM laundries')).rows).toHaveLength(2);
    expect(
      (await db.query('SELECT * FROM laundry_registrations')).rows,
    ).toHaveLength(1);
    const result = responses.find((response) => response.status === 201)!
      .body as Registration;
    await register(session).expect(401);
    await register(result.sessionToken).expect(403);
  });

  it.each(['audit', 'session'])(
    'rolls back every change when %s persistence fails, then permits a clean retry',
    async (failure) => {
      const session = await token();
      const sessions = app.get<SessionService>(SessionService);
      const spy =
        failure === 'session'
          ? jest
              .spyOn(sessions, 'issue')
              .mockRejectedValueOnce(new Error('private session failure'))
          : undefined;
      if (failure === 'audit')
        await db.exec(
          'ALTER TABLE laundry_registrations ADD CONSTRAINT simulated_failure CHECK (false)',
        );
      try {
        const failed = await register(session).expect(503);
        expect(JSON.stringify(failed.body)).not.toContain('private');
        expect(
          (await db.query('SELECT * FROM laundry_registrations')).rows,
        ).toHaveLength(0);
        expect((await db.query('SELECT * FROM laundries')).rows).toHaveLength(
          1,
        );
        expect(
          (
            await db.query(
              'SELECT * FROM laundry_memberships WHERE account_id=$1',
              [customer],
            )
          ).rows,
        ).toHaveLength(0);
        await get('/customer/access', session).expect(200);
      } finally {
        spy?.mockRestore();
        if (failure === 'audit')
          await db.exec(
            'ALTER TABLE laundry_registrations DROP CONSTRAINT simulated_failure',
          );
      }
      await register(session).expect(201);
    },
  );

  it('does not expose another laundry to staff, customers or administrators and cannot reverse a work account', async () => {
    for (const id of [staff, customer, admin])
      await get(`/laundries/${existingLaundry}`, await token(id)).expect(403);
    const result = (
      await register(await token(), {
        ...input,
        addressComplement: '',
        contactPhone: '+57 (601) 234-5678',
      }).expect(201)
    ).body as Registration;
    expect(
      (
        await get(`/laundries/${result.laundryId}`, result.sessionToken).expect(
          200,
        )
      ).body as unknown,
    ).toMatchObject({ addressComplement: null, contactPhone: '+576012345678' });
    await expect(
      db.query("UPDATE accounts SET account_kind='CUSTOMER' WHERE id=$1", [
        customer,
      ]),
    ).rejects.toThrow();
  });
});

describe('US-002.01 migration 010', () => {
  it('preserves legacy laundries and memberships without inventing contact details', async () => {
    const { db } = await registrationDatabase();
    try {
      const directory = join(__dirname, '../migrations');
      for (const name of readdirSync(directory)
        .filter((file) => file.endsWith('.sql') && file < '010')
        .sort())
        await db.exec(readFileSync(join(directory, name), 'utf8'));
      await db.exec("INSERT INTO laundries(name) VALUES('Legacy');");
      const before = (await db.query('SELECT * FROM laundries')).rows[0];
      await db.exec(
        readFileSync(join(directory, '010_laundry_registration.sql'), 'utf8'),
      );
      expect((await db.query('SELECT * FROM laundries')).rows).toEqual([
        {
          ...before,
          address: null,
          address_complement: null,
          contact_phone: null,
        },
      ]);
      expect(
        (await db.query('SELECT * FROM laundry_registrations')).rows,
      ).toHaveLength(0);
    } finally {
      await db.close();
    }
  }, 30_000);
});
