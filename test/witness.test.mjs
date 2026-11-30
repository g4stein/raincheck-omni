import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { expiryFromSignedReports, signObservation } from '../src/witness.mjs';

const pair = () => generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
const a = pair(), b = pair();
const plan = { network: 'demo-ap', start: 100, paidThrough: 200 };
const enrollment = new Map([['a', a.publicKey], ['b', b.publicKey]]);
const report = (witness, start, end, key) => signObservation({ network: plan.network, witness, start, end }, key);
const first = report('a', 110, 170, a.privateKey);
const second = report('b', 125, 175, b.privateKey);
const expiry = reports => expiryFromSignedReports(plan, enrollment, reports);

test('two authenticated witnesses return 45 seconds, including after replay', () => {
  assert.equal(expiry([second, first, first]), 245);
  assert.equal(expiry([first]), 200);
});
test('changed times and signatures made by another key fail authentication', () => {
  assert.throws(() => expiry([{ ...first, end: 180 }]), /signature/);
  assert.throws(() => expiry([report('b', 100, 199, a.privateKey)]), /signature/);
});
test('reports for another network do not count or transfer between networks', () => {
  const other = { ...plan, network: 'other' };
  assert.equal(expiryFromSignedReports(other, enrollment, [first, second]), 200);
  assert.throws(() => expiryFromSignedReports(other, enrollment, [{...first, network: 'other'}]), /signature/);
});
test('two names cannot enroll the same probe key twice', () => {
  assert.throws(() => expiryFromSignedReports(plan, new Map([['a', a.publicKey], ['b', a.publicKey]]), []), /different keys/);
});
