export const views = {
  admins: 'مدیران',
  day: 'روزانه',
  week: 'هفتگی',
  month: 'ماهانه',
  transactions: 'ریز تراکنش‌ها',
  ambiguities: 'ابهامات حسابداری',
  manual: 'تصمیم‌های دستی',
  blocked: 'صورتحساب‌های معلق',
  nonfinancial: 'رویدادهای غیرمالی',
};
export type View = keyof typeof views;

export const actions = {
  user_created: 'ایجاد',
  user_updated: 'ویرایش',
  data_usage_reset: 'ریست حجم',
  data_reset_by_next: 'ریست طرح بعدی',
  user_deleted: 'حذف',
  user_enabled: 'فعال‌سازی',
  user_disabled: 'غیرفعال‌سازی',
  user_expired: 'انقضا',
  user_limited: 'اتمام حجم',
};
