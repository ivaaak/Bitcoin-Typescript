import { isCoinbase, merkleProof, sumOutputs, txVsize, verifyHash, verifyMerkleProof } from '../../core';
import { useSelection, useSim } from '../context';
import { btc, short } from '../util';
import { Modal } from './Modal';

export function TxDetail({ id }: { id: string }) {
  const sim = useSim();
  const { openTx, openBlock } = useSelection();
  const found = sim.chain.findTx(id) ?? findAnywhere(sim, id);
  if (!found) {
    return (
      <Modal title="Transaction" onClose={() => openTx(null)}>
        <p>
          <span className="mono">{id}</span> is no longer known – it was replaced (RBF), conflicted with a block, or never
          accepted.
        </p>
      </Modal>
    );
  }
  const { tx, entry, mempool } = found;
  const cb = isCoinbase(tx);
  const prevOut = (txid: string, vout: number) => sim.chain.findTx(txid)?.tx.outputs[vout] ?? findAnywhere(sim, txid)?.tx.outputs[vout];
  const inValue = tx.inputs.reduce((s, i) => s + (prevOut(i.txid, i.vout)?.value ?? 0), 0);
  const fee = cb ? 0 : inValue - sumOutputs(tx);
  const vsize = txVsize(tx);
  const conf = entry && sim.chain.isActive(entry) ? sim.chain.tip.height - entry.height + 1 : 0;

  let proof: { ok: boolean; steps: number } | null = null;
  if (entry) {
    const ids = entry.block.transactions.map((t) => t.id);
    const p = merkleProof(ids, ids.indexOf(tx.id));
    proof = { ok: verifyMerkleProof(tx.id, p, entry.block.header.merkleRoot), steps: p.length };
  }

  return (
    <Modal title={cb ? 'Coinbase transaction' : 'Transaction'} onClose={() => openTx(null)}>
      <div className="kv">
        <span>txid</span>
        <span className="mono small">{tx.id}</span>
      </div>
      <div className="kv">
        <span>Status</span>
        <span>
          {mempool && <span className="tag warn">unconfirmed · in mempool</span>}
          {entry && (
            <>
              <span className={`tag ${conf ? 'ok' : 'warn'}`}>{conf ? `${conf} confirmations` : 'in a stale block'}</span> in{' '}
              <a onClick={() => { openTx(null); openBlock(entry.hash); }}>block #{entry.height}</a>
            </>
          )}
        </span>
      </div>
      {!cb && (
        <div className="kv">
          <span>Fee</span>
          <span>
            {fee.toLocaleString()} sats · {vsize} vB · <b>{(fee / vsize).toFixed(1)} sat/vB</b>
          </span>
        </div>
      )}
      {proof && (
        <div className="kv">
          <span>Merkle proof</span>
          <span className={proof.ok ? 'pos' : 'neg'}>
            {proof.ok ? '✔' : '✖'} {proof.steps} sibling hashes link this tx to the block's merkle root
          </span>
        </div>
      )}
      {cb && tx.coinbase?.message && (
        <div className="kv">
          <span>Coinbase text</span>
          <span className="mono">{tx.coinbase.message}</span>
        </div>
      )}

      <div className="io">
        <div>
          <h3>Inputs</h3>
          {cb && <div className="io-row muted">New coins: block subsidy + fees</div>}
          {tx.inputs.map((i) => {
            const po = prevOut(i.txid, i.vout);
            const sigOk = verifyHash(i.signature, tx.id, i.pubKey);
            return (
              <div className="io-row" key={`${i.txid}:${i.vout}`}>
                <div>
                  <b>{po ? sim.nameOf(po.address) : '?'}</b> <span className="mono right">{po ? btc(po.value) : '?'} BTC</span>
                </div>
                <div className="mono small muted">
                  spends <a onClick={() => openTx(i.txid)}>{short(i.txid, 10)}</a>:{i.vout}
                </div>
                <div className="mono small muted" title={i.signature}>
                  sig {short(i.signature, 16)} <span className={sigOk ? 'pos' : 'neg'}>{sigOk ? '✔ valid' : '✖ invalid'}</span>
                </div>
              </div>
            );
          })}
        </div>
        <div className="io-arrow">→</div>
        <div>
          <h3>Outputs</h3>
          {tx.outputs.map((o, v) => {
            const spent = sim.chain.outpointSpent(tx.id, v);
            return (
              <div className="io-row" key={v}>
                <div>
                  <b>{sim.nameOf(o.address)}</b> <span className="mono right">{btc(o.value)} BTC</span>
                </div>
                <div className="mono small muted">
                  {short(o.address, 14)} · {mempool ? 'pending' : spent ? 'spent' : 'unspent (UTXO)'}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

/** Look in every known block (including stale ones). */
function findAnywhere(sim: ReturnType<typeof useSim>, id: string) {
  for (const e of sim.chain.blocks.values()) {
    const tx = e.block.transactions.find((t) => t.id === id);
    if (tx) return { tx, entry: e, mempool: undefined };
  }
  return undefined;
}
