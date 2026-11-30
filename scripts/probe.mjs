import { generateKeyPairSync, createPrivateKey } from 'node:crypto';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { signObservation } from '../src/witness.mjs';
import { OutageSampler, reachable } from '../src/probe.mjs';

const [command, keyfile, network, witness, journal, ...urls] = process.argv.slice(2);
if (command === 'keygen' && keyfile) {
  const {privateKey} = generateKeyPairSync('ec', {namedCurve: 'secp256k1'});
  writeFileSync(keyfile, privateKey.export({type: 'pkcs8', format: 'pem'}), {mode: 0o600, flag: 'wx'});
} else if (command === 'watch' && keyfile && network && witness && journal && urls.length >= 2) {
  const targets = urls.map(u => new URL(u));
  if (targets.some(u => u.protocol !== 'https:' || u.username || u.password) ||
      new Set(targets.map(u => u.hostname)).size < 2) throw Error('Use distinct HTTPS origins');
  const key = createPrivateKey(readFileSync(keyfile));
  const sampler = new OutageSampler();
  // Establish a healthy baseline for every endpoint before accepting failures.
  const initial = await Promise.all(targets.map(u => reachable(u)));
  if (!initial.every(Boolean)) throw Error('Baseline failed. Check the hotspot and both HTTPS targets.');
  console.log('Baseline established for ' + witness);
  while (true) {
    const up = (await Promise.all(targets.map(u => reachable(u)))).some(Boolean);
    const interval = sampler.sample(Math.floor(Date.now()/1000), up);
    if (interval) {
      const report = signObservation({network, witness, ...interval}, key);
      appendFileSync(journal, JSON.stringify(report) + '\n', {mode: 0o600, flush: true});
      console.log('Signed interval', interval);
    }
    await delay(1000);
  }
} else {
  throw Error('Use keygen KEY.pem or watch KEY.pem NETWORK WITNESS JOURNAL.jsonl HTTPS_URL HTTPS_URL');
}
