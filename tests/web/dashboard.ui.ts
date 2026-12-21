import { createOwnerDataSource } from '../../apps/api/dist/owner/infrastructure/database.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { connect } from 'node:tls';
import { test, expect } from '@playwright/test';
async function showMenu(page: import('@playwright/test').Page) {
  if (
    (page.viewportSize()?.width ?? 1200) < 1024 &&
    (await page.locator('.v-menu').getAttribute('aria-expanded')) === 'false'
  )
    await page.locator('.v-menu').click();
}
const docker = promisify(execFile);
// Chromium debounces Linux interface notifications for 2s. Disposable Docker
// network creation/restarts must settle before navigation; never retry app errors.
const settleLocalNetwork = () =>
  new Promise((resolve) => setTimeout(resolve, 2500));
// Only the disposable loopback Caddy's internal test CA is untrusted.
function certificate(): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(
      {
        host: '127.0.0.1',
        port: 443,
        servername: 'panel.fairisfair.ir',
        rejectUnauthorized: false,
      },
      () => {
        resolve(socket.getPeerCertificate().fingerprint256);
        socket.end();
      },
    );
    socket.setTimeout(5000, () =>
      socket.destroy(new Error('LOCAL_TLS_TIMEOUT')),
    );
    socket.on('error', reject);
  });
}
test.beforeEach(async ({ context, page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const db = createOwnerDataSource(process.env.UI_DATABASE_URL!);
  await db.initialize();
  try {
    await db.query('TRUNCATE fair_owner_login_budget');
  } finally {
    await db.destroy();
  }
  page.on('requestfailed', (r) =>
    console.info(
      'LOCAL_REQUEST_FAILED',
      new URL(r.url()).pathname,
      r.failure()?.errorText,
    ),
  );
  await settleLocalNetwork();
  // Intercept every browser request; never contact real public DNS or staging.
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://panel.fairisfair.ir') {
      await route.abort();
      return;
    }
    await route.continue();
  });
});
test('protected login, synthetic dashboard, filters and logout on desktop/mobile', async ({
  page,
  context,
}) => {
  const packageName = `آزمایش نیم گیگ ${test.info().project.name}`;
  const groupName = `گروه آزمایشی ${test.info().project.name}`;
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(
    page.getByRole('heading', { name: 'خوش برگشتید!' }),
  ).toBeVisible();
  await expect(
    page.getByText('محیط آزمایشی · بدون عملیات مالی زنده'),
  ).toBeVisible();
  await page
    .getByLabel('گذرواژهٔ مدیر اصلی')
    .fill('synthetic-browser-test-password');
  const submitted = page.waitForResponse((r) =>
    r.url().endsWith('/api/v1/owner/auth/login'),
  );
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  const response = await submitted;
  expect(
    response.status(),
    `origin=${response.request().headers()['origin'] ?? 'absent'}`,
  ).toBe(201);

  await expect(
    page.getByRole('heading', { name: 'داشبورد', exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.stage[data-staging-billing-mode="no-live-billing"]'),
  ).toBeVisible();
  const periodSelector = page.getByLabel('بازه فروش');
  await expect(periodSelector).toHaveValue('week-0');
  await expect(
    page.getByRole('button', { name: 'دوره بعدی', exact: true }),
  ).toBeDisabled();
  await periodSelector.selectOption('month-2');
  await page.getByRole('button', { name: 'دوره قبلی', exact: true }).click();
  await expect(periodSelector).toHaveValue('month-3');
  await page.getByRole('button', { name: 'دوره بعدی', exact: true }).click();
  await expect(periodSelector).toHaveValue('month-2');
  await periodSelector.selectOption('week-0');
  await expect(page.locator('#events')).toHaveCount(0);
  await showMenu(page);
  await page.locator('a[href="/events"]').click();
  await expect(page.getByText('در حال دریافت اطلاعات…')).not.toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'تاریخچهٔ رویدادهای اخیر' }),
  ).toBeVisible();
  await expect(page.locator('.more-filters')).not.toHaveAttribute('open', '');
  await page.locator('.more-filters > summary').click();
  await page.locator('.event-kinds summary').click();
  const eventFilter = page.getByRole('group', { name: 'نوع رویداد' });
  await expect(eventFilter.locator('input:checked')).toHaveCount(3);
  for (const name of ['ایجاد کاربر', 'ویرایش کاربر', 'بازنشانی مصرف'])
    await expect(
      eventFilter.getByRole('checkbox', { name, exact: true }),
    ).toBeChecked();
  const nextEvents = page.waitForRequest(
    (r) =>
      new URL(r.url()).pathname.endsWith('/operations/events') &&
      new URL(r.url()).searchParams.get('actions')?.includes('user_deleted') ===
        true,
  );
  await eventFilter.getByRole('checkbox', { name: 'حذف کاربر' }).check();
  await nextEvents;
  await expect(page.locator('.kpis')).toHaveAttribute('aria-busy', 'false');
  const summaryRoute = '**/operations/summary?**';
  let releaseRefresh!: () => void;
  const pausedRefresh = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  let markIntercepted!: () => void;
  const intercepted = new Promise<void>((resolve) => {
    markIntercepted = resolve;
  });
  await page.route(summaryRoute, async (route) => {
    markIntercepted();
    await pausedRefresh;
    await route.continue();
  });
  const refreshed = page.waitForResponse(summaryRoute);
  await page.getByRole('button', { name: /به‌روزرسانی/ }).click();
  await intercepted;
  try {
    await expect(page.locator('.kpis')).toHaveAttribute('aria-busy', 'false');
    await expect(
      page.getByRole('heading', { name: 'تاریخچهٔ رویدادهای اخیر' }),
    ).toBeVisible();
  } finally {
    releaseRefresh();
    await refreshed;
    await page.unroute(summaryRoute);
  }
  await expect(
    page.getByRole('heading', {
      name: 'تست ترکیبی FP-006 / FP-007: Update و Reset',
    }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'تست دفتر حسابداری آرشیو ۳۰روزه' }),
  ).toHaveCount(0);
  await showMenu(page);
  await expect(page.locator('.v-rail details a')).toHaveCount(12);
  await expect(page.locator('.quick-nav a')).toHaveCount(2);
  await expect(
    page.locator('.v-rail a[href="/accounting/ambiguities"]'),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'بخش‌های پنل' }).getByRole('link', {
      name: 'تنظیمات پکیج‌ها',
    }),
  ).toHaveCount(0);
  await expect(page.locator('.kpi .number').first()).toHaveText('۰');
  await expect(page.locator('.kpi .number').nth(1)).toHaveText('۰');
  await expect(
    page.getByText('در این بازه زمانی داده‌ای ثبت نشده است.'),
  ).toHaveCount(1);
  await expect(
    page.getByRole('heading', { name: 'پکیج‌های قیمت‌گذاری' }),
  ).toHaveCount(0);
  await showMenu(page);
  await page.locator('.v-rail summary').filter({ hasText: 'تنظیمات' }).click();
  await page.locator('.v-rail a[href="/settings/packages"]').click();
  await expect(page).toHaveURL(/\/settings\/packages$/);
  await expect(
    page.getByRole('heading', { name: 'پکیج‌های قیمت‌گذاری' }),
  ).toBeVisible();
  await page.getByRole('button', { name: '+ پکیج جدید' }).click();
  const packageDialog = page.getByRole('dialog');
  await packageDialog.getByLabel('نام پکیج').fill(packageName);
  await packageDialog.getByLabel('حجم (گیگابایت)').fill('۰٫۵');
  await packageDialog.getByLabel('مدت (روز)').fill('۳۰');
  await packageDialog.getByLabel('قیمت پکیج (تومان)').fill('۱۵۰۰۰۰');
  await packageDialog.getByRole('button', { name: 'ذخیرهٔ پکیج' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.catalog-toast')).toContainText('عملیات موفق');
  await expect(page.locator('.catalog-toast-progress')).toBeVisible();
  await expect(page.getByRole('heading', { name: packageName })).toBeVisible();
  await page
    .locator('.catalog-tile')
    .filter({ has: page.getByRole('heading', { name: packageName }) })
    .getByRole('button', { name: 'کپی پکیج' })
    .click();
  await expect(page.getByRole('dialog')).toContainText('کپی پکیج');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'بستن پنجره' })
    .click();
  await showMenu(page);
  await page
    .getByRole('link', { name: /گروه‌ها/ })
    .last()
    .click();
  await expect(page).toHaveURL(/\/settings\/groups$/);
  const newGroup = page.getByRole('button', { name: '+ گروه جدید' });
  await expect(newGroup).toBeEnabled();
  await newGroup.click();
  await page.getByRole('dialog').getByLabel('نام گروه').fill(groupName);
  const groupCreated = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/v1/owner/catalog/groups' &&
      r.request().method() === 'POST',
  );
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'ایجاد گروه' })
    .click();
  expect((await groupCreated).status()).toBe(201);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: groupName })).toBeVisible();
  await page.route('**/api/v1/owner/directory/admins?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const offset = Number(params.get('offset'));
    const limit = Number(params.get('limit'));
    const admins = Array.from({ length: 150 }, (_, i) => ({
      id: String(9001 + i),
      username: i === 0 ? 'synthetic_manager' : `fixture_${i}`,
    }));
    return route.fulfill({
      json: {
        status: 'available',
        admins: admins.slice(offset, offset + limit),
        total: admins.length,
        offset,
        limit,
      },
    });
  });
  await page
    .locator('.catalog-tile')
    .filter({ has: page.getByRole('heading', { name: groupName }) })
    .getByRole('button', { name: 'مدیران گروه' })
    .click();
  const available = page.getByRole('region', { name: 'مدیران قابل افزودن' });
  const members = page.getByRole('region', { name: 'اعضای گروه' });
  await expect(
    available.getByRole('checkbox', { name: /fixture_149/ }),
  ).toBeVisible();
  const selectAll = available.getByRole('checkbox', {
    name: 'انتخاب همهٔ مدیران',
  });
  await selectAll.check();
  await expect(
    available.getByRole('button', { name: /افزودن به گروه.*150/ }),
  ).toBeEnabled();
  await selectAll.uncheck();
  await available.getByRole('checkbox', { name: /fixture_149/ }).check();
  await available.getByRole('button', { name: /افزودن به گروه/ }).click();
  await expect(members.getByText('fixture_149', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'بستن پنجره' }).click();
  await page
    .locator('.catalog-tile')
    .filter({ has: page.getByRole('heading', { name: groupName }) })
    .getByRole('button', { name: 'مدیران گروه' })
    .click();
  await expect(members.getByText('fixture_149', { exact: true })).toBeVisible();
  await expect(
    available.getByRole('checkbox', { name: /fixture_149/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'بستن پنجره' }).click();
  await page.unroute('**/api/v1/owner/directory/admins?*');
  await page.route('**/api/v1/owner/directory/admins?*', (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"message":"DIRECTORY_UNAVAILABLE"}',
    }),
  );
  await page
    .locator('.catalog-tile')
    .filter({ has: page.getByRole('heading', { name: groupName }) })
    .getByRole('button', { name: 'مدیران گروه' })
    .click();
  await expect(page.getByRole('dialog')).toContainText('DIRECTORY_UNAVAILABLE');
  await expect(
    page.getByRole('dialog').getByRole('button', { name: /افزودن به گروه/ }),
  ).toBeDisabled();
  await expect(page.getByRole('dialog').getByLabel(/ورود دستی/)).toHaveCount(0);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'بستن پنجره' })
    .click();
  await showMenu(page);
  await page.getByRole('link', { name: 'داشبورد', exact: true }).click();
  const cookies = await context.cookies();
  const session = cookies.find((c) => c.name === '__Host-fair_owner');
  expect(session).toMatchObject({
    secure: true,
    httpOnly: true,
    sameSite: 'Strict',
    path: '/',
  });
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  await page.getByRole('button', { name: 'فعال‌کردن تم تاریک' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(
    await page.evaluate(() => localStorage.getItem('fair-owner-theme')),
  ).toBe('dark');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const cert = await certificate();
  await docker('docker', [
    'restart',
    '--time',
    '2',
    process.env.UI_API_CONTAINER!,
  ]);
  await expect
    .poll(
      async () =>
        (
          await docker('docker', [
            'inspect',
            '--format',
            '{{.State.Health.Status}}',
            process.env.UI_API_CONTAINER!,
          ])
        ).stdout.trim(),
      { timeout: 20000 },
    )
    .toBe('healthy');
  await docker('docker', [
    'restart',
    '--time',
    '2',
    process.env.UI_CADDY_CONTAINER!,
  ]);
  await expect
    .poll(
      async () => {
        try {
          return await certificate();
        } catch {
          return '';
        }
      },
      { timeout: 10000 },
    )
    .toBe(cert);
  await settleLocalNetwork();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'داشبورد', exact: true }),
  ).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.waitForURL('**/dashboard');
  await page.goto('/events');
  await expect(page.locator('.kpis')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.kpi .number').first()).toHaveText('۰');
  await expect(page.locator('.inbox-progress')).toContainText(
    'دسته‌های پردازش‌شده:',
  );
  await expect(page.locator('.inbox-progress progress')).toHaveAttribute(
    'max',
    '100',
  );
  await expect(page.locator('.range')).toContainText(
    'رویدادهای تازه پردازش‌شده در ۲۴ ساعت اخیر',
  );
  await page.getByLabel('بازهٔ زمانی').selectOption('1h');
  await expect(page.locator('.kpi .number').first()).toHaveText('۰');
  await expect(
    page.getByText('در این بازه زمانی داده‌ای ثبت نشده است.'),
  ).toHaveCount(1);
  await page.locator('.quick-nav a[href="#issues"]').click();
  await expect(page.locator('.event-pages')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'خطاهای اخیر دریافت داده' }),
  ).toBeVisible();
  await expect(page.getByLabel('بازهٔ زمانی')).toHaveValue('1h');
  await page.locator('.quick-nav a[href="#events"]').click();
  await expect(page.locator('.event-pages')).toBeVisible();
  await expect(page.locator('.kpi .number').first()).toHaveText('۰');
  await page.getByRole('button', { name: 'خروج از حساب' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
});
test('obsolete historical previews are gone while SHADOW and bootstrap tools remain accessible', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('گذرواژهٔ مدیر اصلی')
    .fill('synthetic-browser-test-password');
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole('button', { name: 'اجرای بررسی آزمایشی ۳۰روزه' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'اجرای بررسی ترکیبی Update و Reset' }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'تست دفتر حسابداری آرشیو ۳۰روزه' }),
  ).toHaveCount(0);
  await showMenu(page);
  await page.locator('.v-rail summary').filter({ hasText: 'گزارش‌ها' }).click();
  await page.locator('.v-rail a[href="/reports"]').click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(
    page.getByRole('heading', { name: 'گزارش‌های جامع حسابداری' }),
  ).toBeVisible();
  const advanced = page.getByText(
    'ابزار پیشرفته: اجرای مجدد آزمون آفلاین SHADOW',
  );
  await expect(advanced).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'صورتحساب وبهوک' }),
  ).toBeVisible();
  await showMenu(page);
  await page.locator('.v-rail summary').filter({ hasText: 'تنظیمات' }).click();
  await page.locator('a[href="/settings/initialization"]').click();
  await expect(page).toHaveURL(/\/settings\/initialization$/);
  await expect(
    page.getByRole('heading', { name: 'راه‌اندازی اولیه' }),
  ).toBeVisible();
  await expect(
    page.getByText('ابزار راه‌اندازی یک‌بارهٔ پکیج‌ها (در صورت نیاز)'),
  ).toBeVisible();
});
test('wrong password and failed operations show safe errors, never zero substitutes', async ({
  page,
}) => {
  await page.goto('/login');
  await page.getByLabel('گذرواژهٔ مدیر اصلی').fill('synthetic-wrong');
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'ورود انجام نشد' }),
  ).toBeVisible();
  await page
    .getByLabel('گذرواژهٔ مدیر اصلی')
    .fill('synthetic-browser-test-password');
  const submitted = page.waitForResponse((r) =>
    r.url().endsWith('/api/v1/owner/auth/login'),
  );
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  const response = await submitted;
  expect(
    response.status(),
    `origin=${response.request().headers()['origin'] ?? 'absent'}`,
  ).toBe(201);

  await expect(
    page.getByRole('heading', { name: 'داشبورد', exact: true }),
  ).toBeVisible();
  await page.waitForURL('**/dashboard');
  await page.goto('/events');
  await expect(page.locator('.kpis')).toHaveAttribute('aria-busy', 'false');
  const counters = page.locator('.kpi .number');
  await expect(counters).toHaveText(['۰', '۰', '۰', '۰']);
  const summaryRoute = '**/api/v1/owner/operations/summary?*';
  await page.route(summaryRoute, (route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"message":"Request failed"}',
    }),
  );
  await expect(page.getByRole('button', { name: 'به‌روزرسانی' })).toBeEnabled();
  await page.getByRole('button', { name: 'به‌روزرسانی' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'تعدادها قابل نمایش نیستند',
  );
  await expect(counters).toHaveText(['—', '—', '—', '—']);
  await expect(page.locator('.inbox-progress')).toHaveCount(0);
  await page.unroute(summaryRoute);
  await page.getByRole('button', { name: 'تلاش دوباره' }).click();
  await expect(counters).toHaveText(['۰', '۰', '۰', '۰']);
  await expect(page.locator('.error-banner')).toHaveCount(0);
  // The ten-second polling tick must not preempt the request timeout.
  let release!: () => void;
  const stalled = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(summaryRoute, () => stalled);
  try {
    await page.getByRole('button', { name: 'به‌روزرسانی' }).click();
    await expect(page.locator('.error-banner')).toContainText(
      'زمان پاسخ‌گویی تمام شد',
      { timeout: 16000 },
    );
    await expect(counters).toHaveText(['—', '—', '—', '—']);
  } finally {
    release();
    await page.unroute(summaryRoute);
  }
});

