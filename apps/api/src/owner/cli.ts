import { readFileSync } from 'node:fs';
import { importPanelSettings } from './infrastructure/panel-settings.js';
import { randomUUID, createHash } from 'node:crypto';
import { createOwnerDataSource } from './infrastructure/database.js';
import { PostgresOwnerAuth } from './infrastructure/auth-store.js';
import { passwords } from './infrastructure/password.js';
import { OwnerAuth } from './application/auth.js';
import { confirmedPassword } from './infrastructure/terminal.js';
import { seedSynthetic } from './infrastructure/seed.js';
import { importPrivateReplayIdentities } from './infrastructure/private-replay-identity.js';
import {
  importReplayArchive,
  readReplayReviewKeys,
} from './infrastructure/replay-archive.js';
import { PostgresReplayShadowJournal } from './infrastructure/replay-shadow-journal.js';
async function main() {
  const [command, ...extra] = process.argv.slice(2);
  if (
    (command === 'import-private-replay-identities'
      ? extra.length !== 2
      : command === 'import-replay-archive'
        ? extra.length !== 1
        : extra.length !== 0) ||
    ![
      'bootstrap',
      'reset-password',
      'revoke-sessions',
      'cleanup',
      'migrate',
      'migrate-gib-review',
      'migrate-telegram-reports',
      'migrate-telegram-messages',
      'migrate-telegram-schedule',
      'migrate-issue-resolution',
      'migrate-panel-settings',
      'seed',
      'import-private-replay-identities',
      'import-replay-archive',
    ].includes(command ?? '')
  )
    throw new Error('INVALID_COMMAND');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_REQUIRED');
  const db = createOwnerDataSource(process.env.DATABASE_URL);
  await db.initialize();
  try {
    const store = new PostgresOwnerAuth(db);
    const auth = new OwnerAuth(
      store,
      passwords,
      await passwords.hash(randomUUID()),
    );
    if (command === 'migrate') await db.runMigrations({ transaction: 'all' });
    else if (
      command === 'migrate-gib-review' ||
      command === 'migrate-telegram-reports' ||
      command === 'migrate-telegram-messages' ||
      command === 'migrate-issue-resolution' ||
      command === 'migrate-panel-settings' ||
      command === 'migrate-telegram-schedule'
    ) {
      const expected =
        command === 'migrate-panel-settings'
          ? 'PanelSettings1793200000000'
          : command === 'migrate-gib-review'
            ? 'GibReview1792700000000'
            : command === 'migrate-telegram-reports'
              ? 'TelegramReports1792800000000'
              : command === 'migrate-telegram-messages'
                ? 'TelegramMessages1792900000000'
                : command === 'migrate-issue-resolution'
                  ? 'IssueResolution1793100000000'
                  : 'TelegramSchedule1793000000000';
      const applied: { name: string }[] = await db.query(
        'SELECT name FROM migrations',
      );
      const configured = db.migrations.map((m) => m.name ?? m.constructor.name);
      const pending = configured.filter(
        (n) => !applied.some((r) => r.name === n),
      );
      if (
        configured.at(-1) !== expected ||
        new Set(configured).size !== configured.length ||
        new Set(applied.map((r) => r.name)).size !== applied.length ||
        applied.some((r) => !configured.includes(r.name)) ||
        pending.some((n) => n !== expected)
      )
        throw new Error('UNEXPECTED_SCHEMA');
      if (pending.length) await db.runMigrations({ transaction: 'all' });
      if (command === 'migrate-panel-settings')
        await importPanelSettings(db, JSON.parse(readFileSync(0, 'utf8')));
    } else if (command === 'import-replay-archive') {
      if (process.env.FAIR_SHADOW_ENABLED !== 'true')
        throw new Error('SHADOW_ONLY_IMPORT_REQUIRED');
      const reviewKeys = await readReplayReviewKeys(extra[0]!);
      const archive = await importReplayArchive(db, extra[0]!);
      const digest = createHash('sha256')
        .update(JSON.stringify([archive.digest, reviewKeys]))
        .digest('hex');
      const requestKey = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
      const journal = new PostgresReplayShadowJournal(
        db,
        process.env.FAIR_TIME_ZONE ?? 'Asia/Tehran',
        Number(process.env.FAIR_CORRELATION_WINDOW_SECONDS ?? '600'),
        process.env.FAIR_SHADOW_DELETE_CREDIT_ENABLED === 'true',
      );
      const run = await journal.start(requestKey, archive.source, reviewKeys);
      console.info(
        'REPLAY_ARCHIVE',
        JSON.stringify({
          days: archive.days,
          imported: archive.imported,
          runId: run.id,
          status: run.status,
        }),
      );
    } else if (command === 'import-private-replay-identities') {
      if (process.env.FAIR_SHADOW_ENABLED !== 'true')
        throw new Error('SHADOW_ONLY_IMPORT_REQUIRED');
      const result = await importPrivateReplayIdentities(
        db,
        extra[0]!,
        extra[1]!,
      );
      console.info('PRIVATE_IDENTITY_IMPORT', JSON.stringify(result));
    } else if (command === 'bootstrap') {
      if (await store.passwordHash()) throw new Error('OWNER_ALREADY_EXISTS');
      if (!(await auth.bootstrap(await confirmedPassword())))
        throw new Error('OWNER_ALREADY_EXISTS');
    } else if (command === 'reset-password') {
      if (!(await auth.reset(await confirmedPassword())))
        throw new Error('OWNER_NOT_INITIALIZED');
    } else if (command === 'revoke-sessions') await store.revoke();
    else if (command === 'cleanup') await store.cleanup();
    else if (command === 'seed') {
      if (
        process.env.FAIR_DATA_MODE !== 'synthetic' ||
        !/^[a-fA-F0-9]{64}$/.test(process.env.APP_ENCRYPTION_KEY ?? '')
      )
        throw new Error('SYNTHETIC_CONFIGURATION_REQUIRED');
      await seedSynthetic(db, process.env.APP_ENCRYPTION_KEY!);
    }
    console.info('OWNER_OPERATION_COMPLETE');
  } finally {
    await db.destroy();
  }
}
void main().catch(() => {
  console.error('OWNER_OPERATION_FAILED');
  process.exitCode = 1;
});
