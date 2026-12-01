import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Durable, fail-closed Telegram configuration and statement delivery. */
export class TelegramReports1792800000000 implements MigrationInterface {
  name = 'TelegramReports1792800000000';

  async up(r: QueryRunner): Promise<void> {
    await r.query(`CREATE TABLE fair_telegram_settings (
      id smallint PRIMARY KEY CHECK(id=1),
      enabled boolean NOT NULL DEFAULT false,
      enabled_since_day varchar(10),
      copy_to_management boolean NOT NULL DEFAULT true,
      changed_at timestamptz NOT NULL DEFAULT now()
    )`);
    await r.query(`INSERT INTO fair_telegram_settings(id) VALUES(1)`);
    await r.query(`CREATE TABLE fair_telegram_recipients (
      source_instance_id varchar(100) NOT NULL,
      billing_admin_id bigint NOT NULL,
      username varchar(100) NOT NULL,
      synced_chat_id bigint,
      manual_chat_id bigint,
      disabled boolean NOT NULL DEFAULT false,
      synced_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(source_instance_id,billing_admin_id),
      CHECK(synced_chat_id IS NULL OR synced_chat_id<>0),
      CHECK(manual_chat_id IS NULL OR manual_chat_id<>0)
    )`);
    await r.query(`CREATE TABLE fair_telegram_sync_state (
      id smallint PRIMARY KEY CHECK(id=1),
      last_attempt_day varchar(10),
      last_scheduled_day varchar(10),
      last_success_at timestamptz,
      last_error varchar(64)
    )`);
    await r.query('INSERT INTO fair_telegram_sync_state(id) VALUES(1)');
    await r.query(`CREATE TABLE fair_telegram_held_days (
      source_instance_id varchar(100) NOT NULL,
      billing_admin_id bigint NOT NULL,
      local_day varchar(10) NOT NULL,
      first_held_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(source_instance_id,billing_admin_id,local_day)
    )`);
    await r.query(`CREATE TABLE fair_telegram_reports (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      source_instance_id varchar(100) NOT NULL,
      billing_admin_id bigint NOT NULL CHECK(billing_admin_id>=0),
      period varchar(8) NOT NULL CHECK(period IN ('day','week','month')),
      start_day varchar(10) NOT NULL,
      end_day varchar(10) NOT NULL,
      amount_toman bigint NOT NULL,
      sold_bytes numeric(30,0) NOT NULL,
      package_breakdown jsonb NOT NULL,
      body text NOT NULL,
      content_hash char(64) NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(source_instance_id,billing_admin_id,period,start_day,end_day),
      CHECK(start_day<=end_day)
    )`);
    await r.query(`CREATE TABLE fair_telegram_deliveries (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      report_id bigint REFERENCES fair_telegram_reports(id),
      kind varchar(8) NOT NULL CHECK(kind IN ('REPORT','TEST')),
      target_role varchar(8) NOT NULL CHECK(target_role IN ('ADMIN','LOG')),
      chat_id bigint NOT NULL CHECK(chat_id<>0),
      body text NOT NULL,
      requested_by varchar(8) NOT NULL CHECK(requested_by IN ('AUTO','MANUAL','TEST')),
      status varchar(8) NOT NULL DEFAULT 'PENDING'
        CHECK(status IN ('PENDING','SENDING','RETRY','SENT','FAILED')),
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz NOT NULL DEFAULT now(),
      claimed_until timestamptz,
      message_id bigint,
      sent_at timestamptz,
      last_error varchar(64),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now(),
      CHECK((kind='REPORT' AND report_id IS NOT NULL) OR
            (kind='TEST' AND report_id IS NULL AND body='تست'))
    )`);
    await r.query(`CREATE UNIQUE INDEX fair_telegram_active_report_delivery
      ON fair_telegram_deliveries(report_id,target_role)
      WHERE kind='REPORT' AND status IN ('PENDING','SENDING','RETRY')`);
    await r.query(`CREATE INDEX fair_telegram_delivery_queue
      ON fair_telegram_deliveries(next_attempt_at,id)
      WHERE status IN ('PENDING','RETRY','SENDING')`);
    await r.query(`CREATE TABLE fair_telegram_attempts (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      delivery_id bigint NOT NULL REFERENCES fair_telegram_deliveries(id),
      attempt integer NOT NULL,
      outcome varchar(8) NOT NULL CHECK(outcome IN ('SENT','RETRY','FAILED')),
      error_code varchar(64),
      message_id bigint,
      attempted_at timestamptz NOT NULL DEFAULT now(),
      UNIQUE(delivery_id,attempt)
    )`);
    await r.query(`CREATE TABLE fair_telegram_owner_actions (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      action varchar(24) NOT NULL,
      detail jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT now()
    )`);
    await r.query(`CREATE FUNCTION fair_telegram_report_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'TELEGRAM_REPORT_IMMUTABLE'; END $$`);
    await r.query(`CREATE TRIGGER telegram_report_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
      ON fair_telegram_reports FOR EACH STATEMENT EXECUTE FUNCTION fair_telegram_report_immutable()`);
    await r.query(`DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='fair_owner_runtime') THEN
      GRANT SELECT,UPDATE(enabled,enabled_since_day,copy_to_management,changed_at) ON fair_telegram_settings TO fair_owner_runtime;
      GRANT SELECT,INSERT,UPDATE(username,synced_chat_id,manual_chat_id,disabled,synced_at,updated_at)
        ON fair_telegram_recipients TO fair_owner_runtime;
      GRANT SELECT,UPDATE(last_attempt_day,last_scheduled_day,last_success_at,last_error) ON fair_telegram_sync_state TO fair_owner_runtime;
      GRANT SELECT,INSERT ON fair_telegram_held_days TO fair_owner_runtime;
      GRANT SELECT,INSERT ON fair_telegram_reports TO fair_owner_runtime;
      GRANT SELECT,INSERT,UPDATE(status,attempts,next_attempt_at,claimed_until,message_id,sent_at,last_error,updated_at)
        ON fair_telegram_deliveries TO fair_owner_runtime;
      GRANT SELECT,INSERT ON fair_telegram_attempts,fair_telegram_owner_actions TO fair_owner_runtime;
      GRANT USAGE ON SEQUENCE fair_telegram_reports_id_seq,fair_telegram_deliveries_id_seq,
        fair_telegram_attempts_id_seq,fair_telegram_owner_actions_id_seq TO fair_owner_runtime;
    END IF; END $$`);
  }

  async down(r: QueryRunner): Promise<void> {
    await r.query('DROP TABLE fair_telegram_owner_actions');
    await r.query('DROP TABLE fair_telegram_attempts');
    await r.query('DROP TABLE fair_telegram_deliveries');
    await r.query('DROP TABLE fair_telegram_reports');
    await r.query('DROP FUNCTION fair_telegram_report_immutable()');
    await r.query('DROP TABLE fair_telegram_sync_state');
    await r.query('DROP TABLE fair_telegram_held_days');
    await r.query('DROP TABLE fair_telegram_recipients');
    await r.query('DROP TABLE fair_telegram_settings');
  }
}
