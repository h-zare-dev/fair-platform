import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Extend only the Telegram outbox; existing tests and reports remain intact. */
export class TelegramMessages1792900000000 implements MigrationInterface {
  name = 'TelegramMessages1792900000000';

  async up(r: QueryRunner): Promise<void> {
    await r.query(`ALTER TABLE fair_telegram_deliveries
      DROP CONSTRAINT fair_telegram_deliveries_kind_check,
      DROP CONSTRAINT fair_telegram_deliveries_check,
      ADD CONSTRAINT fair_telegram_deliveries_kind_check
        CHECK(kind IN ('REPORT','TEST','MESSAGE')),
      ADD CONSTRAINT fair_telegram_deliveries_check
        CHECK((kind='REPORT' AND report_id IS NOT NULL) OR
              (kind='TEST' AND report_id IS NULL AND body='تست') OR
              (kind='MESSAGE' AND report_id IS NULL AND target_role='ADMIN'
                AND requested_by='MANUAL'
                AND char_length(body) BETWEEN 1 AND 3900))`);
  }

  async down(r: QueryRunner): Promise<void> {
    // Refuse to roll back if any announcement has been recorded; never delete it.
    await r.query(`ALTER TABLE fair_telegram_deliveries
      DROP CONSTRAINT fair_telegram_deliveries_kind_check,
      DROP CONSTRAINT fair_telegram_deliveries_check,
      ADD CONSTRAINT fair_telegram_deliveries_kind_check
        CHECK(kind IN ('REPORT','TEST')),
      ADD CONSTRAINT fair_telegram_deliveries_check
        CHECK((kind='REPORT' AND report_id IS NOT NULL) OR
              (kind='TEST' AND report_id IS NULL AND body='تست'))`);
  }
}
