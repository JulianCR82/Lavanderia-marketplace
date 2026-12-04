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
import { AdminLaundryService } from '../src/laundries/admin-laundry.service';
import { LaundryOperationsService } from '../src/laundries/laundry-operations.service';
import type { LaundryStatus } from '../src/laundries/laundry-status.types';
import { registrationDatabase } from './registration-database';
import { StaffMailer } from '../src/staff/staff-mailer';

describe('US-002.03 administrative operating status', () => {
  let app: INestApplication<App>;
  let db: Awaited<ReturnType<typeof registrationDatabase>>['db'];
  let database: DatabaseService;
  let sessions: SessionService;
  const oldKey = process.env.REGISTRATION_HMAC_KEY;
  const admin = 'f1000000-0000-4000-8000-000000000001';
  const otherAdmin = 'f1000000-0000-4000-8000-000000000002';
  const owner = 'f1000000-0000-4000-8000-000000000003';
  const staff = 'f1000000-0000-4000-8000-000000000004';
  const customer = 'f1000000-0000-4000-8000-000000000005';
  const laundry = 'f2000000-0000-4000-8000-000000000001';
  const otherLaundry = 'f2000000-0000-4000-8000-000000000002';
  const base = `/admin/laundries/${laundry}`;
  const input = (status: LaundryStatus = 'ACTIVE', expectedVersion = 0) => ({
    status,
    expectedVersion,
    reason: 'Revisión operativa confirmada',
    requestId: randomUUID(),
    confirm: true,
  });
  const token = async (id = admin) =>
    (await database.transaction((client) => sessions.issue(client, id, 'web')))
      .sessionToken;
  const get = (path: string, session: string) =>
    request(app.getHttpServer()).get(path).auth(session, { type: 'bearer' });
  const change = (session: string, body: object = input(), id = laundry) =>
    request(app.getHttpServer())
      .patch(`/admin/laundries/${id}/operating-status`)
      .auth(session, { type: 'bearer' })
      .send(body);
  beforeAll(async () => {
    process.env.REGISTRATION_HMAC_KEY =
      'operating-status-test-only-key-32-bytes';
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
      .overrideProvider(StaffMailer)
      .useValue({ send: jest.fn().mockResolvedValue(undefined) })
      .compile();
    app = fixture.createNestApplication();
    await app.init();
    database = app.get(DatabaseService);
    sessions = app.get(SessionService);
  }, 30_000);
  beforeEach(async () => {
    await db.exec('TRUNCATE accounts,laundries,auth_attempts CASCADE');
    for (const id of [admin, otherAdmin, owner, staff, customer])
      await db.query(
        'INSERT INTO accounts(id,email,platform_role,display_name) VALUES($1,$2,$3,$4)',
        [
          id,
          `${id}@example.test`,
          [admin, otherAdmin].includes(id) ? 'PLATFORM_ADMIN' : 'CUSTOMER',
          id === admin ? 'Administración Uno' : 'Otra cuenta',
        ],
      );
    for (const [id, name] of [
      [laundry, 'Lavandería Norte'],
      [otherLaundry, 'Lavandería Sur'],
    ])
      await db.query('INSERT INTO laundries(id,name) VALUES($1,$2)', [
        id,
        name,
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

  it('activates, suspends and reactivates atomically with an attributable audit trail', async () => {
    const session = await token();
    for (const [index, status] of (
      ['ACTIVE', 'SUSPENDED', 'ACTIVE'] as const
    ).entries()) {
      const response = await change(session, input(status, index)).expect(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body as unknown).toMatchObject({
        laundry: {
          id: laundry,
          status,
          version: index + 1,
          canReceiveNewOrders: status === 'ACTIVE',
        },
        event: {
          actorId: admin,
          actorName: 'Administración Uno',
          newStatus: status,
          newVersion: index + 1,
          reason: 'Revisión operativa confirmada',
        },
        replayed: false,
      });
    }
    const history = await get(`${base}/status-history`, session).expect(200);
    const items = (history.body as { items: { createdAt: string }[] }).items;
    expect(items).toHaveLength(3);
    expect(
      items.every((entry) => Number.isFinite(Date.parse(entry.createdAt))),
    ).toBe(true);
    expect(JSON.stringify(history.body)).not.toMatch(
      /password_hash|token_hash|sessionToken|contactPhone/,
    );
  });
  it.each([owner, staff, customer])(
    'denies every administrative operation to non-admin %s',
    async (id) => {
      const session = await token(id);
      for (const path of ['/admin/laundries', base, `${base}/status-history`])
        await get(path, session).expect(403);
      await change(session).expect(403);
      expect(
        (await db.query('SELECT * FROM laundry_status_events')).rows,
      ).toHaveLength(0);
    },
  );
  it('denies guests and revoked sessions', async () => {
    await request(app.getHttpServer()).get('/admin/laundries').expect(401);
    await request(app.getHttpServer())
      .patch(`${base}/operating-status`)
      .send(input())
      .expect(401);
    const session = await token();
    await db.exec('UPDATE auth_sessions SET revoked_at=now()');
    await change(session).expect(401);
  });
  it('strictly validates consent, reason, version, status and server-controlled fields', async () => {
    const session = await token();
    for (const patch of [
      { confirm: false },
      { confirm: 'true' },
      { confirm: undefined },
      { reason: 'corto' },
      { reason: 'x'.repeat(501) },
      { reason: 'Una razón\u0000inválida' },
      { status: 'CLOSED' },
      { expectedVersion: -1 },
      { expectedVersion: '0' },
      { requestId: 'invalid' },
      { actorId: otherAdmin },
      { newVersion: 20 },
    ])
      await change(session, { ...input(), ...patch }).expect(400);
    await get('/admin/laundries?status=BAD', session).expect(400);
    await get('/admin/laundries?cursor=bad', session).expect(400);
    await get('/admin/laundries?q=' + 'x'.repeat(101), session).expect(400);
    expect(
      (await db.query('SELECT * FROM laundry_status_events')).rows,
    ).toHaveLength(0);
  });
  it('rejects invalid transitions and missing resources', async () => {
    const session = await token();
    await change(session, input('SUSPENDED')).expect(409);
    await change(session, input('PENDING')).expect(409);
    await change(session, input(), randomUUID()).expect(404);
    await get(`/admin/laundries/${randomUUID()}`, session).expect(404);
    await change(session).expect(200);
    await change(session, input('PENDING', 1)).expect(409);
  });
  it('replays the same request once and rejects reuse with a different payload or laundry', async () => {
    const session = await token();
    const body = input();
    await change(session, body).expect(200);
    expect(
      (await change(session, body).expect(200)).body as unknown,
    ).toMatchObject({ replayed: true, laundry: { version: 1 } });
    await change(session, {
      ...body,
      reason: 'Otro motivo suficientemente largo',
    }).expect(409);
    await change(session, body, otherLaundry).expect(409);
    expect(
      (await db.query('SELECT * FROM laundry_status_events')).rows,
    ).toHaveLength(1);
    await change(session, input('SUSPENDED', 1)).expect(200);
    expect(
      (await change(session, body).expect(200)).body as unknown,
    ).toMatchObject({
      replayed: true,
      laundry: { status: 'SUSPENDED', version: 2 },
      event: { newStatus: 'ACTIVE' },
    });
  });
  it('allows only one concurrent change and rejects stale versions even after returning to the same status', async () => {
    const first = await token(),
      second = await token(otherAdmin);
    const results = await Promise.all([change(first), change(second)]);
    expect(results.map((response) => response.status).sort()).toEqual([
      200, 409,
    ]);
    await change(first, input('SUSPENDED', 1)).expect(200);
    await change(second, input('ACTIVE', 2)).expect(200);
    const stale = await change(first, input('SUSPENDED', 1)).expect(409);
    expect(stale.body as unknown).toMatchObject({ code: 'STATUS_CONFLICT' });
    expect(
      (await db.query('SELECT * FROM laundry_status_events')).rows,
    ).toHaveLength(3);
  });
  it('serializes concurrent retries with the same actor and request ID', async () => {
    const session = await token();
    const body = input();
    const results = await Promise.all([
      change(session, body),
      change(session, body),
    ]);
    expect(results.map((response) => response.status)).toEqual([200, 200]);
    expect(
      results
        .map((response) => (response.body as { replayed: boolean }).replayed)
        .sort(),
    ).toEqual([false, true]);
    expect(
      (await db.query('SELECT * FROM laundry_status_events')).rows,
    ).toHaveLength(1);
  });
  it('paginates audit records in version order without duplicates', async () => {
    const session = await token();
    for (let version = 0; version < 22; version++)
      await change(
        session,
        input(version % 2 === 0 ? 'ACTIVE' : 'SUSPENDED', version),
      ).expect(200);
    const first = (await get(`${base}/status-history`, session).expect(200))
      .body as { items: { newVersion: number }[]; nextCursor: string };
    const last = (
      await get(
        `${base}/status-history?cursor=${first.nextCursor}`,
        session,
      ).expect(200)
    ).body as { items: { newVersion: number }[]; nextCursor: null };
    expect(first.items.map((event) => event.newVersion)).toEqual(
      Array.from({ length: 20 }, (_, index) => 22 - index),
    );
    expect(last.items.map((event) => event.newVersion)).toEqual([2, 1]);
    expect(last.nextCursor).toBeNull();
  });
  it('rolls back the state and version if audit persistence fails', async () => {
    const session = await token();
    const before = (
      await db.query('SELECT * FROM laundries WHERE id=$1', [laundry])
    ).rows;
    await db.exec(
      'ALTER TABLE laundry_status_events ADD CONSTRAINT simulated_failure CHECK(false)',
    );
    try {
      const failed = await change(session).expect(503);
      expect(JSON.stringify(failed.body)).not.toContain('simulated_failure');
      expect(
        (await db.query('SELECT * FROM laundries WHERE id=$1', [laundry])).rows,
      ).toEqual(before);
    } finally {
      await db.exec(
        'ALTER TABLE laundry_status_events DROP CONSTRAINT simulated_failure',
      );
    }
    await change(session).expect(200);
  });
  it('rechecks session and administrator role inside the write transaction', async () => {
    const context = await sessions.resolve(await token());
    const service = app.get(AdminLaundryService);
    await db.query('UPDATE auth_sessions SET revoked_at=now() WHERE id=$1', [
      context.sessionId,
    ]);
    await expect(
      service.changeStatus(context, laundry, input()),
    ).rejects.toMatchObject({ status: 401 });
    const fresh = await sessions.resolve(await token());
    await db.query("UPDATE accounts SET platform_role='CUSTOMER' WHERE id=$1", [
      admin,
    ]);
    await expect(
      service.changeStatus(fresh, laundry, input()),
    ).rejects.toMatchObject({ status: 403 });
  });
  it('keeps work sessions, tenant access and OWNER team consultation while suspended', async () => {
    const session = await token(),
      ownerSession = await token(owner),
      staffSession = await token(staff);
    await change(session).expect(200);
    await change(session, input('SUSPENDED', 1)).expect(200);
    for (const member of [ownerSession, staffSession]) {
      await get(`/laundries/${laundry}/access`, member).expect(200);
      await get('/auth/me', member).expect(200);
      await get(`/laundries/${otherLaundry}/access`, member).expect(403);
    }
    await get(`/laundries/${laundry}/staff-invitations`, ownerSession).expect(
      200,
    );
    const invited = await request(app.getHttpServer())
      .post(`/laundries/${laundry}/staff-invitations`)
      .auth(ownerSession, { type: 'bearer' })
      .send({ email: 'new-staff@example.test' })
      .expect(201);
    await request(app.getHttpServer())
      .delete(
        `/laundries/${laundry}/staff-invitations/${(invited.body as { id: string }).id}`,
      )
      .auth(ownerSession, { type: 'bearer' })
      .expect(204);
    await get(`/laundries/${laundry}/staff-invitations`, staffSession).expect(
      403,
    );
    expect(
      (await get(`/laundries/${laundry}`, ownerSession).expect(200))
        .body as unknown,
    ).toMatchObject({ status: 'SUSPENDED', canReceiveNewOrders: false });
    await get(`/laundries/${laundry}/access`, session).expect(403);
  });
  it('admits new operations only in ACTIVE, using the caller transaction', async () => {
    const gate = app.get(LaundryOperationsService);
    const admit = () =>
      database.transaction((client) =>
        gate.assertCanReceiveNewOrders(client, laundry),
      );
    await expect(admit()).rejects.toMatchObject({ status: 409 });
    const session = await token();
    await change(session).expect(200);
    await expect(admit()).resolves.toBeUndefined();
    await change(session, input('SUSPENDED', 1)).expect(200);
    await expect(admit()).rejects.toMatchObject({ status: 409 });
    await expect(
      database.transaction((client) =>
        gate.assertCanReceiveNewOrders(client, randomUUID()),
      ),
    ).rejects.toMatchObject({ status: 404 });
  });
  (process.env.REGISTRATION_TEST_POSTGRES === '1' ? it : it.skip)(
    'serializes suspension behind an admitted operation until its transaction commits',
    async () => {
      const session = await token();
      await change(session).expect(200);
      const context = await sessions.resolve(session);
      let signalReady!: () => void, release!: () => void;
      const ready = new Promise<void>((resolve) => {
        signalReady = resolve;
      });
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      const operation = database.transaction(async (client) => {
        await app
          .get(LaundryOperationsService)
          .assertCanReceiveNewOrders(client, laundry);
        signalReady();
        await hold;
      });
      await ready;
      const suspension = app
        .get(AdminLaundryService)
        .changeStatus(context, laundry, input('SUSPENDED', 1));
      try {
        let waiting = false;
        for (let attempt = 0; attempt < 250 && !waiting; attempt++) {
          waiting = (
            await database.query<{ waiting: boolean }>(
              `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%FROM laundries l WHERE l.id=%FOR UPDATE%') AS waiting`,
            )
          ).rows[0].waiting;
          if (!waiting) await new Promise((resolve) => setTimeout(resolve, 20));
        }
        expect(waiting).toBe(true);
        expect(
          (
            await db.query('SELECT status FROM laundries WHERE id=$1', [
              laundry,
            ])
          ).rows,
        ).toEqual([{ status: 'ACTIVE' }]);
      } finally {
        release();
        await operation;
        await suspension;
      }
      expect(
        (await db.query('SELECT status FROM laundries WHERE id=$1', [laundry]))
          .rows,
      ).toEqual([{ status: 'SUSPENDED' }]);
    },
    10_000,
  );
  it('filters and paginates lists without exposing contacts, and scopes history cursors', async () => {
    for (let i = 0; i < 25; i++)
      await db.query('INSERT INTO laundries(name) VALUES($1)', [
        `Sucursal ${i}`,
      ]);
    const session = await token();
    const first = (
      await get('/admin/laundries?q=Sucursal&status=PENDING', session).expect(
        200,
      )
    ).body as { items: { id: string }[]; nextCursor: string };
    expect(first.items).toHaveLength(20);
    const next = (
      await get(
        `/admin/laundries?q=Sucursal&status=PENDING&cursor=${first.nextCursor}`,
        session,
      ).expect(200)
    ).body as { items: { id: string }[]; nextCursor: null };
    expect(next.items).toHaveLength(5);
    expect(next.nextCursor).toBeNull();
    expect(
      new Set([...first.items, ...next.items].map((item) => item.id)).size,
    ).toBe(25);
    const result = (await change(session).expect(200)).body as {
      event: { id: string };
    };
    const foreign = await get(
      `/admin/laundries/${otherLaundry}/status-history?cursor=${result.event.id}`,
      session,
    ).expect(200);
    expect(foreign.body as unknown).toMatchObject({ items: [] });
    const filtered = await get(
      '/admin/laundries?status=ACTIVE&q=norte',
      session,
    ).expect(200);
    expect((filtered.body as { items: unknown[] }).items).toHaveLength(1);
    expect(JSON.stringify(filtered.body)).not.toMatch(
      /contactPhone|password|token|address/,
    );
  });
});

describe('US-002.03 migration 011', () => {
  it('preserves existing statuses and memberships with version zero and an empty audit trail', async () => {
    const { db } = await registrationDatabase();
    try {
      const directory = join(__dirname, '../migrations');
      for (const file of readdirSync(directory)
        .filter((name) => name.endsWith('.sql') && name < '011')
        .sort())
        await db.exec(readFileSync(join(directory, file), 'utf8'));
      for (const status of ['PENDING', 'ACTIVE', 'SUSPENDED'])
        await db.query(
          'INSERT INTO laundries(name,status) VALUES($1::text,$2::laundry_status)',
          [status, status],
        );
      const before = (await db.query('SELECT * FROM laundries ORDER BY id'))
        .rows;
      await db.exec(
        readFileSync(
          join(directory, '011_laundry_operating_status.sql'),
          'utf8',
        ),
      );
      expect(
        (await db.query('SELECT * FROM laundries ORDER BY id')).rows,
      ).toEqual(before.map((row) => ({ ...row, status_version: 0 })));
      expect(
        (await db.query('SELECT * FROM laundry_status_events')).rows,
      ).toHaveLength(0);
    } finally {
      await db.close();
    }
  }, 30_000);
});
