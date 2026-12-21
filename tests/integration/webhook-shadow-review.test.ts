import {
  readDashboard,
  readPeriodDashboard,
} from '../../apps/api/dist/owner/infrastructure/dashboard.js';
import { expect, it } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import { NightlyShadow } from '../../apps/api/dist/owner/infrastructure/nightly-shadow.js';
import { PostgresShadowReader } from '../../apps/api/dist/owner/infrastructure/shadow-reader.js';
import { TelegramReporting } from '../../apps/api/dist/owner/infrastructure/telegram-reporting.js';
import type { TelegramBotClient } from '../../apps/api/dist/owner/infrastructure/telegram-client.js';

it.each([false, true])(
  'preserves original day and counts each review once (independent %s)',
  async (independent) => {
    const pg = await startPostgres();
    const db = createOwnerDataSource(pg.getConnectionUri());
    try {
      await db.initialize();
      await db.runMigrations();
      const [pkg] = await db.query<
        { id: string }[]
      >(`INSERT INTO fair_atomic_packages
      (source_instance_id,name,package_bytes,duration_days,amount_toman)
      VALUES('primary','Pilot 50',53687091200,30,100000) RETURNING id::text`);
      const [batch] = await db.query<
        { id: string }[]
      >(`INSERT INTO pasarguard_webhook_batches
      (source_instance_id,received_at,payload_hash,event_count,processing_status)
      VALUES('primary',now(),repeat('a',64),4,'NORMALIZED') RETURNING id::text`);
      const ids: string[] = [];
      for (const [i, admin, day, action] of [
        [0, 17, 20, 'user_updated'],
        [1, 17, 20, 'data_usage_reset'],
        [2, 18, 20, 'user_created'],
        [3, 17, 21, 'user_created'],
      ] as const) {
        const [event] = await db.query<{ id: string }[]>(
          `INSERT INTO pasarguard_events
        (batch_id,batch_index,source_instance_id,semantic_fingerprint,action,external_user_id,
        username,user_status,data_limit_bytes,used_traffic_bytes,lifetime_used_bytes,billing_admin_id,
        billing_admin_username,source_enqueued_at,event_status,first_seen_at,last_seen_at,on_hold_expire_duration_seconds)
        VALUES($1,$2,'primary',$3,$4,900,'sample','on_hold',53687091200,0,0,$5,'admin',$6,'READY_FOR_ACCOUNTING',$6,$6,2592000)
        RETURNING id::text`,
          [
            batch!.id,
            i,
            String(i + 1).padStart(64, '0'),
            action,
            admin,
            `2026-11-${day}T12:0${i}:00Z`,
          ],
        );
        ids.push(event!.id);
      }
      const nightly = new NightlyShadow(db, 'UTC');
      await nightly.run(new Date('2026-11-22T02:20:00Z'));
      const reader = new PostgresShadowReader(db, 'UTC');
      const filter = {
        admin: null,
        source: 'primary',
        reason: null,
        date: null,
        limit: 25,
        offset: 0,
      };
      if (independent) {
        const grouped = await reader.ambiguities({
          ...filter,
          grouped: true,
          limit: 1,
          search: 'SAMPLE',
        });
        expect(grouped.nextOffset).toBe(1);
        expect(
          (
            await reader.ambiguities({
              ...filter,
              grouped: true,
              limit: 1,
              search: 'missing',
            })
          ).rows,
        ).toEqual([]);
        expect(
          (
            await reader.ambiguities({
              ...filter,
              grouped: true,
              limit: 1,
              admin: '17',
              date: '1405-08-29',
            })
          ).rows,
        ).toHaveLength(2);
        const items = ids.map((eventId, i) => ({
          eventId,
          id: crypto.randomUUID(),
          packageId: i < 2 ? pkg!.id : null,
          rateAssignmentId: null,
          amountToman: i < 2 ? '100000' : '0',
          bytes: i < 2 ? '53687091200' : '0',
        }));
        expect(await reader.decideEvents([items[0]!, items[0]!])).toBe(false);
        expect(
          await reader.decideEvents([
            items[0]!,
            { ...items[1]!, amountToman: '1' },
          ]),
        ).toBe(false);
        expect((await reader.badges())?.ambiguities).toBe('4');
        expect(await reader.decideEvents([items[0]!])).toBe(true);
        expect((await reader.badges())?.ambiguities).toBe('3');
        expect(await reader.decideEvents(items)).toBe(true);
        expect(await reader.decideEvents(items)).toBe(true);
        expect((await reader.badges())?.ambiguities).toBe('0');
        expect(
          (await reader.dayReports(filter)).map((r) => r.amountToman).sort(),
        ).toEqual(['0', '0', '200000']);
        const yesterday = await readPeriodDashboard(
          db,
          'Asia/Tehran',
          'day',
          1,
          'SATURDAY',
          new Date('2026-11-21T21:00:00Z'),
        );
        expect(yesterday.days).toEqual(['1405-08-30']);
        expect(yesterday.rows.find((r) => r.admin === null)?.amount).toBe('0');
        expect(yesterday.comparison.find((r) => r.admin === null)?.amount).toBe(
          '200000',
        );
        return;
      }
      const key = crypto.randomUUID();
      expect(await reader.review(key, ids.slice(0, 2), pkg!.id)).toBe(true);
      expect(await reader.review(key, ids.slice(0, 2), pkg!.id)).toBe(true);
      expect(await reader.review(crypto.randomUUID(), [ids[0]!], pkg!.id)).toBe(
        false,
      );
      const days = await reader.dayReports(filter);
      expect(days).toHaveLength(3);
      const snapshot = await readDashboard(
        db,
        'UTC',
        '7',
        new Date('2026-11-22T02:20:00Z'),
      );
      expect(snapshot?.rows.filter((r) => r.admin === null)).toHaveLength(2);
      expect(snapshot?.rows.find((r) => r.admin === '17')).toMatchObject({
        amount: '100000',
        bytes: '53687091200',
        created: '0',
        renewed: '100000',
        pending: 1,
      });
      expect(await reader.badges()).toEqual({ issues: '0', ambiguities: '2' });
      const resolvedDay = days.find((d) => d.pending === 0)!.day;
      for (const period of ['week', 'month'] as const) {
        const report = await reader.dayReports(
          { ...filter, date: resolvedDay },
          period,
        );
        expect(report.find((d) => d.admin === '17')?.amountToman).toBe(
          '100000',
        );
      }
      expect(await reader.summary('primary')).toMatchObject({
        pendingDays: '2',
        ambiguityCount: '2',
      });
      expect(days.filter((d) => d.pending === 0)).toEqual([
        expect.objectContaining({
          admin: '17',
          amountToman: '100000',
          soldBytes: '53687091200',
        }),
      ]);
      expect(await reader.review(crypto.randomUUID(), [ids[2]!], null)).toBe(
        true,
      );
      expect(
        (await reader.dayReports(filter)).filter((d) => d.pending > 0),
      ).toHaveLength(1);
      const range = {
        admin: '17',
        from: resolvedDay,
        to: resolvedDay,
        offset: 0,
        limit: 25,
      };
      for (const view of ['admins', 'day', 'week', 'month'] as const) {
        const report = await reader.liveReport({ ...range, view });
        expect(report.rows).toHaveLength(1);
        expect(report.rows[0]).toMatchObject({
          bytes: '53687091200',
          amount: '100000',
          pending: 0,
        });
      }
      await db.query(
        `INSERT INTO fair_telegram_recipients
       (source_instance_id,billing_admin_id,username,synced_chat_id,disabled)
       VALUES('primary',17,'sample-admin',170001,false)`,
      );
      const service = new TelegramReporting(
        db,
        { configured: true } as TelegramBotClient,
        null,
        '-100123450001',
        'UTC',
        'SATURDAY',
        '00:50',
        '23:50',
      );
      expect((await service.status()).enabled).toBe(false);
      const queued = await service.queueOne('17', 'day', resolvedDay, 'admin');
      expect(queued.deliveries).toEqual([
        { role: 'ADMIN', chatId: '170001', status: 'PENDING' },
      ]);
      const [closed] = await db.query<{ status: string }[]>(
        `SELECT status FROM fair_shadow_days
       WHERE billing_admin_id=17 AND local_day=$1`,
        [resolvedDay],
      );
      expect(closed?.status).toBe('PENDING_REVIEW');
      const details = await reader.liveReport({
        ...range,
        view: 'transactions',
      });
      expect(details.rows).toHaveLength(2);
      expect(details.rows.filter((row) => row.amount !== null)).toHaveLength(1);
      expect(
        (await reader.liveReport({ ...range, view: 'ambiguities' })).rows,
      ).toHaveLength(0);
      expect(
        (await reader.liveReport({ ...range, admin: '18', view: 'manual' }))
          .rows,
      ).toHaveLength(1);
    } finally {
      if (db.isInitialized) await db.destroy();
      await pg.stop();
    }
  },
  120000,
);
