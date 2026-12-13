'use client';

import { useFilterCalendar } from './filter-calendar';
import { useState } from 'react';
import type { CalendarDate } from '@fair-platform/calendar';
import { useReportPopoverDismiss } from '../lib/use-report-popover-dismiss';
import {
  convertFilterDate,
  daysInReportMonth,
  formatReportDate,
  GREGORIAN_MONTHS,
  JALALI_MONTHS,
  parseReportDate,
  readableReportDate,
  reportToday,
  reportWeekday,
  shiftReportMonth,
  type ReportCalendar,
} from '../lib/report-calendar';

const WEEKDAYS = [
  { code: 'SUNDAY', label: 'ی' },
  { code: 'MONDAY', label: 'د' },
  { code: 'TUESDAY', label: 'س' },
  { code: 'WEDNESDAY', label: 'چ' },
  { code: 'THURSDAY', label: 'پ' },
  { code: 'FRIDAY', label: 'ج' },
  { code: 'SATURDAY', label: 'ش' },
] as const;

// The parent owns the API date format. Convert only at the picker boundary.
export function ReportDateRangePicker(props: Parameters<typeof Picker>[0]) {
  const calendar = useFilterCalendar();
  const display = (v: string) => convertFilterDate(v, props.calendar, calendar);
  const original = (v: string) =>
    convertFilterDate(v, calendar, props.calendar);
  return (
    <Picker
      {...props}
      key={calendar}
      calendar={calendar}
      from={display(props.from)}
      to={display(props.to)}
      archiveEnd={props.archiveEnd && display(props.archiveEnd)}
      onChange={(from, to) => props.onChange(original(from), original(to))}
    />
  );
}
function Picker({
  calendar,
  timeZone,
  weekStart,
  from,
  to,
  onChange,
  archiveEnd,
  singleDay = false,
}: {
  calendar: ReportCalendar;
  timeZone: string;
  weekStart: string;
  from: string;
  to: string;
  singleDay?: boolean;
  archiveEnd?: string;
  onChange: (from: string, to: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<'from' | 'to'>('from');
  const [draftFrom, setDraftFrom] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [month, setMonth] = useState<CalendarDate>({
    year: 1405,
    month: 1,
    day: 1,
  });
  const { containerRef, triggerRef } = useReportPopoverDismiss(open, setOpen);

  const openPicker = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const initial = from || to || archiveEnd || reportToday(calendar, timeZone);
    const parsed = parseReportDate(initial, calendar);
    setMonth({ ...parsed, day: 1 });
    setDraftFrom(from);
    setDraftTo(to);
    setEditing(from ? 'to' : 'from');
    setOpen(true);
  };
  const invalid = Boolean(draftFrom && draftTo && draftFrom > draftTo);
  const firstWeekday = reportWeekday({ ...month, day: 1 }, calendar);
  const firstIndex = WEEKDAYS.findIndex((day) => day.code === weekStart);
  const rotatedStart = firstIndex < 0 ? 6 : firstIndex;
  const emptyCells = (firstWeekday - rotatedStart + 7) % 7;
  const days = daysInReportMonth(month.year, month.month, calendar);
  const monthNames = calendar === 'jalali' ? JALALI_MONTHS : GREGORIAN_MONTHS;
  const years = Array.from(
    { length: 101 },
    (_, i) => month.year - 50 + i,
  ).filter(
    (year) =>
      year >= (calendar === 'jalali' ? 1 : 1) &&
      year <= (calendar === 'jalali' ? 3176 : 9999),
  );

  return (
    <div className="report-date-filter" ref={containerRef}>
      <span className="report-filter-label">
        {singleDay ? 'روز' : 'بازهٔ تاریخ'}
      </span>
      <button
        type="button"
        ref={triggerRef}
        className="secondary report-date-trigger"
        onClick={openPicker}
        aria-haspopup="dialog"
        aria-expanded={open}
      >
        <span>📅</span>
        <span>
          {singleDay ? '' : 'از'}{' '}
          {from
            ? readableReportDate(from, calendar)
            : singleDay
              ? 'همهٔ روزها'
              : 'ابتدای بازه'}
        </span>
        {!singleDay && (
          <span>
            تا {to ? readableReportDate(to, calendar) : 'انتهای بازه'}
          </span>
        )}
      </button>
      {open && (
        <div
          className="report-date-popover"
          role="dialog"
          aria-label="انتخاب بازهٔ تاریخ گزارش"
        >
          {!singleDay && (
            <div className="report-date-boundaries">
              {(['from', 'to'] as const).map((boundary) => (
                <button
                  type="button"
                  key={boundary}
                  className={
                    editing === boundary ? 'report-date-selected' : 'secondary'
                  }
                  onClick={() => setEditing(boundary)}
                  aria-pressed={editing === boundary}
                >
                  <span>{boundary === 'from' ? 'از تاریخ' : 'تا تاریخ'}</span>
                  <strong>
                    {(boundary === 'from' ? draftFrom : draftTo)
                      ? readableReportDate(
                          boundary === 'from' ? draftFrom : draftTo,
                          calendar,
                        )
                      : 'انتخاب نشده'}
                  </strong>
                </button>
              ))}
            </div>
          )}
          <div className="report-date-navigation">
            <button
              type="button"
              className="secondary"
              aria-label="ماه قبل"
              onClick={() => setMonth(shiftReportMonth(month, -1))}
            >
              →
            </button>
            <select
              aria-label="ماه تقویم"
              value={month.month}
              onChange={(e) =>
                setMonth({ ...month, month: Number(e.target.value) })
              }
            >
              {monthNames.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="سال تقویم"
              value={month.year}
              onChange={(e) =>
                setMonth({ ...month, year: Number(e.target.value) })
              }
            >
              {years.map((year) => (
                <option value={year} key={year}>
                  {year.toLocaleString('fa-IR', { useGrouping: false })}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary"
              aria-label="ماه بعد"
              onClick={() => setMonth(shiftReportMonth(month, 1))}
            >
              ←
            </button>
          </div>
          <div
            className="report-date-grid"
            role="group"
            aria-label="روزهای ماه"
          >
            {Array.from({ length: 7 }, (_, i) => (
              <b key={i}>{WEEKDAYS[(rotatedStart + i) % 7].label}</b>
            ))}
            {Array.from({ length: emptyCells }, (_, i) => (
              <span key={`empty-${i}`} />
            ))}
            {Array.from({ length: days }, (_, i) => {
              const value = formatReportDate({ ...month, day: i + 1 });
              const boundary = value === draftFrom || value === draftTo;
              const inRange =
                draftFrom && draftTo && value > draftFrom && value < draftTo;
              return (
                <button
                  type="button"
                  key={value}
                  className={
                    boundary
                      ? 'report-date-selected'
                      : inRange
                        ? 'report-date-in-range'
                        : 'secondary'
                  }
                  aria-label={readableReportDate(value, calendar)}
                  aria-pressed={Boolean(boundary)}
                  onClick={() => {
                    if (singleDay) {
                      onChange(value, value);
                      setOpen(false);
                      return;
                    }
                    if (editing === 'from') {
                      setDraftFrom(value);
                      setEditing('to');
                    } else setDraftTo(value);
                  }}
                >
                  {(i + 1).toLocaleString('fa-IR')}
                </button>
              );
            })}
          </div>
          {invalid && (
            <p className="error-banner" role="alert">
              تاریخ پایان نمی‌تواند قبل از تاریخ شروع باشد.
            </p>
          )}
          <div className="report-date-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                onChange('', '');
                setOpen(false);
              }}
            >
              همهٔ تاریخ‌ها
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setOpen(false)}
            >
              لغو
            </button>
            {!singleDay && (
              <button
                type="button"
                disabled={invalid}
                onClick={() => {
                  onChange(draftFrom, draftTo);
                  setOpen(false);
                }}
              >
                اعمال بازه
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
