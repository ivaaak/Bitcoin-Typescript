import { blockSubsidy } from '../../core';
import { useSim } from '../context';
import { btc, fmtDuration, fmtNum } from '../util';

export function TopBar() {
  const sim = useSim();
  const c = sim.chain;
  const p = sim.params;
  const intervals = sim.recentBlockIntervals(p.retargetInterval);
  const avg = intervals.length ? intervals.reduce((s, x) => s + x.interval, 0) / intervals.length : 0;
  const sinceLast = sim.time - c.tip.block.header.timestamp;
  const nextHalving = p.halvingInterval - (c.height % p.halvingInterval);
  const nextRetarget = p.retargetInterval - (c.height % p.retargetInterval);

  const stats: [string, string, string?][] = [
    ['Height', `#${c.height}`, `${c.blocks.size} blocks seen · ${sim.staleCount()} stale`],
    ['Difficulty', c.difficulty().toFixed(3) + '×', `retarget in ${nextRetarget} blocks`],
    ['Hash rate', fmtNum(sim.measuredHashRate()) + ' H/s', `budget ${fmtNum(sim.config.hashRate)} H/s`],
    ['Avg block time', avg ? fmtDuration(avg) : '—', `target ${fmtDuration(p.targetBlockTimeMs)} · last ${fmtDuration(sinceLast)} ago`],
    ['Subsidy', btc(blockSubsidy(c.height + 1, p)) + ' BTC', `halving in ${nextHalving} blocks`],
    ['Supply', btc(c.issuedSupply(), 2) + ' BTC', `${c.utxos.size} UTXOs`],
    ['Mempool', `${c.mempool.size} tx`, `${fmtNum(c.mempool.vsize)} vB · ${(c.mempool.vsize / p.maxBlockVsize).toFixed(1)} blocks`],
  ];

  return (
    <header className="topbar">
      <div className="brand">
        <span className="logo">₿</span>
        <div>
          <div className="brand-title">Bitcoin Simulator</div>
          <div className="brand-sub">real SHA-256 proof of work · secp256k1 signatures · UTXOs</div>
        </div>
      </div>
      <div className="stats">
        {stats.map(([label, value, sub]) => (
          <div className="stat" key={label}>
            <div className="stat-label">{label}</div>
            <div className="stat-value">{value}</div>
            {sub && <div className="stat-sub">{sub}</div>}
          </div>
        ))}
      </div>
      <div className="top-actions">
        <button className={sim.running ? 'btn' : 'btn primary'} onClick={() => (sim.running = !sim.running)} title="Space">
          {sim.running ? '❚❚ Pause' : '▶ Run'}
        </button>
        <button
          className="btn ghost"
          onClick={() => {
            if (confirm('Start a fresh chain from a new genesis block?')) sim.reset();
          }}
        >
          ↺ Reset
        </button>
      </div>
    </header>
  );
}
