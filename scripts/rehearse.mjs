// Rehearse both testnets locally. Only the Reactive validator and callback transport are simulated.
import assert from 'node:assert/strict';
import { createPrivateKey } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { Contract, JsonRpcProvider, Wallet, parseEther, toBeHex } from 'ethers';
import { signObservation } from '../src/witness.mjs';

const run = promisify(execFile);
const dir = await mkdtemp(join(tmpdir(), 'raincheck-demo-'));
const processes = [];
const system = '0x8888888888888888888888888888888888888888';
const proxy = '0x476F44b11F5C942c58f4c8E3d0300E5710743585';
const env = {...process.env, BASE_RPC:'http://127.0.0.1:18545', LASNA_RPC:'http://127.0.0.1:18546',
  TESTNET_DEPLOYER_KEY:Wallet.createRandom().privateKey,
  TESTNET_DEPLOYER_PEM:"", TESTNET_DEPLOYER_ADDRESS:"", BASE_FUND:"0.001", LASNA_FUND:"0.1"};
const cli = async (script, ...args) => (await run(process.execPath, [script, ...args], {env})).stdout.trim();
const artifact = async path => JSON.parse(await readFile('out/' + path + '.json','utf8'));
const base = new JsonRpcProvider(env.BASE_RPC);
const lasna = new JsonRpcProvider(env.LASNA_RPC);
async function waitFor(fn) {
  for (let attempt=0; attempt<60; attempt++) {
    try { return await fn(); } catch (err) { if (attempt === 59) throw err; }
    await delay(200);
  }
}
async function fund(rpc,address) {
  await rpc.send('anvil_setBalance',[address,toBeHex(parseEther('10'))]);
}
async function impersonate(rpc,address) {
  await fund(rpc,address);
  await rpc.send('anvil_impersonateAccount',[address]);
  return await rpc.getSigner(address);
}
try {
  for (const [port,id] of [[18545,84532],[18546,5318007]]) {
    processes.push(spawn('anvil',['--port',String(port),'--chain-id',String(id),'--silent'],{stdio:'ignore'}));
  }
  await Promise.all([base,lasna].map(rpc=>waitFor(()=>rpc.send('eth_chainId',[]))));
  const owner = new Wallet(env.TESTNET_DEPLOYER_KEY).address;
  await Promise.all([fund(base,owner),fund(lasna,owner)]);
  const stub = await artifact('Raincheck.t.sol/SystemStub');
  await lasna.send('anvil_setCode',[system,stub.deployedBytecode.object]);
  const probes = [];
  for (const name of ['a','b']) {
    const keyfile = join(dir,name+'.pem');
    await cli('scripts/probe.mjs','keygen',keyfile);
    const address = await cli('scripts/chain.mjs','address',keyfile);
    await fund(base,address);
    probes.push({name,keyfile,address});
  }
  const manifest = join(dir,'demo.json');
  await cli('scripts/chain.mjs','deploy',manifest,...probes.map(p=>p.address));
  const m = JSON.parse(await readFile(manifest,'utf8'));
  await base.send('evm_setNextBlockTimestamp',[m.paidThrough+1]);
  await base.send('evm_mine',[]);
  const origin = new Contract(m.inbox,(await artifact('Raincheck.sol/OutageInbox')).abi,base);
  const policy = new Contract(m.policy,(await artifact('Raincheck.sol/RaincheckPolicy')).abi,await impersonate(lasna,system));
  const registry = new Contract(m.registry,(await artifact('Raincheck.sol/AccessRegistry')).abi,await impersonate(base,proxy));
  const transport = new Contract(system,stub.abi,lasna);
  for (const [index,p] of probes.entries()) {
    const key = createPrivateKey(await readFile(p.keyfile));
    const report = signObservation({network:m.network,witness:p.name,start:m.start+index*10,end:m.start+55},key);
    const journal = join(dir,p.name+'.jsonl');
    await writeFile(journal,JSON.stringify(report)+'\n');
    const output = await cli('scripts/chain.mjs','upload',manifest,p.keyfile,journal);
    const hash = output.match(/Origin transaction (0x[0-9a-f]{64})/i)?.[1];
    assert.ok(hash,'missing origin receipt');
    const receipt = await base.getTransactionReceipt(hash);
    const log = receipt.logs.find(x=>x.address.toLowerCase()===m.network);
    assert.ok(log);
    await (await policy.react([84532,log.address,log.topics[0],log.topics[1],0,0,log.data,
      log.blockNumber,0,log.blockHash,hash,log.index])).wait();
    assert.equal(await policy.credit(),index===0?0n:45n);
    assert.equal(await cli('scripts/chain.mjs','upload',manifest,p.keyfile,journal),'');
  }
  assert.equal(await transport.recipient(),m.registry);
  const args = registry.interface.decodeFunctionData('extend',await transport.payload());
  assert.equal(args[0],'0x0000000000000000000000000000000000000000');
  const testClock = join(dir,'gate-clock.mjs');
  await writeFile(testClock,'Date.now = () => '+((m.paidThrough+5)*1000)+';');
  // Freeze only the gate's wall clock five seconds after the original expiry.
  processes.push(spawn(process.execPath,['--import',pathToFileURL(testClock).href,'scripts/gate.mjs',manifest],{env,stdio:'inherit'}));
  const get = async route=>fetch('http://127.0.0.1:8080/'+route);
  assert.equal((await waitFor(()=>get('affected'))).status,403);
  await (await registry.extend(m.policy,args[1])).wait();
  await (await registry.extend(m.policy,args[1])).wait();
  const affected = await get('affected');
  assert.equal(affected.status,200);
  assert.equal((await affected.json()).creditSeconds,45);
  assert.equal((await get('control')).status,403);
  if (process.env.GITHUB_ACTIONS === 'true' || process.env.CHROME_BIN) {
    const {stdout:html} = await run(process.env.CHROME_BIN || 'google-chrome',[
      '--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage',
      '--user-data-dir='+join(dir,'chrome'),'--virtual-time-budget=4000',
      '--dump-dom','http://127.0.0.1:8080/'
    ],{timeout:30000});
    for (const expected of ['>Access granted<','>Access denied<','>45 s<','>0 s<']) {
      assert.ok(html.includes(expected),'Missing dashboard result '+expected);
    }
    console.log('Dashboard rendered both decisions and credit amounts in Chrome.');
  }
  console.log('Local rehearsal passed: two signed reports, one 45-second credit, affected HTTP 200, control HTTP 403.');
} finally {
  for (const proc of processes) proc.kill();
  base.destroy();
  lasna.destroy();
  await rm(dir,{recursive:true,force:true});
}
