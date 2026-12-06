import { useSelection, useSim } from '../context';
import { feeColor, fmtNum } from '../util';

export function MempoolView() {
  const sim = useSim();
  const { openTx } = useSelection();
  const max = sim.params.maxBlockVsize;
  const projected = sim.chain.mempool.projectedBlocks(max, 4);
  const yours = new Set(sim.yourTxs);
  const total = sim.chain.mempool.size;
  const shown = projected.reduce((s, b) => s + b.length, 0);

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Mempool</h2>
        <span className="muted">
          Unconfirmed transactions, grouped into the blocks miners would build next (highest fee rate first)
        </span>
        <span className="spacer" />
        <FeeLegend />
      </div>
      {projected.length === 0 && <div className="empty">Mempool is empty – every transaction is confirmed.</div>}
      <div className="mempool">
        {projected.map((txs, i) => {
          const used = txs.reduce((s, e) => s + e.vsize, 0);
          const rates = txs.map((e) => e.feeRate).sort((a, b) => a - b);
          const median = rates[Math.floor(rates.length / 2)] ?? 0;
          const fees = txs.reduce((s, e) => s + e.fee, 0);
          return (
            <div className="proj-block" key={i}>
              <div className="proj-head">
                <b>{i === 0 ? 'Next block' : `+${i + 1} blocks`}</b>
                <span className="muted">
                  ~{median.toFixed(1)} sat/vB · {txs.length} tx
                </span>
              </div>
              <div className="proj-range muted">
                {rates[0]?.toFixed(1)} – {rates[rates.length - 1]?.toFixed(1)} sat/vB · {fmtNum(fees)} sats fees
              </div>
              <div className="tiles">
                {txs.map((e) => (
                  <button
                    key={e.tx.id}
                    className={`tile ${yours.has(e.tx.id) ? 'yours' : ''}`}
                    style={{
                      background: feeColor(e.feeRate),
                      width: Math.round(8 + Math.sqrt(e.vsize) * 0.9),
                      height: Math.round(8 + Math.sqrt(e.vsize) * 0.9),
                    }}
                    onClick={() => openTx(e.tx.id)}
                    title={`${e.tx.id.slice(0, 16)}…\n${e.feeRate.toFixed(1)} sat/vB · ${e.vsize} vB · fee ${e.fee} sats`}
                  />
                ))}
              </div>
              <div className="fill">
                <div style={{ width: `${(used / max) * 100}%` }} />
              </div>
              <div className="muted small">
                {fmtNum(used)} / {fmtNum(max)} vB
              </div>
            </div>
          );
        })}
      </div>
      {total > shown && <div className="muted small">…and {total - shown} more waiting further back</div>}
    </div>
  );
}

function FeeLegend() {
  const stops = [1, 3, 8, 20, 50, 80];
  return (
    <div className="fee-legend" aria-label="Fee rate color scale">
      <span className="muted small">sat/vB</span>
      {stops.map((s) => (
        <span key={s} className="fee-stop">
          <i style={{ background: feeColor(s) }} />
          {s}
        </span>
      ))}
      <span className="fee-stop">
        <i className="yours-swatch" /> yours
      </span>
    </div>
  );
}
