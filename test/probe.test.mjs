import assert from 'node:assert/strict';
import test from 'node:test';
import { OutageSampler } from '../src/probe.mjs';

test('only corroboratable failing samples contribute elapsed time', () => {
  const sampler = new OutageSampler();
  assert.equal(sampler.sample(50, true), null);
  assert.equal(sampler.sample(52, false), null);
  assert.equal(sampler.sample(55, false), null);
  assert.deepEqual(sampler.sample(59, true), {start:52, end:55});
  assert.equal(sampler.sample(62, true), null);
});
test('suspension divides failed runs and a lone failure contributes zero seconds', () => {
  const sampler = new OutageSampler();
  sampler.sample(10, false);
  sampler.sample(13, false);
  assert.deepEqual(sampler.sample(90, false), {start:10, end:13});
  assert.equal(sampler.sample(92, true), null);
});
