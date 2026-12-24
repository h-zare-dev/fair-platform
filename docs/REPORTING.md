# Statement eligibility and Telegram delivery

Applies to the primary SHADOW source as of [PR 180](https://github.com/h-zare-dev/fair-platform/pull/180). See [accounting rules](DOMAIN_RULES.md) for amount calculation and [Owner controls](deployment/FP-TELEGRAM-OWNER-SETUP.md) for credentials and scheduling.

## What the numbers mean

The reports page aggregates confirmed bytes and Toman by period. The delivery preview counts participating billing administrators with day reports in that period. It does not count directory entries, accounts, webhook batches, message copies or calendar days. A visible total alone does not prove that the period can be sent.

| Example | Result |
| --- | --- |
| Seven dates covered across the source, one administrator active on five | Sum that administrator’s five recorded days. Do not insert two artificial rows |
| Seven dates covered, administrator absent for the entire week | No statement for that administrator in the bulk preview |
| No primary close anywhere on one date | Whole weekly or monthly period incomplete, even if the date was genuinely quiet |
| One unresolved accounting review | Hold that administrator’s affected day and aggregates containing it. Other administrators can proceed if the shared checks pass |
| Previously held day, now fully reviewed | The delayed daily report still needs manual release. Its historical hold alone cannot block the week or month |
| One unresolved intake issue in a normalized batch | Whole affected week or month incomplete, even with zero pending accounting reviews |

## How eligibility is evaluated

1. Resolve the full local period. Week start defaults to Saturday. The default week runs through Friday. Months follow Jalali boundaries. An open period cannot be sent.
2. For weeks and months, count distinct primary dates in `fair_shadow_days` across **all** administrators, even when previewing one. Require the expected number of calendar dates.
3. Check primary batches by **receipt time**, from period start inclusive to period end exclusive plus ten minutes. Any status other than `NORMALIZED`, or any linked `pasarguard_ingestion_issues` row with null `resolved_at`, blocks the entire period. These shared coverage checks do not run for a daily statement.
4. Check by **source event time** within the period. A create, update, usage reset or reset by Next Plan with neither a SHADOW item nor a late-event entry blocks the affected administrator. Local evidence cannot detect a webhook that never reached Fair.
5. Require current pending count zero and closure evidence for each included day. A historical `PENDING_REVIEW` day can qualify when its blocking items have matching review links and the count matches the original ambiguity count. Late reviews also affect current pending. Never edit the original day status to clear a hold.
6. Evaluate recipient eligibility and delivery history. Bulk preview prioritizes review, incomplete processing, disabled recipient and missing target before primary delivery state. A bulk confirmation queues only ready rows and checks the preview token. Refresh after changes. Treat failed, queued and already sent rows separately.

## Delivery clock and history

- Saved schedule values take precedence. Production imports missing legacy settings once and uses application defaults for absent values. The master switch and period switches govern automatic reports. Manual actions can send real messages even when automation is off.
- Automatic scheduling needs the configured directory and a successful sync today or yesterday with no current sync error. The send time is an earliest start. Close and dispatch are separate loops. A five-minute gap cannot guarantee completion.
- The scheduler considers a week or month when **yesterday was its last day**. The end must meet the master and period activation dates and the stored `PERIOD_CUTOVER.firstEnd`. A first enabled tick before send time sets that boundary to yesterday, otherwise to today. Earlier activity in an eligible period is included. Missed historical windows require manual preview and confirmation.
- The stored report body is reused for resend. Delivery attempts are separate from accounting. A successful primary delivery can coexist with a failed management copy. `SENT` means Telegram accepted the message. A lost acknowledgement can cause duplicate delivery.
- A report uses the manual destination first, then the synced chat. With neither, a configured management group can be the sole destination even when copies are off. With an administrator destination, an enabled copy goes only to a distinct management chat. A scoped resend needs an eligible target for that role. `NO_DELIVERY_DESTINATION` can therefore occur even with a valid administrator channel.
- A direct custom message uses the active administrator’s explicit chat, group or channel. A broadcast deduplicates active destinations and binds confirmation to text and recipients. Neither adds a management copy or implicit fallback.

## Diagnosing a blocked batch

If every participant is incomplete, inspect distinct source dates, batch statuses and open intake issues before changing any recipient. If only a subset is blocked, inspect unaccounted source events, pending reviews, late arrivals and delivery history for those administrators. Review the selected date range and destination roles before confirming once. Refresh history after queueing.

A non-null, unverified Next Plan can leave an intake issue after a zero-Toman accounting decision. The decision resolves the financial question only. There is no automatic link that acknowledges the intake issue. Preserve evidence and escalate for a separately reviewed, event-specific disposition. Never bulk-clear issues, change source statuses or fabricate missing days to release reports.

## Implementation and regression evidence

- [Period and destination functions](../apps/api/src/owner/application/telegram-report.ts)
- [Coverage, statement creation, bulk preview, automatic scheduling and dispatch](../apps/api/src/owner/infrastructure/telegram-reporting.ts)
- [Sparse periods](../tests/integration/telegram-sparse-period.test.ts), [manual activation](../tests/integration/telegram-manual-activation.test.ts) and [announcements](../tests/integration/telegram-broadcast.test.ts)

## Telegram controls

| Settings tab | Effect |
| --- | --- |
| Schedule | Master and copy switches save immediately. Save periods and clocks together. Sync refreshes destinations. Close starts nightly accounting. Send sets the earliest dispatch time. |
| Status and sending | Check the bot and sync without sending statements. A confirmed broadcast sends real messages even in SHADOW. |
| Manager destinations | Inspect the synced ID, override, effective destination and last message before sending. |
| Group and pacing | Confirm the management group before saving. Delays use milliseconds. A destination change preserves existing queue targets. |

## Owner dashboard

The authenticated dashboard reads primary SHADOW data through `GET /api/v1/owner/operations/accounting/dashboard`. The UI opens on `range=week&offset=0`. Use day, week or month with an integer offset from 0 to 1200 periods back. Previous and next move by one period and stop at the current period. The server uses the accounting timezone, configured start of week and Jalali month boundaries used by live reports. Legacy rolling queries (7 by default, 30, 90 and 6m) remain available for existing API clients.

Today waits for nightly close. Current weeks and months include dates before today and compare the same number of elapsed dates from the prior period. A shorter prior month is never extended into the selected month. Historical ranges compare whole periods. Missing daily records leave gaps. Averages use recorded days only. Aggregate changes are unavailable with incomplete date coverage, unequal elapsed lengths or no positive comparison base. Manager comparisons match billing IDs. Open reviews flag provisional figures. Recorded dates do not certify complete webhook intake.

The response contains daily rows (null admin) and administrator totals (null day). Sum only one series. Confirmed amounts and sold bytes include each review once and exclude pending amounts. Totals can change after review. The chart separates creation from renewals, with identifiable standalone increases and unattributed amounts shown separately. The chart does not determine billability or Telegram eligibility.

The `badges` scope counts all unresolved intake issues and pending accounting events independently of the sales period. The event monitor at `/events` keeps its own time window and filters. Webhook settings at `/settings/webhook` show recent receipts, not an active connectivity probe. Report filtering and Telegram delivery remain in `/reports`.

## Owner navigation and evidence

Use Reports → Transactions for all primary events. The effect filter supports paid rows, nonfinancial evidence (including renewal resets and unchanged/decreased volume), pending cases, manual zero decisions and awaiting calculation. An absent amount alone does not establish a nonfinancial result. Review amounts are attributed once per review. Advanced search accepts account, billing administrator and operation. The legacy nonfinancial URL redirects to the filtered transactions page.

Under Ambiguities, Open is the actionable queue. History retains manager-day totals, destination, delivery history and send/resend. Manual decisions can be filtered by amount. Blocked shows one pending statement per manager-day with a drill-down to Open. An operation filter matches evidence on the day, not necessarily the cause of the hold. Day filters here use the accounting day. Transaction date filters use the event timestamp in the configured time zone. Legacy manual, blocked and ambiguity links redirect to their corresponding tabs.

These views read the existing SHADOW records. Disabling FAIR_SHADOW_ENABLED stops the nightly closer and does not switch the application to a live ledger. No schema update or reprocessing is needed for navigation or report filters.

## Event history and filter preferences

The monitor has separate History and Processing errors tabs. Only the time range is shared. The initial window is 24 hours. The open-error badge selects all time and open issues. Custom event filters use receipt days with UTC midnight boundaries and an exclusive upper bound. Short windows refresh every ten seconds on the visible first page. Longer periods and custom ranges use manual refresh. Refresh reads the active view and never replays a webhook.

Settings → General saves the shared filter picker calendar and system name in PostgreSQL.
Existing browser overrides are ignored. Picker selections use each caller's existing date format.
The report calendar, month/week grouping, stored statements and event timestamps remain unchanged.
The authenticated panel uses the saved name. Login uses the deployment default.
General displays runtime accounting parameters read-only. Edit the existing close time in
Telegram scheduling. See [upgrade and recovery](deployment/FP-TELEGRAM-OWNER-SETUP.md).

### Reviewing open events

Open groups matching rows by source, billing administrator, accounting day and account. Search by username and page through ten groups at a time. Expand a group to review individual timestamps. Equal timestamps do not establish sequence. Current PasarGuard data may reflect later changes and cannot prove an earlier sale.

Each row starts open. Checkboxes target bulk edits on the current page. Choose a rate, a fixed package per row, or no effect. A bulk rate needs an eligible rate on every selected row. Return any row to open to omit it. Review the final list across all pages and filters before confirming up to 100 decisions. Leaving the page discards unsaved edits. A conflict rejects the batch. Refresh and recheck before trying again. After a lost response, retry the unchanged request. Other pending rows still hold their administrator-day and delivery checks still apply.

## Administrator statement attachments

For nonempty primary administrator reports, manual sends, automatic sends and resends use the unchanged HTML body as the caption of the photo, first album item or PDF. If the parsed text exceeds 1024 characters, send the complete HTML message and reply to it with the original media. Never shorten the text or insert it into the PDF. Management copies, fallback logs, aggregate reports, tests and custom messages remain text only. Old sent messages are not backfilled.

Daily and weekly reports through 100 charges use one PNG per 25 rows, grouped into one album when necessary. Monthly and larger reports use a searchable PDF. Each row shows Tehran time, Jalali date, account username, creation or renewal and the billed volume. A paid review contributes one row even with multiple linked events. Creation evidence takes precedence, then update, then the earliest remaining event. The report uses stored SHADOW amounts and package bytes. A mismatch in totals or package counts suppresses the attachment.

The API image builds the Pango/Cairo renderer from docker/statement.c. Local API runs need the same binary at /usr/local/bin/fair-statement. Rendering uses pipes and leaves no statement files on disk. For captioned posts SENT means the combined request succeeded. The first message ID represents an album. A failed render or retryable send uses the regular delivery queue. The following reply handling applies only to oversized statements and outstanding legacy replies. SENT then describes the text. The delivery error field tracks DETAIL_PENDING_1 through DETAIL_PENDING_3 while a reply awaits dispatch or retry, clears on success and retains a DETAIL_ failure code otherwise. A lost media acknowledgement can duplicate the attachment. Retry never sends the text again.

## Automatic management copies

Enabling copies records the local activation date in schedule.copySinceDay without moving the master or individual report start dates. Only periods ending on or after that date qualify. An automatic copy must be paired with a newly inserted administrator delivery in the same transaction. Revisiting a previous report cannot create a missing copy. An administrator without a chat can still use the management chat as the sole destination. Explicit manual sends and aggregate reports are independent.

Turning copies off cancels outstanding automatic copies. A request already transmitted to Telegram may still arrive. The first dispatch after restart also retires legacy automatic copies queued separately from an earlier administrator delivery. Both original inserts use PostgreSQL transaction-stable now() timestamps. Cancelled rows stay in history with AUTO_COPY_DISABLED or AUTO_COPY_STALE. No statement, financial entry or sent delivery is rewritten.
