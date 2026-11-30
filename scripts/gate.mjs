import http from 'node:http';
import { readFileSync } from 'node:fs';
import { Contract, JsonRpcProvider } from 'ethers';

const manifest = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const rpc = new JsonRpcProvider(process.env.BASE_RPC || 'https://sepolia.base.org');
if ((await rpc.getNetwork()).chainId !== 84532n) throw Error('Expected Base Sepolia');
const registry = new Contract(manifest.registry,['function expiry() view returns(uint256)',
  'function start() view returns(uint64)','function paidThrough() view returns(uint64)'],rpc);
const [start,original] = (await Promise.all([registry.start(),registry.paidThrough()])).map(Number);
const server = http.createServer(async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Content-Type','text/plain; charset=utf-8');
  if (!['/affected','/control'].includes(req.url)) {
    res.writeHead(200); res.end('Raincheck test service\n/affected uses verified credit. /control uses original expiry.\nRefresh each route to request fresh access.'); return;
  }
  try {
    const expiry = req.url === '/affected' ? Number(await registry.expiry()) : original;
    const now = Math.floor(Date.now()/1000);
    const active = start <= now && now < expiry;
    res.writeHead(active ? 200 : 403);
    res.end(JSON.stringify({route:req.url,access:active?'granted':'denied',now,start,original,expiry,
      creditSeconds:expiry-original},null,2));
  } catch {
    res.writeHead(503); res.end('Registry unavailable. Cannot authorize a credited request.');
  }
});
server.listen(8080,'127.0.0.1',()=>console.log('Test HTTP service: http://127.0.0.1:8080'));
