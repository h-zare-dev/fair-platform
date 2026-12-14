import { createHash, randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { startPostgres } from '../helpers/postgres.js';
import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
type DataSource = ReturnType<typeof createOwnerDataSource>;

/**
 * A historical, populated SHADOW schema must retain its exact existing rows,
 * accounting totals, source events and migration history after Telegram's DDL.
 * The container is disposable; no private backup enters the repository or CI.
 */
it('rehearses Telegram-only upgrade on a populated pre-Telegram SHADOW database', async () => {
  const postgres = await startPostgres();
  let previous: DataSource | undefined;
  let upgraded: DataSource | undefined;
  try {
    const url = postgres.getConnectionUri();
    previous = createOwnerDataSource(url);
    const migrationClasses = previous.options.migrations;
    if (!Array.isArray(migrationClasses))
      throw new Error('EXPECTED_MIGRATION_LIST');
    const last = migrationClasses.slice(-5);
    expect(last.map((m) => (typeof m === 'function' ? m.name : ''))).toEqual([
      'TelegramReports1792800000000',
      'TelegramMessages1792900000000',
      'TelegramSchedule1793000000000',
      'IssueResolution1793100000000',
      'PanelSettings1793200000000',
    ]);
    previous.setOptions({ migrations: migrationClasses.slice(0, -5) });
    await previous.initialize();
    await previous.runMigrations({ transaction: 'all' });

    const [batch] = await previous.query<{ id: string }[]>(
      `INSERT INTO pasarguard_webhook_batches
       (source_instance_id,received_at,payload_hash,event_count,processing_status)
       VALUES('primary',now(),repeat('a',64),1,'NORMALIZED') RETURNING id::text`,
    );
    const [event] = await previous.query<{ id: string }[]>(
      `INSERT INTO pasarguard_events
       (batch_id,batch_index,source_instance_id,semantic_fingerprint,action,external_user_id,
        username,user_status,data_limit_bytes,used_traffic_bytes,lifetime_used_bytes,billing_admin_id,
        billing_admin_username,source_enqueued_at,event_status,first_seen_at,last_seen_at,on_hold_expire_duration_seconds)
       VALUES($1,0,'primary',repeat('b',64),'user_created',900,'synthetic-account','on_hold',
        53687091200,0,0,17,'synthetic-admin','2026-11-20T12:00:00Z','READY_FOR_ACCOUNTING',
        '2026-11-20T12:00:00Z','2026-11-20T12:00:00Z',2592000) RETURNING id::text`,
      [batch!.id],
    );
    const [day] = await previous.query<{ id: string }[]>(
      `INSERT INTO fair_shadow_days
       (source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,
        source_watermark,status,total_toman,create_count,ambiguity_count)
       VALUES('primary',17,'2026-11-20','Asia/Tehran','2026-11-19T20:30:00Z',
        '2026-11-20T20:30:00Z','2026-11-20T20:30:00Z','SHADOW_READY',100000,1,0)
       RETURNING id::text`,
    );
    await previous.query(
      `INSERT INTO fair_shadow_items
       (event_id,day_id,source_instance_id,billing_admin_id,local_day,amount_toman,
        data_limit_bytes,source_enqueued_at)
       VALUES($1,$2,'primary',17,'2026-11-20',100000,53687091200,'2026-11-20T12:00:00Z')`,
      [event!.id, day!.id],
    );
    await previous.query(
      `INSERT INTO fair_shadow_days
       (source_instance_id,billing_admin_id,local_day,time_zone,window_start,window_end,
        source_watermark,status,total_toman,create_count,ambiguity_count)
       VALUES('primary',18,'2026-11-20','Asia/Tehran','2026-11-19T20:30:00Z',
        '2026-11-20T20:30:00Z','2026-11-20T20:30:00Z','PENDING_REVIEW',NULL,0,1)`,
    );
    const [run] = await previous.query<{ id: string }[]>(
      `INSERT INTO fair_replay_shadow_runs
       (request_key,source_instance_id,status,time_zone,correlation_window_seconds,delete_credit_enabled)
       VALUES($1,'replay-30d','COMPLETE','Asia/Tehran',600,false) RETURNING id::text`,
      [randomUUID()],
    );
    await previous.query(
      `INSERT INTO fair_replay_shadow_days
       (run_id,billing_admin_id,local_day,status,charge_toman,credit_toman,net_toman,entry_count,hold_count)
       VALUES($1,17,'2026-11-20','SHADOW_READY',100000,0,100000,1,0)`,
      [run!.id],
    );

    const tables = await previous.query<{ tablename: string }[]>(
      `SELECT tablename FROM pg_tables
       WHERE schemaname='public' AND tablename <> 'migrations' ORDER BY tablename`,
    );
    const names = tables.map((table) => table.tablename);
    expect(names).toContain('fair_shadow_days');
    expect(names).toContain('fair_shadow_items');
    expect(names).toContain('fair_replay_shadow_days');
    const before = await snapshot(previous, names);
    const reportsBefore = await previous.query<
      {
        source: string;
        admin: string;
        day: string;
        day_id: string;
        amount_toman: string;
        sold_bytes: string;
        pending: number;
      }[]
    >('SELECT * FROM fair_shadow_day_reports ORDER BY source,admin,day');
    expect(reportsBefore).toEqual([
      expect.objectContaining({
        admin: '17',
        amount_toman: '100000',
        sold_bytes: '53687091200',
      }),
      expect.objectContaining({ admin: '18' }),
    ]);
    const migrationsBefore = await previous.query<{ name: string }[]>(
      'SELECT name FROM migrations ORDER BY id',
    );
    expect(migrationsBefore.at(-1)?.name).toBe('GibReview1792700000000');
    await previous.destroy();
    previous = undefined;

    upgraded = createOwnerDataSource(url);
    await upgraded.initialize();
    const applied = await upgraded.runMigrations({ transaction: 'all' });
    expect(applied.map((entry) => entry.name)).toEqual([
      'TelegramReports1792800000000',
      'TelegramMessages1792900000000',
      'TelegramSchedule1793000000000',
      'IssueResolution1793100000000',
      'PanelSettings1793200000000',
    ]);
    expect(await snapshot(upgraded, names)).toEqual(before);
    expect(
      await upgraded.query(
        'SELECT * FROM fair_shadow_day_reports ORDER BY source,admin,day',
      ),
    ).toEqual(reportsBefore);
    expect(
      await upgraded.query('SELECT name FROM migrations ORDER BY id'),
    ).toEqual([
      ...migrationsBefore,
      { name: 'TelegramReports1792800000000' },
      { name: 'TelegramMessages1792900000000' },
      { name: 'TelegramSchedule1793000000000' },
      { name: 'IssueResolution1793100000000' },
      { name: 'PanelSettings1793200000000' },
    ]);
    expect(
      await upgraded.query(
        'SELECT enabled FROM fair_telegram_settings WHERE id=1',
      ),
    ).toEqual([{ enabled: false }]);
    expect(await upgraded.runMigrations({ transaction: 'all' })).toEqual([]);
  } finally {
    if (previous?.isInitialized) await previous.destroy();
    if (upgraded?.isInitialized) await upgraded.destroy();
    await postgres.stop();
  }
}, 120000);

async function snapshot(db: DataSource, tableNames: string[]) {
  const output: Record<string, { rows: string; digest: string }> = {};
  for (const name of tableNames) {
    const identifier = '"' + name.replaceAll('"', '""') + '"';
    const [row] = await db.query<{ rows: string; digest: string }[]>(
      `SELECT count(*)::text AS rows,
        coalesce(md5(string_agg(md5(to_jsonb(t)::text),',' ORDER BY md5(to_jsonb(t)::text))),md5('')) AS digest
       FROM ${identifier} AS t`,
    );
    if (!row) throw new Error('MISSING_TABLE_SNAPSHOT');
    output[name] = row;
  }
  return createHash('sha256').update(JSON.stringify(output)).digest('hex');
}
