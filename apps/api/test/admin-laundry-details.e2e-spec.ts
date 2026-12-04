import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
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
import { registrationDatabase } from './registration-database';

describe('US-002.04 administrative laundry details', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof registrationDatabase>>['db'];
  let database: DatabaseService;
  let sessions: SessionService;
  const oldKey = process.env.REGISTRATION_HMAC_KEY;
  const admin = 'a4000000-0000-4000-8000-000000000001';
  const owner = 'a4000000-0000-4000-8000-000000000002';
  const staff = 'a4000000-0000-4000-8000-000000000003';
  const customer = 'a4000000-0000-4000-8000-000000000004';
  const laundry = 'a4000000-0000-4000-8000-000000000005';
  const legacy = 'a4000000-0000-4000-8000-000000000006';
  const base = `/admin/laundries/${laundry}`;
  const contacts = {
    address: 'Calle 80 # 20-30',
    addressComplement: 'Local 4',
    contactPhone: '+573001234567',
  };
  const token = async (id = admin) =>
    (await database.transaction((client) => sessions.issue(client, id, 'web')))
      .sessionToken;
  const get = (path: string, session: string) =>
    request(app.getHttpServer()).get(path).auth(session, { type: 'bearer' });

  beforeAll(async () => {
    process.env.REGISTRATION_HMAC_KEY =
      'laundry-details-test-only-key-32-bytes';
    const isolated = await registrationDatabase();
    db = isolated.db;
    const directory = join(__dirname, '../migrations');
    for (const file of readdirSync(directory)
      .filter((name) => name.endsWith('.sql'))
      .sort())
      await db.exec(readFileSync(join(directory, file), 'utf8'));
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(POSTGRES_POOL)
      .useValue(isolated.pool)
      .compile();
    app = fixture.createNestApplication();
    await app.init();
    database = app.get(DatabaseService);
    sessions = app.get(SessionService);
  }, 30_000);

  beforeEach(async () => {
    await db.exec('TRUNCATE accounts,laundries,auth_attempts CASCADE');
    for (const id of [admin, owner, staff, customer])
      await db.query(
        'INSERT INTO accounts(id,email,platform_role) VALUES($1,$2,$3)',
        [
          id,
          `${id}@example.test`,
          id === admin ? 'PLATFORM_ADMIN' : 'CUSTOMER',
        ],
      );
    await db.query(
      `INSERT INTO laundries(id,name,address,address_complement,contact_phone)
       VALUES($1,'Lavandería Norte',$2,$3,$4)`,
      [
        laundry,
        contacts.address,
        contacts.addressComplement,
        contacts.contactPhone,
      ],
    );
    await db.query('INSERT INTO laundries(id,name) VALUES($1,$2)', [
      legacy,
      'Lavandería histórica',
    ]);
    for (const [id, role] of [
      [owner, 'OWNER'],
      [staff, 'STAFF'],
    ])
      await db.query(
        'INSERT INTO laundry_memberships(laundry_id,account_id,role) VALUES($1,$2,$3)',
        [laundry, id, role],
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

  it('returns only the selected establishment data and operational fields, never account credentials', async () => {
    const session = await token();
    const response = await get(base, session).expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body as unknown).toEqual({
      id: laundry,
      name: 'Lavandería Norte',
      ...contacts,
      status: 'PENDING',
      version: 0,
      createdAt: expect.any(String) as string,
      updatedAt: expect.any(String) as string,
      canReceiveNewOrders: false,
      allowedTransitions: ['ACTIVE'],
    });
    // Even a valid token and account email from the same request stay out of the payload.
    expect(JSON.stringify(response.body)).not.toContain(session);
    expect(JSON.stringify(response.body)).not.toContain(
      `${admin}@example.test`,
    );
  });

  it('returns explicit nulls for historical establishments and never reuses another laundry contact', async () => {
    const session = await token();
    await get(base, session).expect(200);
    const response = await get(`/admin/laundries/${legacy}`, session).expect(
      200,
    );
    expect(response.body as unknown).toMatchObject({
      id: legacy,
      name: 'Lavandería histórica',
      address: null,
      addressComplement: null,
      contactPhone: null,
    });
    expect(JSON.stringify(response.body)).not.toContain(contacts.contactPhone);
  });

  it.each([owner, staff, customer])(
    'denies administrative details for non-admin %s even with a laundry membership',
    async (id) => {
      const response = await get(base, await token(id)).expect(403);
      expect(JSON.stringify(response.body)).not.toContain(
        contacts.contactPhone,
      );
    },
  );

  it('denies absent, revoked and expired sessions on the detail endpoint', async () => {
    await request(app.getHttpServer()).get(base).expect(401);
    const revoked = await token();
    await db.exec('UPDATE auth_sessions SET revoked_at=now()');
    await get(base, revoked).expect(401);
    const expired = await token();
    await db.exec(
      "UPDATE auth_sessions SET expires_at=now()-interval '1 second' WHERE revoked_at IS NULL",
    );
    await get(base, expired).expect(401);
  });

  it('validates identifiers and returns 404 for an unknown establishment', async () => {
    const session = await token();
    await get('/admin/laundries/not-a-uuid', session).expect(400);
    await get(`/admin/laundries/${randomUUID()}`, session).expect(404);
  });

  it('keeps contacts out of search results and status-change responses while preserving them on detail refresh', async () => {
    const session = await token();
    const list = await get('/admin/laundries?q=Norte', session).expect(200);
    expect((list.body as { items: unknown[] }).items).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toMatch(
      /address|contactPhone|email|password|token/i,
    );
    const change = await request(app.getHttpServer())
      .patch(`${base}/operating-status`)
      .auth(session, { type: 'bearer' })
      .send({
        status: 'ACTIVE',
        expectedVersion: 0,
        reason: 'Verificación del establecimiento',
        requestId: randomUUID(),
        confirm: true,
      })
      .expect(200);
    expect(
      JSON.stringify((change.body as { laundry: unknown }).laundry),
    ).not.toMatch(/address|contactPhone/);
    const detail = await get(base, session).expect(200);
    expect(detail.body as unknown).toMatchObject({
      ...contacts,
      status: 'ACTIVE',
      version: 1,
      canReceiveNewOrders: true,
      allowedTransitions: ['SUSPENDED'],
    });
  });
});
