import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScheduleSpec, nextRun, nextRunFor } from '../src/schedule/cron.js';

test('parseScheduleSpec accepts every / hourly / daily / time', () => {
  assert.deepEqual(parseScheduleSpec('every 15 m'), { type: 'every', minutes: 15, spec: 'every 15 m' });
  assert.equal(parseScheduleSpec('every 2 h').minutes, 120);
  assert.equal(parseScheduleSpec('hourly').minutes, 60);
  assert.deepEqual(parseScheduleSpec('daily 09:30'), { type: 'daily', hour: 9, minute: 30, spec: 'daily 09:30' });
  assert.equal(parseScheduleSpec('08:05').type, 'daily');
  assert.equal(parseScheduleSpec('bogus'), null);
  assert.equal(parseScheduleSpec('every 0 m'), null);
});

test('nextRun for every aligns to the interval', () => {
  const from = new Date('2026-01-01T10:07:00').getTime();
  const next = new Date(nextRun(parseScheduleSpec('every 15 m'), from));
  assert.equal(next.getHours(), 10);
  assert.equal(next.getMinutes(), 15);
});

test('nextRun for daily picks today or tomorrow', () => {
  const spec = parseScheduleSpec('daily 09:00');
  const before = new Date('2026-01-01T08:00:00').getTime();
  assert.equal(new Date(nextRun(spec, before)).getDate(), 1);
  const after = new Date('2026-01-01T10:00:00').getTime();
  assert.equal(new Date(nextRun(spec, after)).getDate(), 2);
});

test('nextRun for a cron subset', () => {
  const from = new Date('2026-01-01T10:00:00').getTime();
  const next = new Date(nextRun(parseScheduleSpec('30 14 * * *'), from));
  assert.equal(next.getHours(), 14);
  assert.equal(next.getMinutes(), 30);
});

test('nextRun for weekday cron skips to the right day', () => {
  const from = new Date('2026-01-01T00:00:00').getTime(); // Thursday
  const next = new Date(nextRun(parseScheduleSpec('0 6 * * 1'), from)); // Monday 06:00
  assert.equal(next.getDay(), 1);
  assert.equal(next.getHours(), 6);
});

test('nextRunFor returns null for invalid spec', () => {
  assert.equal(nextRunFor('nope'), null);
});
