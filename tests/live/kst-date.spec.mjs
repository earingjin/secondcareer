import {test,expect} from '@playwright/test';
import {kstDay,submittedDate} from '../../src/live/admin-directory-view.js';
import {AREA_COUNT,ITEM_COUNT} from '../../src/js/02-eval-config.js';
import {compareView} from '../../src/live/compare-view.js';

// Submission instants around the Korea-time midnight (UTC 15:00).
test('kstDay uses the Korea calendar day at the day boundary and for year ends', () => {
  expect(kstDay('2026-12-14T14:59:59Z')).toBe('2026-12-14');
  expect(kstDay('2026-12-14T15:00:00Z')).toBe('2026-12-15');
  expect(kstDay('2026-12-31T15:00:00Z')).toBe('2027-01-01');
  expect(kstDay('2026-12-15T09:00:00+09:00')).toBe('2026-12-15');
  expect(kstDay('2026-12-15')).toBe('2026-12-15');
  for (const bad of [null, undefined, '', '없음', 12]) expect(kstDay(bad)).toBe('');
});

test('the admin submitted-date cell and the counselor/compare day agree for the same instant', () => {
  const instant = '2026-12-14T15:30:00Z';
  expect(submittedDate(instant)).toContain('2026. 12. 15.');
  expect(kstDay(instant)).toBe('2026-12-15');
});

test('comparison header shows Korea-time dates, not the UTC prefix', () => {
  const html = compareView({record:{}, pname:() => '테스트', data:{preSubmittedAt:'2026-12-14T15:30:00Z', postSubmittedAt:'2026-12-31T16:00:00Z',
    areas:Array.from({length:AREA_COUNT},()=>({pre:1,post:2,diff:1})), items:{pre:Array(ITEM_COUNT).fill(1), post:Array(ITEM_COUNT).fill(2)}}});
  expect(html).toContain('사전 제출일 2026-12-15');
  expect(html).toContain('사후 제출일 2027-01-01');
});
