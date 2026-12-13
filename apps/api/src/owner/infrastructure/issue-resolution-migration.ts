import type { MigrationInterface, QueryRunner } from 'typeorm';

export class IssueResolution1793100000000 implements MigrationInterface {
  async up(r: QueryRunner) {
    await r.query("SET LOCAL lock_timeout='2s'");
    await r.query(`CREATE TABLE pasarguard_issue_resolutions(
id uuid PRIMARY KEY,
issue_id bigint NOT NULL UNIQUE REFERENCES pasarguard_ingestion_issues(id),
decision text NOT NULL CHECK(decision IN ('CORRECTED','VERIFIED_NO_ACTION')),
note text NOT NULL CHECK(length(btrim(note)) BETWEEN 3 AND 500),
actor text NOT NULL DEFAULT 'OWNER' CHECK(actor='OWNER'),
decided_at timestamptz NOT NULL DEFAULT now())`);
    await r.query(`DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='fair_owner_runtime') THEN
GRANT SELECT,INSERT ON pasarguard_issue_resolutions TO fair_owner_runtime;
GRANT UPDATE(resolved_at) ON pasarguard_ingestion_issues TO fair_owner_runtime;
END IF; END $$`);
  }
  async down(r: QueryRunner) {
    await r.query(`DO $$ BEGIN
LOCK TABLE pasarguard_issue_resolutions IN ACCESS EXCLUSIVE MODE;
IF EXISTS(SELECT FROM pasarguard_issue_resolutions) THEN RAISE EXCEPTION 'SAVED_ISSUE_RESOLUTIONS_EXIST'; END IF;
IF EXISTS (SELECT FROM pg_roles WHERE rolname='fair_owner_runtime') THEN
REVOKE UPDATE(resolved_at) ON pasarguard_ingestion_issues FROM fair_owner_runtime;
END IF;
DROP TABLE pasarguard_issue_resolutions;
END $$`);
  }
}
