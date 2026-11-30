import { createPrivateKey, createPublicKey, verify, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Contract, ContractFactory, JsonRpcProvider, NonceManager, Wallet, hexlify, parseEther } from 'ethers';

const [command, ...args] = process.argv.slice(2);
const baseRpc = process.env.BASE_RPC || 'https://sepolia.base.org';
const lasnaRpc = process.env.LASNA_RPC || 'https://lasna-rpc.rnk.dev/';
const proxy = '0x476F44b11F5C942c58f4c8E3d0300E5710743585';
const load = path => JSON.parse(readFileSync(path, 'utf8'));
function probeKey(path) {
  const key = createPrivateKey(readFileSync(path));
  const jwk = key.export({format:'jwk'});
  if (jwk.crv !== 'secp256k1') throw Error('Expected a probe secp256k1 key');
  return { key, wallet:new Wallet(hexlify(Buffer.from(jwk.d, 'base64url'))) };
}
async function provider(url, id) {
  const rpc = new JsonRpcProvider(url);
  if ((await rpc.getNetwork()).chainId !== BigInt(id)) throw Error('Incorrect testnet RPC');
  return rpc;
}
async function deploy(signer, name, params, funding = '0') {
  const artifact = load('out/Raincheck.sol/' + name + '.json');
  const factory = new ContractFactory(artifact.abi, artifact.bytecode.object, signer);
  const contract = await factory.deploy(...params, {value:parseEther(funding)});
  console.log(name, await contract.getAddress(), contract.deploymentTransaction().hash);
  await contract.waitForDeployment();
  return contract;
}
if (command === 'address') {
  console.log(probeKey(args[0]).wallet.address);
} else if (command === 'deploy') {
  const [manifest, a, b] = args;
  if (!manifest || !a || !b || existsSync(manifest)) throw Error('Provide a new manifest path and two probe addresses');
  const base = await provider(baseRpc,84532);
  const lasna = await provider(lasnaRpc,5318007);
  const deployer = new Wallet(process.env.TESTNET_DEPLOYER_KEY);
  const dst = new NonceManager(deployer.connect(base));
  const src = new NonceManager(deployer.connect(lasna));
  const inbox = await deploy(dst,'OutageInbox',[a,b]);
  const start = (await base.getBlock('latest')).timestamp + 120;
  const paidThrough = start + 240;
  const policy = await deploy(src,'RaincheckPolicy',[84532,inbox.target,start,paidThrough],process.env.LASNA_FUND || '0.1');
  const gate = await deploy(dst,'AccessRegistry',[proxy,policy.target,start,paidThrough],process.env.BASE_FUND || '0.001');
  await (await policy.bindRegistry(gate.target)).wait();
  writeFileSync(manifest, JSON.stringify({inbox:inbox.target,policy:policy.target,registry:gate.target,
    network:inbox.target.toLowerCase(),start,paidThrough,baseChainId:84532,reactiveChainId:5318007},null,2),{flag:'wx'});
  console.log('Probe network ID:',inbox.target.toLowerCase(), 'Plan starts',new Date(start*1000).toISOString());
} else if (command === 'upload') {
  const [manifest, keyfile, journal] = args;
  const m = load(manifest);
  const base = await provider(baseRpc,84532);
  const {key,wallet} = probeKey(keyfile);
  const inbox = new Contract(m.inbox,['function first() view returns(address)','function second() view returns(address)',
    'function submitted(address,bytes32) view returns(bool)','function report(uint64,uint64,bytes32)'],new NonceManager(wallet.connect(base)));
  const witness = wallet.address === await inbox.first() ? 'a' : wallet.address === await inbox.second() ? 'b' : null;
  if (!witness) throw Error('Probe wallet is not enrolled');
  const lines = readFileSync(journal,'utf8').split('\n').filter(Boolean);
  for (const line of lines) {
    const r = JSON.parse(line);
    if (r.network !== m.inbox.toLowerCase() || r.witness !== witness) throw Error('Wrong network or witness in journal');
    const payload = JSON.stringify(['raincheck.outage.v1',r.network,r.witness,r.start,r.end]);
    if (!verify('sha256',Buffer.from(payload),{key:createPublicKey(key),dsaEncoding:'ieee-p1363'},Buffer.from(r.signature,'hex'))) throw Error('Invalid journal signature');
    const evidence = '0x' + createHash('sha256').update(payload).digest('hex');
    if (await inbox.submitted(wallet.address,evidence)) continue;
    const tx = await inbox.report(r.start,r.end,evidence);
    console.log('Origin transaction',tx.hash);
    await tx.wait();
  }
} else throw Error('Use address KEY.pem, deploy MANIFEST PROBE_A_ADDRESS PROBE_B_ADDRESS, or upload MANIFEST KEY.pem JOURNAL.jsonl');
