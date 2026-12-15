export const diagnosticText: Record<string, string> = {
  MULTIPLE_CHANGES:
    'در زمان بستن روز، بیش از دو رویداد ویرایش یا ریست برای این حساب وجود داشت.',
  NO_SINGLE_PAIR: 'در زمان بستن روز دقیقاً یک ویرایش و یک ریست وجود نداشت.',
  SOURCE_REVIEW: 'حداقل یکی از دو وبهوک برای بررسی حسابداری آماده نبود.',
  PAIR_WINDOW: 'فاصلهٔ دو رویداد بیش از پنج دقیقه است.',
  DURATION_CONFLICT: 'وبهوک‌ها دو مدت متفاوت ثبت کرده‌اند.',
  CHECK_CLOSE_TARIFF:
    'در زمان بستن روز، نرخ گیگی یکتا برای این مدیر یافت نشد. تخصیص تعرفه و عضویت مدیر در آن تاریخ را بررسی کنید.',
  CHECK_CLOSE_PAIR:
    'یک ویرایش و یک ریست در بازه پیدا شد. علت دقیق در ثبت قدیمی ذخیره نشده است.',
};
export interface Case {
  eventId: string;
  accountId: string;
  rateAssignmentId: string | null;
  rateTomanPerGib: string | null;
  accountName: string | null;
  ownerName: string | null;
  actorName: string | null;
  action: string;
  code: string;
  diagnostic?: string;
  sourceInstanceId: string;
  billingAdminId: string;
  localDay: string;
  dataLimitBytes: string;
  durationDays: number | null;
  sourceTimestamp: string;
  detectedAt: string;
}
export type ReviewPackage = {
  id: string;
  name: string;
  packageBytes: string;
  amountToman: string;
};
export type Draft = {
  row: Case;
  choice: string;
  id: string;
  amountToman: string;
  bytes: string;
  label: string;
};
export function quote(row: Case, choice: string, packages: ReviewPackage[]) {
  if (choice === 'zero')
    return { amountToman: '0', bytes: '0', label: 'بدون اثر مالی' };
  if (
    choice === 'rate' &&
    row.rateAssignmentId &&
    row.rateTomanPerGib &&
    row.dataLimitBytes &&
    BigInt(row.dataLimitBytes) > 0n
  ) {
    const amount =
      (BigInt(row.dataLimitBytes) * BigInt(row.rateTomanPerGib) + 1073741823n) /
      1073741824n;
    if (amount > 0n && amount <= 9223372036854775807n)
      return {
        bytes: row.dataLimitBytes,
        amountToman: String(amount),
        label: 'اثر مالی',
      };
  }
  const pkg = packages.find((x) => 'pkg-' + x.id === choice);
  return pkg
    ? { amountToman: pkg.amountToman, bytes: pkg.packageBytes, label: pkg.name }
    : null;
}
export function decision(d: Draft) {
  return {
    eventId: d.row.eventId,
    id: d.id,
    amountToman: d.amountToman,
    bytes: d.bytes,
    packageId: d.choice.startsWith('pkg-') ? d.choice.slice(4) : null,
    rateAssignmentId: d.choice === 'rate' ? d.row.rateAssignmentId : null,
  };
}
export function groupRows(rows: Case[]) {
  const map = new Map<string, Case[]>();
  for (const r of rows) {
    const key = JSON.stringify([
      r.sourceInstanceId,
      r.billingAdminId,
      r.localDay,
      r.accountId,
    ]);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(r);
  }
  for (const group of map.values())
    group.sort(
      (a, b) =>
        Date.parse(a.sourceTimestamp) - Date.parse(b.sourceTimestamp) ||
        Number(BigInt(a.eventId) - BigInt(b.eventId)),
    );
  return [...map.entries()];
}
