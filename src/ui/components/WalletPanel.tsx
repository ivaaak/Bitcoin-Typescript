import { useState } from 'react';
import { SendResult } from '../../sim/simulation';
import { useSelection, useSim } from '../context';
import { btcFixed, short } from '../util';

export function WalletPanel() {
  const sim = useSim();
  const { openTx, refresh } = useSelection();
  const you = sim.you;
  const others = sim.allWallets().filter((w) => w !== you);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('0.5');
  const [fee, setFee] = useState(5);
  const [result, setResult] = useState<SendResult | null>(null);

  const recipient = to || others[0]?.address;
  const confirmed = sim.chain.utxos.balance(you.address);
  const spendable = sim.chain.spendable(you.address).reduce((s, u) => s + u.value, 0);
  const pending = sim.pendingFor(you.address);

  const act = (r: SendResult) => {
    setResult(r);
    refresh();
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Your wallet</h2>
        <span className="muted mono" title={`${you.address}\npubkey ${you.publicKeyHex}`}>
          {short(you.address, 14)}
        </span>
      </div>
      <div className="balance">
        <div>
          <div className="stat-label">Confirmed</div>
          <div className="big">{btcFixed(confirmed)} BTC</div>
        </div>
        <div>
          <div className="stat-label">Spendable now</div>
          <div>{btcFixed(spendable)}</div>
        </div>
        <div>
          <div className="stat-label">Pending</div>
          <div>
            {pending.outgoing ? <span className="neg">−{btcFixed(pending.outgoing)}</span> : null}{' '}
            {pending.incoming ? <span className="pos">+{btcFixed(pending.incoming)}</span> : null}
            {!pending.outgoing && !pending.incoming && '—'}
          </div>
        </div>
      </div>

      <form
        className="send"
        onSubmit={(e) => {
          e.preventDefault();
          act(sim.sendFromYou(recipient, Number(amount), fee));
        }}
      >
        <label>
          To
          <select value={recipient} onChange={(e) => setTo(e.target.value)}>
            {others.map((w) => (
              <option key={w.address} value={w.address}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          BTC
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label className="fee">
          Fee <b>{fee} sat/vB</b>
          <input type="range" min={1} max={100} value={fee} onChange={(e) => setFee(Number(e.target.value))} />
        </label>
        <button className="btn primary" type="submit">
          Sign &amp; broadcast
        </button>
      </form>

      <details className="attacks">
        <summary>Try to cheat (the network should refuse)</summary>
        <div className="attack-btns">
          <button className="btn small" onClick={() => act(sim.forgeTheft(sim.users[0]))} title="Sign a spend of Alice's coin with your key">
            Steal Alice's coin
          </button>
          <button className="btn small" onClick={() => act(sim.forgeInflation())} title="Outputs worth 10× the input">
            Print money
          </button>
        </div>
        <p className="muted small">Double-spend or bump a fee from your transactions below.</p>
      </details>

      {result && (
        <div className={`result ${result.ok ? 'ok' : 'err'}`}>
          {result.ok ? '✔ ' : '✖ '}
          {result.message}
          {result.tx && (
            <>
              {' '}
              <a onClick={() => openTx(result.tx!.id)}>view</a>
            </>
          )}
        </div>
      )}

      {sim.yourTxs.length > 0 && (
        <div className="your-txs">
          {sim.yourTxs.slice(0, 6).map((id) => {
            const st = sim.txStatus(id);
            return (
              <div className="your-tx" key={id}>
                <a className="mono" onClick={() => openTx(id)}>
                  {short(id, 10)}
                </a>
                {st.state === 'mempool' && <span className="tag warn">pending · {st.entry!.feeRate.toFixed(1)} sat/vB</span>}
                {st.state === 'confirmed' && <span className="tag ok">{st.confirmations} conf</span>}
                {st.state === 'dropped' && <span className="tag bad">replaced / dropped</span>}
                <span className="spacer" />
                {st.state === 'mempool' && (
                  <>
                    <button className="btn tiny" onClick={() => act(sim.bumpFee(id, Math.ceil(st.entry!.feeRate * 2 + 1)))} title="Replace-by-fee with double the fee rate">
                      Bump fee
                    </button>
                    <button className="btn tiny" onClick={() => act(sim.doubleSpend(id, sim.users[1].address, 1))} title="Same coins to Bob at 1 sat/vB">
                      Double-spend (low fee)
                    </button>
                  </>
                )}
                {st.state === 'confirmed' && (
                  <button className="btn tiny" onClick={() => act(sim.doubleSpend(id, sim.users[1].address, 50))} title="Try to re-spend already-confirmed coins">
                    Double-spend
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="wallets">
        {others.map((w) => {
          const bal = sim.chain.utxos.balance(w.address);
          const p = sim.pendingFor(w.address);
          return (
            <div className="wallet-row" key={w.address}>
              <span>{w.name}</span>
              <span className="muted mono small">{short(w.address, 9)}</span>
              <span className="spacer" />
              {p.incoming - p.outgoing !== 0 && (
                <span className={`small ${p.incoming > p.outgoing ? 'pos' : 'neg'}`}>
                  {p.incoming > p.outgoing ? '+' : '−'}
                  {btcFixed(Math.abs(p.incoming - p.outgoing), 2)}
                </span>
              )}
              <b className="mono">{btcFixed(bal, 3)}</b>
            </div>
          );
        })}
      </div>
    </div>
  );
}
