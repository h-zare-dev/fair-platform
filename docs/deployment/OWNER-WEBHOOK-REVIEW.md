# Owner webhook review and release

Owner approved the independent audit table and manual resolution on 2026-12-13. No production action is implicit in this change.

## Behavior

Events and ingestion issues use primary batch receipt time, inclusive start and exclusive end in UTC. The API accepts 1h, 24h, 7d, 30d, 90d, 6m (calendar months clamped to the last day), all and custom. Use explicit start/end for custom dates. The UI requests 25 rows by default. Cursor scope includes the active filters. Long ranges do not poll. The issue feed loads independently. The red count opens /events?issues=open#issues.

GET operations/events accepts account, owner, actor, userStatus, receipt and outcome in addition to actions. The event outcome is a read projection of the recorded decision, late evidence, confirmed item or exclusion. Waiting requires evidence of a closing boundary. Missing evidence can be unknown. Numeric identifiers stay in storage. GET operations/issues accepts account, owner, actor, issueState, code and issueAction. It joins by source, batch and child position. Some rejected children have no matching event. Never infer their owner from a sibling. Only a fixed next-plan diagnostic is exposed, never the incoming JSON or arbitrary ingestion messages.

POST /api/v1/owner/operations/issues/resolve requires the authenticated Owner, same origin, JSON, X-Fair-CSRF 1 and a single issue id (decimal string), decision CORRECTED or VERIFIED_NO_ACTION, a 3–500 character note without secrets and confirmed true. Review source evidence and any missing activity before closing. A single SQL statement closes only an open issue on a normalized primary batch and writes one immutable runtime audit record. Conflicts return 409. Earlier resolutions remain closed without fabricated notes. No bulk action, financial review, webhook replay, outbox write or Telegram send occurs.

The existing delivery coverage rules still apply. Closing an issue may remove a weekly or monthly blocker. Other gaps and unresolved issues still block. Inspect preview before a manual retry. Check queued and sent records first. The nightly processor still requires FAIR_SHADOW_ENABLED=true.

## Operator checklist

1. Confirm the deployment already contains TelegramSchedule1793000000000. Capture an independent verified database snapshot, the running revision, the database volume identity, issue counts, SHADOW day totals and Telegram queue state. Use a quiet interval outside close and send windows.
2. For the historical Staging operator flow select issue-resolution in scripts/staging/approve-fp004-upgrade.py. Verify the migration proof before activation. Production uses the candidate scripts/production/upgrade.sh and its exact bundle guard. Verify the expected revision and answer the dedicated webhook migration prompt only for the reviewed release. No generic migration or fresh-install grant script on an existing host.
3. The only expected pending migration is IssueResolution1793100000000. It adds pasarguard_issue_resolutions and grants SELECT/INSERT there plus UPDATE(resolved_at) on ingestion issues. A busy table can cause lock timeout. Stop and retry later if this occurs. No historical data update or new index on the busy event table runs during upgrade.
4. Verify health, volume identity, migration list, unchanged historical totals, schedules and issue state. Check a historical page and the open badge. Review actual decisions separately. Compare the same closed period in Telegram preview before any resend. Roll back application images if needed, retain the additive table and evidence. Schema rollback refuses saved decisions.

For high-volume installations measure receipt-order and issue joins with EXPLAIN before adding an index. If a batch lookup scans the full events table, an operator may build a concurrent index on pasarguard_events(batch_id,batch_index) outside the migration transaction during a low-load window. Check for an existing equivalent and verify index validity and query plans after the build.
