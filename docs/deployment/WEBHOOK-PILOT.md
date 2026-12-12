# Second webhook and one-week SHADOW pilot

## Release to the existing test host

Use a separately authorized test host. Protected publication produces images without deploying them. Verify the installed SHA, migrations, webhook secret and receiver before copying credentials from Settings. For an existing installation preserve its baseline and follow the [production guide](PRODUCTION-SHADOW-INSTALL.md).

## Smoke on the existing test host

Preserve the first destination. Configure the second destination and its independent secret using the [FP-005 operator procedure](../tasks/FP-005-STAGING-SHADOW-TEST.md). Capture the UTC start on Test-Bot before generating one or two known test events:

```sh
since=$(date -u +%FT%TZ)
```

On the test host with the reviewed repository checked out, compare the read-only output against the known action, account and billing admin in PasarGuard:

```sh
docker exec -i fair-staging-postgres-1 psql -X -v ON_ERROR_STOP=1 \
  -U fair_migrator -d fair_staging -v since="$since" \
  < scripts/staging/check-webhook-pilot.sql
```

Check receipt at both destinations, normalization, original billing admin and a retry without a second charge. Empty results do not prove delivery. The archive section separately compares received children, unique events and occurrence counts in the same database snapshot.

## Starting clean

After accepting the smoke, choose the target host. Use a newly initialized database and the reviewed migrations. Provision Owner access, encryption key, separate webhook secret, source settings, tariff assignments and group history for that database. Rehearse access and ingestion before the seven-day observation begins. Preserve the old database until the Owner identifies the exact obsolete database and authorizes disposal. Record the UTC boundary and local business date. Start continuous intake before baselining, reconcile changes during the scan and verify the opening import causes zero charges. Events already present at the legacy destination provide a comparison across the handover.

## Nightly acceptance

Compare each local date and billing admin with the legacy bot, including bytes, charge, credit, held operations and late arrivals. Verify a Reset and its proven Update form one renewal at the final package price in either arrival order. Exercise restart, missed night and redelivery. Confirm a stable opening snapshot predates any increase that needs it. Changes without a provable earlier limit go to review.

## Ambiguity decision

Hold the affected administrator/day. Inspect the account, source times, event IDs and tariffs. Record one linked decision per proven operation. Choose a package, verified GiB rate or explicit no-effect outcome. Verify the updated day projection and retain original evidence. See [pricing](../fp004-owner-pricing.md) and [period gates](../REPORTING.md).

### Seven-day parallel run

Keep the existing PasarGuard destination active and add the Staging URL as its
second destination. Keep SHADOW enabled for seven full local days. The end of
the observation window does not enable delivery. Verify receipt on the dashboard
with a controlled account before starting the window.

At night, open Accounting ambiguities to inspect confirmed bytes and Toman for
each admin and original local day. Select ambiguous events from the same account
and day, then choose the supported decision above. Compare each revised subtotal with the existing bot. A financial review does not release an unresolved intake issue. Activation and any test send require separate Owner control.
