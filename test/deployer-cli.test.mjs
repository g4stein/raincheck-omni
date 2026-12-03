import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { execFile, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Wallet, hexlify } from 'ethers';

const cli = fileURLToPath(new URL('../scripts/chain.mjs', import.meta.url));
const env = { ...process.env };
for (const name of ['TESTNET_DEPLOYER_PEM', 'TESTNET_DEPLOYER_KEY', 'TESTNET_DEPLOYER_ADDRESS']) delete env[name];
function run(overrides, ...args) {
  return spawnSync(process.execPath, [cli, ...args], { env: { ...env, ...overrides }, encoding: 'utf8', timeout: 10000 });
}

test('deployer-address reads the local PEM and retains raw-key compatibility', t => {
  const folder = mkdtempSync(join(tmpdir(), 'raincheck-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, 'test deployer.pem');
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' });
  writeFileSync(path, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const rawKey = hexlify(Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url'));
  const expected = new Wallet(rawKey).address;
  for (const overrides of [{ TESTNET_DEPLOYER_PEM: path }, { TESTNET_DEPLOYER_KEY: rawKey }]) {
    const result = run({ ...overrides, TESTNET_DEPLOYER_ADDRESS: expected.toLowerCase() }, 'deployer-address');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), expected);
  }
  const result = run({ TESTNET_DEPLOYER_PEM: path, TESTNET_DEPLOYER_ADDRESS: '0x0000000000000000000000000000000000000000' }, 'deployer-address');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Deployer does not match/);
  assert.equal(result.stdout, '');
});

test('invalid, missing or conflicting deployer settings fail without exposing inputs', () => {
  const invalid = 'sensitive-invalid-test-key';
  for (const [overrides, message] of [
    [{}, /Set TESTNET_DEPLOYER_PEM/],
    [{ TESTNET_DEPLOYER_PEM: 'missing.pem' }, /Could not read a secp256k1 deployer PEM/],
    [{ TESTNET_DEPLOYER_KEY: invalid }, /Invalid TESTNET_DEPLOYER_KEY/],
    [{ TESTNET_DEPLOYER_KEY: invalid, TESTNET_DEPLOYER_PEM: 'missing.pem' }, /Set only one/],
  ]) {
    const result = run(overrides, 'deployer-address');
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    assert.equal(result.stderr.includes(invalid), false);
    assert.equal(result.stdout, '');
  }
});

test('deploy reports insufficient funds on both chains before broadcasting', async t => {
  const calls = [];
  async function mockRpc(chainId) {
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const data of req) chunks.push(data);
      const parsed = JSON.parse(Buffer.concat(chunks));
      function answer({ id, method }) {
        calls.push([chainId, method]);
        const reply = { jsonrpc: '2.0', id };
        if (method === 'eth_chainId') return { ...reply, result: '0x' + chainId.toString(16) };
        if (method === 'eth_getBalance') return { ...reply, result: '0x0' };
        return { ...reply, error: { code: -32601, message: 'unexpected RPC call' } };
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(Array.isArray(parsed) ? parsed.map(answer) : answer(parsed)));
    });
    t.after(() => server.close());
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return 'http://127.0.0.1:' + server.address().port;
  }
  const [base, lasna] = await Promise.all([mockRpc(84532), mockRpc(5318007)]);
  const folder = mkdtempSync(join(tmpdir(), 'raincheck-test-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const wallet = Wallet.createRandom();
  await assert.rejects(
    promisify(execFile)(process.execPath, [
      cli, 'deploy', join(folder, 'demo.json'), Wallet.createRandom().address, Wallet.createRandom().address
    ], { env: { ...env, BASE_RPC: base, LASNA_RPC: lasna, TESTNET_DEPLOYER_KEY: wallet.privateKey }, timeout: 10000 }),
    { stderr: /Base Sepolia ETH and Lasna REACT before deploying/ }
  );
  assert.deepEqual(calls.filter(([, method]) => method === 'eth_getBalance').map(([id]) => id).sort(), [5318007, 84532]);
  assert.ok(calls.every(([, method]) => ['eth_chainId', 'eth_getBalance'].includes(method)));
});
