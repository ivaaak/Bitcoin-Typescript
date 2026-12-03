/**
 * Headless simulation: `npm run cli -- [blocks] [hashRate]`
 * Runs the same engine as the web UI and prints the event log to the terminal.
 */
import { Simulation } from './sim/simulation';
import { formatBtc } from './core';

const targetBlocks = Number(process.argv[2] ?? 15);
const hashRate = Number(process.argv[3] ?? 40_000);

const sim = new Simulation({ hashRate, txPerSecond: 2 }, { targetBlockTimeMs: 3_000, retargetInterval: 5 });
const colors: Record<string, string> = {
  block: '\x1b[33m',
  stale: '\x1b[35m',
  reorg: '\x1b[31m',
  reject: '\x1b[31m',
  rbf: '\x1b[36m',
  retarget: '\x1b[32m',
  halving: '\x1b[32m',
  network: '\x1b[34m',
};
let printed = -1;
let last = performance.now();
const started = Date.now();

console.log(`Simulating until height ${targetBlocks} at ~${hashRate.toLocaleString()} H/s with ${sim.miners.length} miners…\n`);

function flush() {
  const fresh = sim.events.filter((e) => e.id > printed && e.type !== 'tx').reverse();
  for (const e of fresh) {
    const t = ((e.time - sim.chain.genesis.block.header.timestamp) / 1000).toFixed(1).padStart(6);
    console.log(`${t}s ${colors[e.type] ?? ''}${e.message}\x1b[0m`);
  }
  if (sim.events.length) printed = sim.events[0].id;
}

function loop() {
  const t = performance.now();
  sim.tick(t - last);
  last = t;
  flush();
  if (sim.chain.height >= targetBlocks) {
    const c = sim.chain;
    console.log('\n--- Summary ---');
    console.log(`Height ${c.height}, ${c.blocks.size} blocks seen, ${sim.staleCount()} stale`);
    console.log(`Supply ${formatBtc(c.issuedSupply())} BTC in ${c.utxos.size} UTXOs, mempool ${c.mempool.size} txs`);
    console.log(`Difficulty ${c.difficulty().toFixed(3)}x genesis, chain valid: ${c.verifyActiveChain().ok}`);
    for (const m of sim.miners) {
      console.log(`  ${m.name.padEnd(10)} ${String(m.blocksFound).padStart(3)} blocks  ${formatBtc(c.utxos.balance(m.wallet.address))} BTC`);
    }
    console.log(`Wall time ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return;
  }
  setImmediate(loop);
}
loop();
