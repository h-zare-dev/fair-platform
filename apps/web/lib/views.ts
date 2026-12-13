export const views = {
  admins: 'مدیران',
  day: 'روزانه',
  week: 'هفتگی',
  month: 'ماهانه',
  transactions: 'ریز تراکنش‌ها',
  ambiguities: 'ابهامات حسابداری',
  manual: 'تصمیم‌های دستی بدون اثر مالی',
  blocked: 'صورتحساب‌های معلق',
  nonfinancial: 'رویدادهای غیرمالی',
};
export type View = keyof typeof views;
