import { useState } from 'react';
import { useSelection, useSim } from '../context';
import { fmtDuration } from '../util';

const W = 420;
const H = 120;
const PAD = { l: 36, r: 8, t: 10, b: 18 };

/** Block intervals (bars) vs the target, and difficulty over height (line). */
export function Charts() {
  const sim = useSim();
  const { openBlock } = useSelection();
  const [hover, setHover] = useState<number | null>(null);
  const [hoverD, setHoverD] = useState<number | null>(null);
  const data = sim.recentBlockIntervals(40);
  const target = sim.params.targetBlockTimeMs;
  const maxY = Math.max(target * 2, ...data.map((d) => d.interval));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const bw = data.length ? iw / Math.max(data.length, 20) : 0;
  const y = (v: number) => PAD.t + ih - (v / maxY) * ih;

  const active = sim.chain.activeChain();
  const diff = active.slice(-80).map((e) => ({ h: e.height, d: sim.chain.difficulty(e) }));
  const maxD = Math.max(...diff.map((d) => d.d)) * 1.15;
  const minD = Math.min(...diff.map((d) => d.d)) * 0.85;
  const dx = (i: number) => PAD.l + (diff.length > 1 ? (i / (diff.length - 1)) * iw : iw / 2);
  const dy = (v: number) => PAD.t + ih - ((v - minD) / (maxD - minD || 1)) * ih;
  const hd = hover !== null ? data[hover] : null;
  const hdd = hoverD !== null ? diff[hoverD] : null;

  return (
    <div className="charts">
      <div className="panel chart">
        <div className="panel-head">
          <h2>Block intervals</h2>
          <span className="muted small">dashed = {fmtDuration(target)} target</span>
          <span className="spacer" />
          {hd && (
            <span className="small">
              #{hd.height} · {fmtDuration(hd.interval)} · {hd.miner}
            </span>
          )}
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="chart-svg" onMouseLeave={() => setHover(null)}>
          {[0, target, target * 2].map((v) => (
            <g key={v}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className={v === target ? 'target-line' : 'grid'} />
              <text x={PAD.l - 4} y={y(v) + 3} className="axis" textAnchor="end">
                {fmtDuration(v)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = PAD.l + i * bw;
            const h = Math.max(1, PAD.t + ih - y(Math.min(d.interval, maxY)));
            return (
              <g key={d.height} onMouseEnter={() => setHover(i)} onClick={() => { const e = sim.chain.atHeight(d.height); if (e) openBlock(e.hash); }} style={{ cursor: 'pointer' }}>
                <rect x={x} y={PAD.t} width={bw} height={ih} fill="transparent" />
                <path d={roundTop(x + 1, PAD.t + ih - h, Math.max(1, bw - 2), h, Math.min(3, bw / 3))} className={`bar ${hover === i ? 'on' : ''}`} />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="panel chart">
        <div className="panel-head">
          <h2>Difficulty</h2>
          <span className="muted small">× genesis, retargets every {sim.params.retargetInterval} blocks</span>
          <span className="spacer" />
          {hdd && (
            <span className="small">
              #{hdd.h} · {hdd.d.toFixed(3)}×
            </span>
          )}
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="chart-svg"
          onMouseLeave={() => setHoverD(null)}
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = ((e.clientX - r.left) / r.width) * W;
            const i = Math.round(((px - PAD.l) / iw) * (diff.length - 1));
            setHoverD(Math.max(0, Math.min(diff.length - 1, i)));
          }}
        >
          {[minD, (minD + maxD) / 2, maxD].map((v, i) => (
            <g key={i}>
              <line x1={PAD.l} x2={W - PAD.r} y1={dy(v)} y2={dy(v)} className="grid" />
              <text x={PAD.l - 4} y={dy(v) + 3} className="axis" textAnchor="end">
                {v.toFixed(2)}
              </text>
            </g>
          ))}
          <path d={diff.map((d, i) => `${i ? 'L' : 'M'}${dx(i)},${dy(d.d)}`).join(' ')} className="line" />
          {hoverD !== null && hdd && (
            <>
              <line x1={dx(hoverD)} x2={dx(hoverD)} y1={PAD.t} y2={PAD.t + ih} className="crosshair" />
              <circle cx={dx(hoverD)} cy={dy(hdd.d)} r={4} className="dot-mark" />
            </>
          )}
        </svg>
      </div>
    </div>
  );
}

function roundTop(x: number, y: number, w: number, h: number, r: number): string {
  r = Math.min(r, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}
