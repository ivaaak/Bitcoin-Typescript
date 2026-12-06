import { useSelection, useSim } from '../context';
import { fmtNum } from '../util';

/** Log-scale slider helper. */
const toLog = (v: number, min: number, max: number) => (Math.log(v) - Math.log(min)) / (Math.log(max) - Math.log(min));
const fromLog = (t: number, min: number, max: number) => Math.exp(Math.log(min) + t * (Math.log(max) - Math.log(min)));

export function NetworkControls() {
  const sim = useSim();
  const { refresh } = useSelection();
  const cfg = sim.config;
  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Network</h2>
      </div>
      <label className="slider">
        <span>
          Total hash power <b>{fmtNum(cfg.hashRate)} H/s</b>
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={toLog(cfg.hashRate, 1000, 400_000)}
          onChange={(e) => {
            cfg.hashRate = Math.round(fromLog(Number(e.target.value), 1000, 400_000));
            refresh();
          }}
        />
        <small>Raise it and blocks come faster – until the next retarget raises difficulty. Capped by your CPU.</small>
      </label>
      <label className="slider">
        <span>
          Propagation latency <b>{cfg.latencyMs} ms</b>
        </span>
        <input type="range" min={0} max={6000} step={50} value={cfg.latencyMs} onChange={(e) => {
            cfg.latencyMs = Number(e.target.value);
            refresh();
          }} />
        <small>Higher latency → miners work on stale tips longer → more forks and stale blocks.</small>
      </label>
      <label className="slider">
        <span>
          User activity <b>{cfg.txPerSecond.toFixed(1)} tx/s</b>
        </span>
        <input type="range" min={0} max={8} step={0.1} value={cfg.txPerSecond} onChange={(e) => {
            cfg.txPerSecond = Number(e.target.value);
            refresh();
          }} />
        <small>Blocks hold ~{Math.floor(sim.params.maxBlockVsize / 226)} payments. Push it up to create a fee market.</small>
      </label>
      <label className="check">
        <input type="checkbox" checked={sim.autoTx} onChange={(e) => {
            sim.autoTx = e.target.checked;
            refresh();
          }} /> Simulated users send payments
      </label>
    </div>
  );
}
