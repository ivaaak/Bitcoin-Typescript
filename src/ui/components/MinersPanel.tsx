import type { CSSProperties } from 'react';
import { hexToBigint, workForTarget } from '../../core';
import { SimMiner } from '../../sim/simulation';
import { useSelection, useSim } from '../context';
import { btcFixed, fmtNum, short, zeroSplit } from '../util';

export function MinersPanel() {
  const sim = useSim();
  const { refresh } = useSelection();
  const total = sim.totalWeight();
  return (
    <div className="panel grow">
      <div className="panel-head">
        <h2>Miners</h2>
        <button
          className="btn small"
          disabled={sim.miners.length >= 8}
          onClick={() => {
            const m = sim.addMiner(15);
            sim.log('network', `${m.name} joined the network`, { color: m.color });
            refresh();
          }}
        >
          + Add miner
        </button>
      </div>
      <div className="miners">
        {sim.miners.map((m) => (
          <MinerCard key={m.id} m={m} share={m.weight / total} />
        ))}
      </div>
    </div>
  );
}

function MinerCard({ m, share }: { m: SimMiner; share: number }) {
  const sim = useSim();
  const { openBlock, refresh } = useSelection();
  const tpl = m.template;
  const target = tpl?.header.target ?? '';
  const expected = target ? Number(workForTarget(hexToBigint(target))) : 0;
  const tried = m.worker?.hashes ?? 0;
  const lagging = m.tip !== sim.chain.tip;
  const [tz, trest] = zeroSplit(target);
  const best = m.worker?.bestHash ?? '';
  const [bz, brest] = zeroSplit(best);
  const balance = sim.chain.utxos.balance(m.wallet.address);

  return (
    <div className={`miner ${m.isolated ? 'isolated' : ''}`} style={{ '--c': m.color } as CSSProperties}>
      <div className="miner-head">
        <span className="dot" />
        <b>{m.name}</b>
        <span className="muted">{(share * 100).toFixed(0)}% of hash power</span>
        <span className="spacer" />
        <span className="muted">{fmtNum(m.hashRate)} H/s</span>
      </div>
      <div className="miner-body">
        <div className="kv">
          <span>Mining on</span>
          <span>
            <a onClick={() => openBlock(m.tip.hash)}>#{m.tip.height}</a>{' '}
            {m.isolated ? (
              <span className="tag warn">partitioned</span>
            ) : lagging ? (
              <span className="tag warn" title="Hasn't heard about the latest block yet">
                behind
              </span>
            ) : (
              <span className="tag ok">tip</span>
            )}{' '}
            <span className="muted">{tpl ? `${tpl.transactions.length - 1} tx in template` : ''}</span>
          </span>
        </div>
        <div className="kv">
          <span>Nonce</span>
          <span className="mono">
            {m.worker?.nonce.toLocaleString()} <span className="muted">({((tried / Math.max(expected, 1)) * 100).toFixed(0)}% of expected work)</span>
          </span>
        </div>
        <div className="hash-stream mono">
          <div className="hash-line target" title="A block hash must be numerically ≤ this target">
            <span className="hl">target</span>
            <span className="z">{tz}</span>
            {trest.slice(0, 28 - tz.length)}…
          </div>
          <div className="hash-line best" title="Lowest hash found for the current template">
            <span className="hl">best</span>
            <span className="z">{bz}</span>
            {brest.slice(0, 28 - bz.length)}…
          </div>
          {m.lastAttempts
            .slice()
            .reverse()
            .slice(0, 3)
            .map((a) => {
              const [z, rest] = zeroSplit(a.hash);
              return (
                <div className="hash-line" key={a.nonce}>
                  <span className="hl">{String(a.nonce).padStart(7, ' ')}</span>
                  <span className="z">{z}</span>
                  {rest.slice(0, 28 - z.length)}…
                </div>
              );
            })}
        </div>
        <div className="kv">
          <span>Found</span>
          <span>
            {m.blocksFound} blocks · <b>{btcFixed(balance, 2)} BTC</b> <span className="muted mono">{short(m.wallet.address, 10)}</span>
          </span>
        </div>
        <div className="miner-controls">
          <input
            type="range"
            min={1}
            max={100}
            value={m.weight}
            title="Relative hash power"
            onChange={(e) => {
              m.weight = Number(e.target.value);
              refresh();
            }}
          />
          <button
            className={`btn small ${m.isolated ? 'primary' : ''}`}
            onClick={() => {
              sim.setIsolated(m, !m.isolated);
              refresh();
            }}
            title="Cut this miner off from the network. It keeps mining a private branch which is broadcast when it reconnects."
          >
            {m.isolated ? 'Reconnect' : 'Partition'}
          </button>
          <button
            className="btn small ghost"
            disabled={sim.miners.length <= 1}
            onClick={() => {
              sim.removeMiner(m.id);
              refresh();
            }}
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  );
}
