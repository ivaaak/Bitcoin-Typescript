import type { ReactNode } from 'react';
import { useState } from 'react';
import {
  blockSubsidy,
  computeTxId,
  hashHeader,
  hexToBigint,
  leadingZeroBits,
  merkleLevels,
  merkleRoot,
  sumOutputs,
  txVsize,
} from '../../core';
import { useSelection, useSim } from '../context';
import { btc, fmtNum, short, zeroSplit } from '../util';
import { Modal } from './Modal';

export function BlockDetail({ hash }: { hash: string }) {
  const sim = useSim();
  const { openBlock, openTx } = useSelection();
  const [leaf, setLeaf] = useState<number | null>(null);
  const [tampered, setTampered] = useState(false);
  const entry = sim.chain.blocks.get(hash);
  if (!entry) return null;
  const b = entry.block;
  const h = b.header;
  const active = sim.chain.isActive(entry);
  const status = entry.hidden ? 'private (withheld)' : active ? 'active chain' : entry.status === 'invalid' ? 'invalid' : 'stale fork';
  const conf = active ? sim.chain.tip.height - entry.height + 1 : 0;
  const ids = b.transactions.map((t) => t.id);
  const next = active ? sim.chain.atHeight(entry.height + 1) : entry.children[0];

  // Tamper demo: change the coinbase payout and recompute everything.
  let tamper: { root: string; hash: string; meets: boolean } | null = null;
  if (tampered) {
    const cb = b.transactions[0];
    const forged = { ...cb, outputs: cb.outputs.map((o, i) => (i === 0 ? { ...o, value: o.value + 100_000_000 } : o)) };
    const forgedId = computeTxId(forged);
    const root = merkleRoot([forgedId, ...ids.slice(1)]);
    const newHash = hashHeader({ ...h, merkleRoot: root });
    tamper = { root, hash: newHash, meets: hexToBigint(newHash) <= hexToBigint(h.target) };
  }

  const [hz, hrest] = zeroSplit(entry.hash);
  const [tz, trest] = zeroSplit(h.target);

  return (
    <Modal title={`Block #${entry.height}`} onClose={() => openBlock(null)}>
      <div className="detail-grid">
        <div>
          <div className="kv">
            <span>Status</span>
            <span>
              <span className={`tag ${active ? 'ok' : 'warn'}`}>{status}</span> {conf > 0 && `${conf} confirmations`}
            </span>
          </div>
          <div className="kv">
            <span>Mined by</span>
            <span>{b.meta?.miner ?? '—'}</span>
          </div>
          <div className="kv">
            <span>Timestamp</span>
            <span>{new Date(h.timestamp).toLocaleTimeString()}</span>
          </div>
          <div className="kv">
            <span>Transactions</span>
            <span>
              {b.transactions.length} · {fmtNum(b.transactions.reduce((s, t) => s + txVsize(t), 0))} vB of {fmtNum(sim.params.maxBlockVsize)}
            </span>
          </div>
          <div className="kv">
            <span>Reward</span>
            <span>
              {btc(blockSubsidy(entry.height, sim.params))} subsidy + {btc(entry.fees ?? 0)} fees ={' '}
              <b>{btc(sumOutputs(b.transactions[0]))} BTC</b>
            </span>
          </div>
          <div className="kv">
            <span>Nonce</span>
            <span className="mono">{h.nonce.toLocaleString()}</span>
          </div>
          <div className="kv">
            <span>Chain work</span>
            <span className="mono">{fmtNum(Number(entry.chainWork))} hashes (expected)</span>
          </div>
          {entry.invalidReason && (
            <div className="kv">
              <span>Invalid</span>
              <span className="neg">{entry.invalidReason}</span>
            </div>
          )}
        </div>
        <div className="header-box mono">
          <div className="header-title">Block header → SHA256(SHA256(header))</div>
          <Field k="version" v={String(h.version)} />
          <Field
            k="prevHash"
            v={
              entry.parent ? (
                <a onClick={() => openBlock(entry.parent!.hash)}>{short(h.prevHash, 24)}</a>
              ) : (
                short(h.prevHash, 24)
              )
            }
          />
          <Field k="merkleRoot" v={short(h.merkleRoot, 24)} />
          <Field k="timestamp" v={String(h.timestamp)} />
          <Field k="target" v={<><span className="z">{tz}</span>{trest.slice(0, 24 - tz.length)}…</>} />
          <Field k="nonce" v={String(h.nonce)} />
          <div className="arrow">↓</div>
          <Field k="hash" v={<><span className="z">{hz}</span>{hrest.slice(0, 24 - hz.length)}…</>} />
          <div className="muted small">
            {leadingZeroBits(entry.hash)} leading zero bits · hash ≤ target ✔
            {next && (
              <>
                {' '}
                · next block <a onClick={() => openBlock(next.hash)}>#{next.height}</a> commits to this hash
              </>
            )}
          </div>
          {entry.height > 0 && (
            <div className="tamper">
              <label className="check">
                <input type="checkbox" checked={tampered} onChange={(e) => setTampered(e.target.checked)} /> Tamper: pay the
                miner +1 BTC extra
              </label>
              {tamper && (
                <div className="small">
                  <div>
                    merkleRoot → <span className="neg">{short(tamper.root, 20)}</span>
                  </div>
                  <div>
                    hash → <span className="neg">{short(tamper.hash, 20)}</span>
                  </div>
                  <div className={tamper.meets ? 'pos' : 'neg'}>
                    {tamper.meets
                      ? 'Lucky! still meets the target – but the next block’s prevHash no longer matches.'
                      : `✖ no longer meets the target. To forge it you'd need to redo ~${fmtNum(Number(entry.chainWork - (entry.parent?.chainWork ?? 0n)))} hashes for this block and every block after it.`}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <h3>Merkle tree</h3>
      <p className="muted small">
        The header commits to every transaction through one 32-byte root. Click a transaction to see its Merkle proof — the
        only hashes a light (SPV) wallet needs to verify inclusion.
      </p>
      <MerkleTree ids={ids} leaf={leaf} />

      <h3>Transactions</h3>
      <div className="tx-table">
        {b.transactions.map((t, i) => {
          const isCb = i === 0;
          return (
            <div
              key={t.id}
              className={`tx-row ${leaf === i ? 'on' : ''}`}
              onMouseEnter={() => setLeaf(i)}
              onClick={() => openTx(t.id)}
            >
              <span className="mono">{short(t.id, 12)}</span>
              <span>{isCb ? <span className="tag ok">coinbase</span> : `${t.inputs.length} in → ${t.outputs.length} out`}</span>
              <span className="muted">{t.outputs.map((o) => sim.nameOf(o.address)).join(', ')}</span>
              <span className="mono right">{btc(sumOutputs(t))} BTC</span>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

function Field({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="field">
      <span className="fk">{k}</span>
      <span className="fv">{v}</span>
    </div>
  );
}

function MerkleTree({ ids, leaf }: { ids: string[]; leaf: number | null }) {
  const levels = merkleLevels(ids);
  // Draw only the levels small enough to fit.
  const start = levels.findIndex((l) => l.length <= 16);
  const drawn = levels.slice(start);
  const W = 760;
  const rowH = 46;
  const H = drawn.length * rowH + 10;

  // Path from the hovered leaf to the root, plus its siblings (the proof).
  const path = new Set<string>();
  const proof = new Set<string>();
  if (leaf !== null) {
    let idx = leaf;
    for (let l = 0; l < levels.length; l++) {
      path.add(`${l}:${idx}`);
      const sib = idx % 2 ? idx - 1 : idx + 1;
      if (l < levels.length - 1) proof.add(`${l}:${Math.min(sib, levels[l].length - 1)}`);
      idx = Math.floor(idx / 2);
    }
  }

  const pos = (level: number, i: number) => {
    const n = levels[level].length;
    const row = drawn.length - 1 - (level - start);
    return { x: ((i + 0.5) / n) * W, y: 8 + row * rowH };
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="merkle">
      {drawn.map((lvl, li) => {
        const level = li + start;
        if (level === levels.length - 1) return null;
        return lvl.map((_, i) => {
          const a = pos(level, i);
          const p = pos(level + 1, Math.floor(i / 2));
          return <line key={`e${level}:${i}`} x1={a.x} y1={a.y} x2={p.x} y2={p.y + 26} className={`m-edge ${path.has(`${level}:${i}`) ? 'on' : ''}`} />;
        });
      })}
      {drawn.map((lvl, li) => {
        const level = li + start;
        const boxW = Math.min(88, W / lvl.length - 6);
        return lvl.map((hsh, i) => {
          const { x, y } = pos(level, i);
          const key = `${level}:${i}`;
          const cls = path.has(key) ? 'on' : proof.has(key) ? 'proof' : '';
          return (
            <g key={key} transform={`translate(${x - boxW / 2},${y})`} className={`m-node ${cls}`}>
              <rect width={boxW} height={26} rx={5} />
              <text x={boxW / 2} y={17} textAnchor="middle">
                {level === levels.length - 1 ? 'root ' : ''}
                {hsh.slice(0, boxW > 70 ? 8 : 4)}
              </text>
              <title>{hsh}</title>
            </g>
          );
        });
      })}
    </svg>
  );
}