test('server-rendered login cannot submit a password through a GET URL before hydration', async ({
  browser,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    ignoreHTTPSErrors: true,
  });
  try {
    await context.route('**/*', async (route) => {
      if (
        new URL(route.request().url()).origin !== 'https://panel.fairisfair.ir'
      )
        await route.abort();
      else await route.continue();
    });
    const page = await context.newPage();
    await page.goto('https://panel.fairisfair.ir/login');
    await expect(page.getByLabel('گذرواژهٔ مدیر اصلی')).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'آماده‌سازی ورود…' }),
    ).toBeDisabled();
    await expect(page.locator('form')).toHaveAttribute('method', 'post');
    await expect(
      page.getByText('برای ورود امن باید جاوااسکریپت فعال باشد.'),
    ).toBeVisible();
    expect(new URL(page.url()).search).toBe('');
  } finally {
    await context.close();
  }
});

test('saved archive selection cannot change live reports, dashboard or settings', async ({
  page,
}) => {
  await page.addInitScript(() =>
    sessionStorage.setItem('fair-platform.owner.selected-source', 'replay-30d'),
  );
  await page.goto('/login');
  await page
    .getByLabel('گذرواژهٔ مدیر اصلی')
    .fill('synthetic-browser-test-password');
  const summary = page.waitForRequest('**/operations/summary?**');
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  await page.waitForURL('**/dashboard');
  await page.goto('/events');
  await expect(page.locator('.kpis')).toHaveAttribute('aria-busy', 'false');
  expect(new URL((await summary).url()).searchParams.get('source')).toBe(
    'primary',
  );
  await expect(page.locator('option[value="replay-fixed"]')).toHaveCount(0);
  const config = page.waitForRequest('**/catalog/config?**');
  await page.goto('/settings/packages');
  expect(new URL((await config).url()).searchParams.get('source')).toBe(
    'primary',
  );
  await expect(page.getByTestId('active-catalog-dataset')).toHaveCount(0);
  await page.route('**/operations/accounting/reports?**', (route) =>
    route.fulfill({
      json: {
        rows: [
          {
            admin: '12',
            name: 'FastVRay',
            day: '',
            bytes: '10737418240',
            amount: '20000',
            pending: 0,
            detail: null,
            account: null,
          },
        ],
        nextOffset: null,
      },
    }),
  );
  await page.goto('/reports');
  await expect(
    page.getByRole('cell', { name: '۱۰ گیگابایت', exact: true }),
  ).toBeVisible();
  const drill = page.waitForRequest(
    '**/operations/accounting/reports?**view=transactions**',
  );
  await page.getByRole('button', { name: 'FastVRay', exact: true }).click();
  expect(new URL((await drill).url()).searchParams.get('admin')).toBe('12');
  const weekly = page.waitForRequest(
    '**/operations/accounting/reports?**view=week**',
  );
  await showMenu(page);
  await page.getByRole('button', { name: 'هفتگی', exact: true }).click();
  expect(new URL((await weekly).url()).searchParams.has('source')).toBe(false);
  await expect(page).toHaveURL(/view=week/);
  await page.goBack();
  await expect(page).toHaveURL(/view=transactions/);
  await page.goto('/reports?view=nonfinancial');
  await expect(page.getByLabel('اثر مالی')).toHaveValue('nonfinancial');
  await page.goto('/reports?view=blocked');
  await expect(page).toHaveURL(/accounting\/ambiguities.*blocked/);
  await expect(
    page.getByRole('combobox', { name: 'تقویم', exact: true }),
  ).toHaveCount(0);
  for (const section of [
    'packages',
    'groups',
    'webhook',
    'initialization',
    'security',
    'telegram',
    'general',
  ]) {
    await page.goto('/settings/' + section);
    const header = page.locator('.prefs-header');
    await expect(header.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(
      header.locator('.prefs-meta').getByText(/تقویم فیلترها/),
    ).toBeVisible();
    await expect(header.locator('.prefs-guide')).not.toHaveAttribute(
      'open',
      '',
    );
    await header.getByText('راهنمای این بخش').click();
    await expect(header.locator('.prefs-guide p').first()).toBeVisible();
    await expect(page.locator('main h1')).toHaveCount(1);
  }
  await page.getByLabel('تقویم انتخاب تاریخ فیلترها').selectOption('gregorian');
  const reloaded = page.waitForEvent('load');
  const saved = page.waitForResponse('**/owner/settings/general');
  await page.getByRole('button', { name: 'ذخیره تنظیمات عمومی' }).click();
  expect((await saved).ok()).toBe(true);
  await reloaded;
  await expect(page.getByLabel('تقویم انتخاب تاریخ فیلترها')).toHaveValue(
    'gregorian',
  );
  await page.goto('/reports?view=manual');
  await expect(page.getByLabel('اثر مالی')).toHaveValue('zero');
});

test('Telegram send uses the clicked report row and never a separate date form', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('گذرواژهٔ مدیر اصلی')
    .fill('synthetic-browser-test-password');
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.route('**/operations/accounting/reports?**', (route) => {
    const view = new URL(route.request().url()).searchParams.get('view');
    const base = {
      admin: null,
      name: null,
      bytes: '10737418240',
      amount: '20000',
      pending: 0,
      detail: null,
      account: null,
    };
    return route.fulfill({
      json: {
        rows:
          view === 'admins'
            ? [{ ...base, admin: '12', name: 'FastVRay', day: '' }]
            : [
                { ...base, day: '1405-09-10' },
                { ...base, day: '1405-09-09' },
              ],
        nextOffset: null,
      },
    });
  });
  await page.route('**/telegram/reports/history?**', (route) =>
    route.fulfill({
      json:
        new URL(route.request().url()).searchParams.get('date') === '1405-09-10'
          ? [
              {
                adminId: '12',
                role: 'ADMIN',
                status: 'SENT',
                messageId: '17',
                error: null,
              },
              {
                adminId: '12',
                role: 'LOG',
                status: 'SENT',
                messageId: '18',
                error: null,
              },
            ]
          : [],
    }),
  );
  await page.route('**/telegram/reports/queue', (route) =>
    route.fulfill({
      status: 201,
      json: {
        reportId: '1',
        deliveries: [{ role: 'ADMIN', status: 'PENDING' }],
      },
    }),
  );
  await page.goto('/reports');
  await page.getByRole('button', { name: 'FastVRay', exact: true }).click();
  await showMenu(page);
  await page.getByRole('button', { name: 'روزانه', exact: true }).click();
  await expect(page.getByText('ارسال و پیگیری تلگرام')).toHaveCount(0);
  const target = page.getByRole('row').filter({ hasText: '1405-09-09' });
  await expect(target).toHaveCount(1);
  page.once('dialog', (dialog) => void dialog.accept());
  const queued = page.waitForRequest('**/telegram/reports/queue');
  await target
    .getByRole('button', { name: 'ارسال به مدیر', exact: true })
    .click();
  expect((await queued).postDataJSON()).toEqual({
    adminId: '12',
    period: 'day',
    date: '1405-09-09',
    scope: 'admin',
    resend: false,
  });
  const sent = page.getByRole('row').filter({ hasText: '1405-09-10' });
  await expect(sent.locator('.telegram-row-status')).toContainText(
    'گروه مدیریت',
  );
  await sent.locator('summary').click();
  page.once('dialog', (dialog) => void dialog.accept());
  const resend = page.waitForRequest('**/telegram/reports/queue');
  await sent.getByRole('button', { name: 'ارسال مجدد به گروه مدیریت' }).click();
  expect((await resend).postDataJSON()).toEqual({
    adminId: '12',
    period: 'day',
    date: '1405-09-10',
    scope: 'log',
    resend: true,
  });
});

