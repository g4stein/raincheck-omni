# Raincheck

Raincheck restores prepaid Wi-Fi time when two enrolled probes corroborate an outage on the subscriber’s network. The repository includes signed outage probes, a Reactive policy, a callback registry, and a laptop-hosted access test.

Run `node --test` with Node.js 22 or newer.

## Credit policy

A plan has a network, an activation time, and a paid-through time. All times are integer Unix seconds and intervals include their start and exclude their end. Two distinct enrolled witnesses must report the same network down. Credit equals the total length of their overlapping downtime inside the original paid period. Repeated and overlapping reports count only once.

The reference function recomputes an absolute expiry from the original paid period and the full observation history. Supply verified observations only. The function does not authenticate reporters. The signed-report wrapper authenticates locally recorded observations. Unit tests use synthetic observations. The public-network demonstration requires a real outage and a confirmed Lasna-to-Base callback.

## Hotspot testnet demo

The executable path uses Base Sepolia for signed transactions from the two enrolled probe wallets, Lasna for second-by-second overlap calculation, and a Base Sepolia registry for the authenticated callback. For a short filming window the plan supports up to 256 purchased seconds. The Node reference policy also accepts longer plans.

With a Poco F5 and laptop, connect the laptop to the phone hotspot. Disable alternate uplinks on the laptop. Keep the hotspot enabled during the test and switch mobile data off and on. Both witnesses run on the laptop and share a failure domain. They demonstrate the protocol with two keys and different HTTPS targets. The witnesses are trusted to timestamp what they actually observe. The local HTTP service demonstrates a plan-gated resource. Enforcing an entire subscriber network requires integration with a router or captive portal.

### Prepare before starting the plan clock

Install Node 22, Git and Foundry. From the repository root run:

```sh
npm install
git clone https://github.com/Reactive-Network/reactive-lib-omni lib/reactive-lib-omni
git -C lib/reactive-lib-omni checkout 3ade0dcf1d27e67e5783ef807e73a1b9e0c0cce8
forge test -vv
node --test
node scripts/probe.mjs keygen a.pem
node scripts/probe.mjs keygen b.pem
node scripts/chain.mjs address a.pem
node scripts/chain.mjs address b.pem
```

Fund the two printed public addresses with Base Sepolia test ETH for reporting. Keep the dedicated testnet deployer key on your laptop. If you already made `deployer.pem`, reuse it. In PowerShell:

```powershell
$env:TESTNET_DEPLOYER_PEM = (Resolve-Path .\deployer.pem).Path
node scripts/chain.mjs deployer-address
```

The command above prints only the public address and does not connect to a chain. Compare it with the public address you funded. Optionally set `TESTNET_DEPLOYER_ADDRESS` to that address to make a mismatch stop deployment. In Bash use `export TESTNET_DEPLOYER_PEM="$PWD/deployer.pem"` instead. The older `TESTNET_DEPLOYER_KEY` input still works; set only one of the two inputs.

The deployer needs Base Sepolia test ETH and Lasna test REACT. The deployment sends 0.001 test ETH to the callback recipient and 0.1 test REACT to the reactive policy by default. BASE_FUND and LASNA_FUND override the amounts. Verify current callback fees and RPC/proxy details in the [network documentation](https://dev.reactive.network/origins-and-destinations). Deployment checks both balances before sending the first transaction. A balance above the configured funding is necessary, but the remaining balance must also cover network fees.

### Rehearse without public testnet funds

After installing the dependencies and running Forge above, run `node scripts/rehearse.mjs`. It starts two local Anvil chains, generates temporary probe wallets, deploys the contracts, uploads signed example intervals, delivers the observed log and requested callback through a simulated validator, and checks the HTTP responses. It also retries both reports and repeats callback delivery. Temporary keys are discarded. No public chain transactions are submitted. The GitHub test workflow runs this same rehearsal.

### Capture the outage

1. Run `node scripts/chain.mjs deploy demo.json A_ADDRESS B_ADDRESS`, replacing the two addresses. This deploys fresh contracts, binds the registry, and prints the plan start and network ID. The plan begins two minutes after inbox deployment and lasts four minutes. Confirm the times in demo.json.
2. Start the two probe commands below in separate terminals, replacing NETWORK with the lower-case inbox address from the manifest. Both should print a healthy baseline. Use reachable HTTPS endpoints from distinct operators and verify all four work on your connection.
3. Run `node scripts/gate.mjs demo.json`. Open the affected and control routes on localhost port 8080. When the plan becomes active, confirm both grant access.
4. Switch mobile data off for about 40 seconds while keeping the hotspot on. Restore data. Wait for both probes to print a signed interval. Credit uses only the overlap between first and last failed samples, so it can be shorter than the time shown by a stopwatch.
5. Upload the two journals. Check the origin transaction receipts, Lasna reaction and Base callback in the explorers. Refresh both HTTP routes after the original expiry and before the extended expiry. The affected request should return HTTP 200 and the control should return 403.
6. Upload the same journals again. Each witness/evidence pair is recorded once. A retried callback carries a cumulative total and cannot shorten or double the extension. The policy owner can call retry() to request delivery again if needed.

```sh
node scripts/probe.mjs watch a.pem NETWORK a a.jsonl https://example.com https://www.cloudflare.com
node scripts/probe.mjs watch b.pem NETWORK b b.jsonl https://www.wikipedia.org https://www.mozilla.org
node scripts/chain.mjs upload demo.json a.pem a.jsonl
node scripts/chain.mjs upload demo.json b.pem b.jsonl
```

A probe writes signed records locally on recovery or when closing a run across a sampling gap. Restarting a probe during an outage loses its unfinished interval. Keep laptop time synchronized and probe processes awake. Receipt links and video must come from an actual testnet run.
