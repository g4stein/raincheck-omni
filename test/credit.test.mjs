import test from 'node:test';
import assert from 'node:assert/strict';
import { creditedExpiry } from '../src/credit.mjs';

const plan = {network: 'test-ap', start: 100, paidThrough: 200};
const witnesses = ['a', 'b'];
const down = (witness, start, end, network = 'test-ap') => ({witness, start, end, network});
const expiry = reports => creditedExpiry(plan, witnesses, reports);

test('credits only time both witnesses observed within the paid period', () => {
  assert.equal(expiry([down('a', 90, 210), down('b', 80, 115), down('b', 195, 220)]), 220);
});

test('replays, delayed delivery and overlapping reports are order independent', () => {
  const reports = [down('a', 105, 130), down('a', 120, 150), down('b', 110, 145)];
  assert.equal(expiry(reports), 235);
  assert.equal(expiry([...reports, ...reports].reverse()), 235);
});

test('one witness, another network or an unenrolled witness cannot establish an outage', () => {
  assert.equal(expiry([down('a', 120, 160), down('b', 120, 160, 'healthy-ap'), down('c', 120, 160)]), 200);
});

test('touching intervals have no shared downtime', () => {
  assert.equal(expiry([down('a', 120, 140), down('b', 140, 160)]), 200);
});

test('invalid evidence and duplicated witness enrollment are rejected', () => {
  assert.throws(() => expiry([down('a', 130, 129)]), RangeError);
  assert.throws(() => creditedExpiry(plan, ['a', 'a'], []), TypeError);
});