test('Owner composes and confirms a custom announcement with automation OFF', async ({
  page,
}) => {
  await page.goto('/login');
  await page
    .getByLabel('گذرواژهٔ مدیر اصلی')
    .fill('synthetic-browser-test-password');
  await page.getByRole('button', { name: 'ورود به داشبورد ←' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  let queued = false;
  let directSent = false;
  let schedule = {
    periods: { day: true, week: true, month: true },
    closeTime: '00:10',
    sendTime: '00:50',
    syncTime: '23:50',
  };
  await page.route('**/telegram/status', (route) =>
    route.fulfill({
      json: {
        enabled: false,
        copyToManagement: true,
        botConfigured: true,
        connection: { state: 'UNTESTED', testedAt: null, username: null },
        sourceConfigured: true,
        managementConfigured: true,
        recipients: 1,
        lastSync: null,
        lastSyncError: null,
        ...schedule,
        lastTestDelivery: {},
        lastBroadcastDelivery: queued ? { PENDING: 1 } : {},
      },
    }),
  );
  await page.route('**/telegram/recipients', (route) =>
    route.fulfill({
      json: [
        {
          adminId: '17',
          username: 'Fair',
          syncedChatId: '-100123450001',
          manualChatId: null,
          effectiveChatId: '-100123450001',
          disabled: false,
          messageStatus: directSent ? 'SENT' : null,
          messageError: null,
        },
      ],
    }),
  );
  await page.route('**/telegram/settings', (route) => {
    schedule = route.request().postDataJSON() as typeof schedule;
    return route.fulfill({ json: {} });
  });
  await page.route('**/telegram/message-one', (route) => {
    directSent = true;
    return route.fulfill({ json: { queued: 1 } });
  });
  await page.route('**/telegram/broadcast/preview', (route) =>
    route.fulfill({
      json: { recipients: 1, missing: 0, confirmationToken: 'a'.repeat(64) },
    }),
  );
  await page.route('**/telegram/broadcast', (route) => {
    queued = true;
    return route.fulfill({ json: { queued: 1, missing: 0 } });
  });
  await page.goto('/settings/telegram');
  const clocks = page.locator('.prefs-times input');
  await expect(clocks).toHaveCount(3);
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    const tops = await clocks.evaluateAll((inputs) =>
      inputs.map((input) => input.getBoundingClientRect().top),
    );
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
  }
  await page.getByLabel('ارسال ماهانه', { exact: true }).uncheck();
  await page.getByLabel('ساعت ارسال گزارش').fill('00:20');
  const save = page.waitForRequest('**/telegram/settings');
  await page.getByRole('button', { name: 'ذخیرهٔ زمان‌بندی' }).click();
  expect((await save).postDataJSON()).toEqual({
    enabled: false,
    copyToManagement: true,
    periods: { day: true, week: true, month: false },
    closeTime: '00:10',
    sendTime: '00:20',
    syncTime: '23:50',
  });
  await expect(page.getByText('زمان‌بندی ذخیره شد.')).toBeVisible();
  await expect(
    page.getByLabel('ارسال ماهانه', { exact: true }),
  ).not.toBeChecked();
  await page.getByRole('button', { name: 'مقصد مدیران' }).click();
  const manager = page.getByRole('row').filter({ hasText: 'Fair' });
  await manager
    .getByRole('button', { name: 'ارسال پیام', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: 'ارسال پیام به Fair' });
  await dialog.getByLabel('متن پیام اختصاصی').fill('اطلاعیهٔ اختصاصی');
  const direct = page.waitForRequest('**/telegram/message-one');
  await dialog.getByRole('button', { name: 'تأیید و ارسال پیام' }).click();
  expect((await direct).postDataJSON()).toEqual({
    adminId: '17',
    chatId: '-100123450001',
    message: 'اطلاعیهٔ اختصاصی',
  });
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'پیام برای Fair در صف قرار گرفت.' }),
  ).toBeVisible();
  await expect(manager.getByRole('cell', { name: 'ارسال شد' })).toBeVisible();
  await page.getByRole('button', { name: 'وضعیت و ارسال' }).click();
  await page.getByRole('button', { name: 'ارسال پیام به همه مدیران' }).click();
  const confirm = page.getByRole('button', { name: 'تأیید و ارسال پیام' });
  await expect(confirm).toBeDisabled();
  const message = 'سلام مدیران 🌷\nاطلاعیه آزمایشی';
  const editor = page.getByLabel('متن پیام');
  await editor.fill(message);
  await page.getByRole('button', { name: 'بررسی مقصدها و پیش‌نمایش' }).click();
  await expect(confirm).toBeEnabled();
  expect(queued).toBe(false);
  await editor.fill(message + '!');
  await expect(confirm).toBeDisabled();
  await editor.fill(message);
  await page.getByRole('button', { name: 'بررسی مقصدها و پیش‌نمایش' }).click();
  await expect(confirm).toBeEnabled();
  page.once('dialog', (dialog) => void dialog.dismiss());
  await confirm.click();
  expect(queued).toBe(false);
  page.once('dialog', (dialog) => void dialog.accept());
  const request = page.waitForRequest('**/telegram/broadcast');
  await confirm.click();
  expect((await request).postDataJSON()).toEqual({
    message,
    confirmationToken: 'a'.repeat(64),
  });
  await expect(
    page.getByText('آخرین پیام همگانی:', { exact: false }),
  ).toBeVisible();
  expect(queued).toBe(true);
});
