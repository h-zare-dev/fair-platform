import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PanelSettings1793200000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query(`CREATE TABLE fair_panel_settings(
 id smallint PRIMARY KEY CHECK(id=1),
 system_name varchar(80) CHECK(length(trim(system_name))>0),
 filter_calendar text CHECK(filter_calendar IN ('jalali','gregorian')),
 revision bigint NOT NULL DEFAULT 0,
 imported boolean NOT NULL DEFAULT false,
 changed_at timestamptz NOT NULL DEFAULT now()
 )`);
    await r.query('INSERT INTO fair_panel_settings(id) VALUES(1)');
    await r.query(`DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='fair_owner_runtime') THEN
 GRANT SELECT,UPDATE(system_name,filter_calendar,revision,changed_at) ON fair_panel_settings TO fair_owner_runtime;
 END IF;
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='fair_backup') THEN
 GRANT SELECT ON fair_panel_settings TO fair_backup;
 END IF;
 END $$`);
  }
  async down(r: QueryRunner) {
    await r.query(`DO $$ BEGIN
 LOCK TABLE fair_panel_settings IN ACCESS EXCLUSIVE MODE;
 IF EXISTS(SELECT FROM fair_panel_settings WHERE imported OR revision<>0 OR system_name IS NOT NULL OR filter_calendar IS NOT NULL) THEN
 RAISE EXCEPTION 'SAVED_PANEL_SETTINGS_EXIST';
 END IF;
 DROP TABLE fair_panel_settings;
 END $$`);
  }
}
