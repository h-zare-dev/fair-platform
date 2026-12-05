import type { MigrationInterface, QueryRunner } from 'typeorm';

export class TelegramSchedule1793000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE fair_telegram_settings
      ADD COLUMN schedule jsonb NOT NULL DEFAULT '{}'::jsonb`);
    await queryRunner.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='fair_owner_runtime') THEN
        GRANT UPDATE(schedule) ON fair_telegram_settings TO fair_owner_runtime;
      END IF;
    END $$`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DO $$ BEGIN
      LOCK TABLE fair_telegram_settings IN ACCESS EXCLUSIVE MODE;
      IF EXISTS (SELECT 1 FROM fair_telegram_settings WHERE schedule <> '{}'::jsonb) THEN
        RAISE EXCEPTION 'SAVED_TELEGRAM_SCHEDULE_EXISTS';
      END IF;
      ALTER TABLE fair_telegram_settings DROP COLUMN schedule;
    END $$`);
  }
}
