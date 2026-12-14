import type { DataSource } from 'typeorm';
import { z } from 'zod';

const calendar = z.enum(['jalali', 'gregorian']);
const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((v) =>
    Array.from(v).every(
      (c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) !== 127,
    ),
  );
export const displayInput = z
  .object({
    systemName: name,
    filterCalendar: calendar,
    revision: z.string().regex(/^\d{1,19}$/),
  })
  .strict();
const clock = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
export const deliveryInput = z
  .object({
    managementChatId: z
      .string()
      .regex(/^-[1-9]\d{1,18}$/)
      .refine((v) => /^-\d+$/.test(v) && BigInt(v) >= -9223372036854775807n),
    intervalMs: z.number().int().min(1200).max(300000),
    groupIntervalMs: z.number().int().min(3200).max(300000),
  })
  .strict();
const legacy = z
  .object({
    systemName: name.optional(),
    filterCalendar: calendar.optional(),
    closeTime: clock.optional(),
    sendTime: clock.optional(),
    syncTime: clock.optional(),
    delivery: deliveryInput.optional(),
  })
  .strict();

// Only the supervised installer may import. A retry or rollback must never replace Owner edits.
export async function importPanelSettings(db: DataSource, input: unknown) {
  const { systemName, filterCalendar, ...schedule } = legacy.parse(input);
  await db.transaction(async (tx) => {
    const [row] = await tx.query<{ imported: boolean }[]>(
      'SELECT imported FROM fair_panel_settings WHERE id=1 FOR UPDATE',
    );
    if (!row) throw new Error('PANEL_SETTINGS_MISSING');
    if (row.imported) return;
    const [current] = await tx.query<{ schedule: unknown }[]>(
      'SELECT schedule FROM fair_telegram_settings WHERE id=1 FOR UPDATE',
    );
    if (!current) throw new Error('TELEGRAM_SETTINGS_MISSING');
    await tx.query(
      `UPDATE fair_telegram_settings SET schedule=$1::jsonb || schedule WHERE id=1`,
      [JSON.stringify(schedule)],
    );
    await tx.query(
      `UPDATE fair_panel_settings SET system_name=coalesce(system_name,$1),
 filter_calendar=coalesce(filter_calendar,$2),imported=true WHERE id=1`,
      [systemName ?? null, filterCalendar ?? null],
    );
  });
}

export class PanelSettings {
  constructor(
    private readonly db: DataSource,
    private readonly fallback: string,
    private readonly filterCalendar: string,
    private readonly accounting: {
      zone: string;
      weekStart: string;
      reportCalendar: string;
      shadow: boolean;
      replayCredit: boolean;
      replayWindow: number;
      nightlyWindow: number;
      graceMinutes: number;
    },
  ) {}
  async read() {
    const [row] = await this.db.query<
      {
        system_name: string | null;
        filter_calendar: string | null;
        revision: string;
      }[]
    >(
      'SELECT system_name,filter_calendar,revision::text FROM fair_panel_settings WHERE id=1',
    );
    if (!row) throw new Error('PANEL_SETTINGS_MISSING');
    return {
      systemName: row.system_name ?? (this.fallback || 'اینترنت عادلانه'),
      filterCalendar: row.filter_calendar ?? this.filterCalendar,
      revision: row.revision,
      accounting: this.accounting,
    };
  }
  async save(input: z.infer<typeof displayInput>) {
    const rows = await this.db.query<{ revision: string }[]>(
      `WITH saved AS (UPDATE fair_panel_settings SET system_name=$1,filter_calendar=$2,revision=revision+1,changed_at=now()
 WHERE id=1 AND revision::text=$3 RETURNING revision) SELECT revision::text FROM saved`,
      [input.systemName, input.filterCalendar, input.revision],
    );
    return rows.length === 1;
  }
}
