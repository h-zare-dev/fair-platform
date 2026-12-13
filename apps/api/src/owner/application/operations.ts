import { createHash } from 'node:crypto';
import { actions as eventActions } from '@fair-platform/pasarguard';
import { z } from 'zod';
const utc = z.iso
  .datetime({ offset: false })
  .refine((v) => !/\.\d{7,}Z$/.test(v) && new Date(v).getUTCFullYear() >= 1);
const micros = (v: string) =>
  BigInt(Date.parse(v.replace(/\.\d+Z$/, 'Z'))) * 1000n +
  BigInt((/\.(\d+)Z$/.exec(v)?.[1] ?? '').padEnd(6, '0'));
const id = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine((v) => BigInt(v) <= 9223372036854775807n);
const cursorSchema = z
  .object({
    time: utc,
    scope: z.string().optional(),
    id,
    start: utc,
    end: utc,
    source: z.string().max(100).nullable(),
    actions: z.string().optional(),
    kind: z.enum(['events', 'issues']),
  })
  .strict();
const text = z.string().trim().min(1).max(255).optional();
const filters = z.object({
  account: text,
  owner: text,
  actor: text,
  userStatus: z
    .enum(['active', 'on_hold', 'disabled', 'expired', 'limited'])
    .optional(),
  receipt: z
    .enum(['READY_FOR_ACCOUNTING', 'NEEDS_REVIEW', 'IGNORED_NON_FINANCIAL'])
    .optional(),
  outcome: z
    .enum(['POSTED', 'MANUAL', 'PENDING', 'WAITING', 'NONFINANCIAL', 'UNKNOWN'])
    .optional(),
  issueState: z.enum(['open', 'resolved']).optional(),
  code: z
    .string()
    .regex(/^[A-Z_]{1,64}$/)
    .optional(),
  issueAction: z.enum(eventActions).optional(),
});
type Filters = z.infer<typeof filters>;
function scope(f: Filters) {
  return createHash('sha256')
    .update(JSON.stringify(filters.parse(f)))
    .digest('hex');
}
export const resolutionInput = z
  .object({
    id,
    decision: z.enum(['CORRECTED', 'VERIFIED_NO_ACTION']),
    note: z.string().trim().min(3).max(500),
    confirmed: z.literal(true),
  })
  .strict();
export type Resolution = z.infer<typeof resolutionInput>;
function sixMonths(end: string) {
  const d = new Date(end),
    day = d.getUTCDate();
  d.setUTCMonth(d.getUTCMonth() - 6, 1);
  const last = new Date(d);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  d.setUTCDate(Math.min(last.getUTCDate(), day));
  return d.toISOString();
}
const querySchema = z
  .object({
    actions: z.string().max(300).optional(),
    window: z
      .enum(['1h', '24h', '7d', '30d', '90d', '6m', 'all', 'custom'])
      .default('24h'),
    start: utc.optional(),
    end: utc.optional(),
    source: z
      .string()
      .min(1)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/)
      .optional(),
    limit: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/)
      .transform(Number)
      .refine((v) => v <= 100)
      .default(25),
    offset: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,14})$/)
      .transform(Number)
      .optional(),
    cursor: z.string().max(1500).optional(),
  })
  .extend(filters.shape)
  .strict();
export interface OperationFilter extends Filters {
  start: string;
  end: string;
  source: string | null;
  actions?: string[];
  limit: number;
  offset?: number;
  cursor: z.infer<typeof cursorSchema> | null;
}
export function operationFilter(
  input: unknown,
  kind: 'summary' | 'events' | 'issues',
  now = new Date(),
): OperationFilter {
  const query = querySchema.parse(input);
  if (query.offset !== undefined && (kind !== 'events' || query.cursor))
    throw new Error('INVALID_FILTER');
  if (kind === 'summary' && query.cursor) throw new Error('INVALID_FILTER');
  const cursor = query.cursor
    ? cursorSchema.parse(
        JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')),
      )
    : null;
  if (cursor && cursor.kind !== kind) throw new Error('INVALID_CURSOR');
  const source = query.source ?? null;
  const actions =
    query.actions === undefined
      ? undefined
      : [
          ...new Set(
            z
              .array(z.enum(eventActions))
              .parse(query.actions ? query.actions.split(',') : []),
          ),
        ].sort();
  const hours = {
    '1h': 1,
    '24h': 24,
    '7d': 168,
    '30d': 720,
    '90d': 2160,
    '6m': 0,
    all: 0,
    custom: 0,
  }[query.window];
  if (!!query.start !== !!query.end) throw new Error('INVALID_RANGE');
  const end = query.end ?? cursor?.end ?? now.toISOString();
  const start =
    query.start ??
    cursor?.start ??
    (query.window === 'all'
      ? '0001-01-01T00:00:00Z'
      : query.window === '6m'
        ? sixMonths(end)
        : new Date(Date.parse(end) - hours * 3600000).toISOString());
  utc.parse(start);
  utc.parse(end);
  const span = micros(end) - micros(start);
  if (!(
    span > 0n &&
    (['all', 'custom'].includes(query.window) ||
      span <=
        (query.window === '6m' ? 185n : query.window === '90d' ? 90n : 30n) *
          86400000000n)
  ))
    throw new Error('INVALID_RANGE');
  if (
    cursor &&
    (cursor.scope !== scope(query) ||
      cursor.source !== source ||
      cursor.actions !== actions?.join(',') ||
      cursor.start !== start ||
      cursor.end !== end ||
      micros(cursor.time) < micros(start) ||
      micros(cursor.time) >= micros(end))
  )
    throw new Error('INVALID_CURSOR');
  return {
    ...filters.parse(query),
    start,
    end,
    source,
    ...(actions ? { actions } : {}),
    limit: query.limit,
    ...(query.offset !== undefined ? { offset: query.offset } : {}),
    cursor,
  };
}
export function nextCursor(
  filter: OperationFilter,
  kind: 'events' | 'issues',
  time: string,
  rowId: string,
): string {
  return Buffer.from(
    JSON.stringify({
      time,
      scope: scope(filter),
      id: rowId,
      start: filter.start,
      end: filter.end,
      source: filter.source,
      actions: filter.actions?.join(','),
      kind,
    }),
  ).toString('base64url');
}
export interface OperationsReader {
  summary(filter: OperationFilter): Promise<unknown>;
  events(filter: OperationFilter): Promise<unknown>;
  issues(filter: OperationFilter): Promise<unknown>;
  resolveIssue?(input: Resolution): Promise<boolean>;
  ready(): Promise<void>;
}
export class OwnerOperations {
  constructor(private readonly reader: OperationsReader) {}
  read(
    kind: 'summary' | 'events' | 'issues',
    input: unknown,
  ): Promise<unknown> {
    return this.reader[kind](operationFilter(input, kind));
  }
}
