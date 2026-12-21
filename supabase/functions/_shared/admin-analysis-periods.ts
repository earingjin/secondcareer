import {APIError} from './registration-http.ts';

export type CalendarGranularity = 'month' | 'quarter' | 'year';
export type TrendGranularity = CalendarGranularity | 'custom';
export type PeriodBasis = 'pre' | 'post' | 'project';
export type DateRange = {startDate: string; endDate: string};
export type TrendPeriod = DateRange & {label: string};
const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;
const MAX_BUCKETS = 120;
const MAX_CUSTOM_PERIODS = 12;

export function validDay(day: unknown): day is string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day.startsWith('0000')) return false;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

export function parseTrendPeriods(value: unknown, basis: PeriodBasis): TrendPeriod[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CUSTOM_PERIODS) throw new APIError('INVALID_REQUEST');
  const periods: TrendPeriod[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(k => !['startDate','endDate','label'].includes(k))) {
      throw new APIError('INVALID_REQUEST');
    }
    const {startDate, endDate, label} = raw as Record<string, unknown>;
    if (!validDay(startDate) || !validDay(endDate) || startDate > endDate ||
        (label !== undefined && (typeof label !== 'string' || label.length > 40))) throw new APIError('INVALID_REQUEST');
    const range = {startDate, endDate};
    if (periods.some(p => p.startDate === startDate && p.endDate === endDate ||
      basis !== 'project' && overlaps(p, range))) throw new APIError('INVALID_REQUEST');
    periods.push({...range, label: typeof label === 'string' && label.trim() ? label.trim() :
      `${periods.length + 1}기간 ${startDate}~${endDate}`});
  }
  return periods;
}

export function submittedDay(row: {status: string; submitted_at?: string} | undefined) {
  if (row?.status !== 'submitted' || typeof row.submitted_at !== 'string') return null;
  const timestamp = Date.parse(row.submitted_at) + KST_OFFSET_MS;
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

export function overlaps(left: DateRange, right: DateRange) {
  return left.startDate <= right.endDate && left.endDate >= right.startDate;
}

// UTC date arithmetic on KST calendar dates keeps bucket boundaries independent of the host timezone.
export function buildTrendBuckets(period: DateRange, granularity: CalendarGranularity) {
  const months = {month:1, quarter:3, year:12}[granularity];
  const end = Date.parse(`${period.endDate}T00:00:00Z`);
  const cursor = new Date(`${period.startDate}T00:00:00Z`);
  cursor.setUTCDate(1);
  cursor.setUTCMonth(Math.floor(cursor.getUTCMonth() / months) * months);
  const buckets: Array<DateRange & {key: string; ids: string[]}> = [];
  while (cursor.getTime() <= end) {
    if (buckets.length === MAX_BUCKETS) throw new APIError('INVALID_REQUEST');
    const start = cursor.toISOString().slice(0, 10);
    const month = cursor.getUTCMonth();
    const key = granularity === 'year' ? start.slice(0, 4) : granularity === 'quarter'
      ? `${start.slice(0, 4)}-Q${month / 3 + 1}` : start.slice(0, 7);
    cursor.setUTCMonth(month + months);
    const finish = new Date(cursor.getTime() - DAY_MS).toISOString().slice(0, 10);
    buckets.push({key, startDate: start < period.startDate ? period.startDate : start,
      endDate: finish > period.endDate ? period.endDate : finish, ids: []});
  }
  return buckets;
}
