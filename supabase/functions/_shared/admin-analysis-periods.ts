import {APIError} from './registration-http.ts';

export type TrendGranularity = 'month' | 'quarter' | 'year';
type DateRange = {startDate: string; endDate: string};
const DAY_MS = 86_400_000;
const KST_OFFSET_MS = 9 * 3_600_000;
const MAX_BUCKETS = 120;

export function submittedDay(row: {status: string; submitted_at?: string} | undefined) {
  if (row?.status !== 'submitted' || typeof row.submitted_at !== 'string') return null;
  const timestamp = Date.parse(row.submitted_at) + KST_OFFSET_MS;
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString().slice(0, 10) : null;
}

export function overlaps(left: DateRange, right: DateRange) {
  return left.startDate <= right.endDate && left.endDate >= right.startDate;
}

// UTC date arithmetic on KST calendar dates keeps bucket boundaries independent of the host timezone.
export function buildTrendBuckets(period: DateRange, granularity: TrendGranularity) {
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
