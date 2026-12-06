import { useEffect, useRef } from 'react';
import { BlockEntry } from '../../core';
import { useSelection, useSim } from '../context';
import { fmtDuration, short } from '../util';

const COL_W = 128;
const ROW_H = 92;
const BOX_W = 104;
const BOX_H = 72;
const WINDOW = 18;

interface Placed {
  e: BlockEntry;
  x: number;
  y: number;
  lane: number;
}

/**
 * The block tree: the active chain runs along lane 0; forks and withheld
 * (private) branches get their own lanes below it.
 */
export function ChainView() {
  const sim = useSim();
  const { openBlock, block: selected } = useSelection();
  const scroller = useRef<HTMLDivElement>(null);
  const chain = sim.chain;
  const tip = chain.tip;
  const minH = Math.max(0, tip.height - WINDOW);

  // Gather visible entries; hidden (private) branches can be ahead of the tip.
  const visible = [...chain.blocks.values()].filter((e) => e.height >= minH).sort((a, b) => a.seq - b.seq);
  const maxH = Math.max(tip.height, ...visible.map((e) => e.height));

  const lanes = new Map<string, number>();
  // laneEnd[l] = highest block height already drawn in lane l (lanes are reused once free).
  const laneEnd: number[] = [Infinity];
  for (const e of visible) {
    if (chain.isActive(e)) lanes.set(e.hash, 0);
  }
  for (const e of visible) {
    if (lanes.has(e.hash)) continue;
    const parentLane = e.parent ? lanes.get(e.parent.hash) : undefined;
    // Continue the parent's lane if we're its first non-active child.
    const firstSideChild = e.parent?.children.find((c) => !chain.isActive(c));
    let lane: number;
    if (parentLane !== undefined && parentLane > 0 && firstSideChild === e) lane = parentLane;
    else {
      lane = laneEnd.findIndex((end, l) => l > 0 && end < e.height - 1);
      if (lane === -1) lane = laneEnd.length;
    }
    laneEnd[lane] = Math.max(laneEnd[lane] ?? -1, e.height);
    lanes.set(e.hash, lane);
  }
  const laneCount = Math.max(1, laneEnd.length);

  const xFor = (h: number) => 16 + (h - minH) * COL_W;
  const yFor = (lane: number) => 16 + lane * ROW_H;
  const placed: Placed[] = visible.map((e) => ({ e, lane: lanes.get(e.hash)!, x: xFor(e.height), y: yFor(lanes.get(e.hash)!) }));
  const byHash = new Map(placed.map((p) => [p.e.hash, p]));

  const width = xFor(maxH + 1) + BOX_W + 16;
  const height = yFor(laneCount - 1) + BOX_H + 16;

  // Candidate block being mined on the tip.
  const minersOnTip = sim.miners.filter((m) => m.tip === tip && !m.isolated);
  const elapsed = sim.time - tip.block.header.timestamp;

  const lastTip = useRef('');
  useEffect(() => {
    const el = scroller.current;
    if (el && lastTip.current !== tip.hash) {
      lastTip.current = tip.hash;
      el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
    }
  });

  const minerColor = (e: BlockEntry) => sim.miners.find((m) => m.name === e.block.meta?.miner)?.color ?? '#8a8a86';

  return (
    <div className="panel">
      <div className="panel-head">
        <h2>Blockchain</h2>
        <span className="muted">
          Most-work valid chain on top · stale forks and private branches below · click a block to inspect it
        </span>
      </div>
      <div className="chain-scroll" ref={scroller}>
        <svg width={width + COL_W} height={height} className="chain-svg">
          {placed.map((p) => {
            const parent = p.e.parent && byHash.get(p.e.parent.hash);
            if (!parent) return null;
            const x1 = parent.x + BOX_W;
            const y1 = parent.y + BOX_H / 2;
            const x2 = p.x;
            const y2 = p.y + BOX_H / 2;
            const mx = (x1 + x2) / 2;
            return (
              <path
                key={'l' + p.e.hash}
                d={`M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`}
                className={`link ${p.lane === 0 ? 'main' : ''}`}
              />
            );
          })}
          {/* Block being mined */}
          <g transform={`translate(${xFor(tip.height + 1)},${yFor(0)})`} className="candidate">
            <rect width={BOX_W} height={BOX_H} rx={8} />
            <text x={10} y={20} className="b-h">
              #{tip.height + 1}
            </text>
            <text x={10} y={38} className="b-sub">
              mining… {fmtDuration(elapsed)}
            </text>
            {minersOnTip.slice(0, 6).map((m, i) => (
              <circle key={m.id} cx={14 + i * 14} cy={56} r={5} fill={m.color}>
                <title>{m.name}</title>
              </circle>
            ))}
          </g>
          <path
            d={`M${xFor(tip.height) + BOX_W},${yFor(0) + BOX_H / 2} L${xFor(tip.height + 1)},${yFor(0) + BOX_H / 2}`}
            className="link candidate-link"
          />
          {placed.map(({ e, x, y, lane }) => {
            const status = e.hidden ? 'private' : chain.isActive(e) ? 'active' : e.status === 'invalid' ? 'invalid' : 'stale';
            const color = e.height === 0 ? '#f7931a' : minerColor(e);
            const conf = chain.isActive(e) ? tip.height - e.height + 1 : 0;
            return (
              <g
                key={e.hash}
                transform={`translate(${x},${y})`}
                className={`blk ${status} ${selected === e.hash ? 'selected' : ''} ${e === tip ? 'tip' : ''}`}
                onClick={() => openBlock(e.hash)}
              >
                <title>
                  {`Block #${e.height}\n${e.hash}\nby ${e.block.meta?.miner ?? '?'} · ${status}${conf ? ` · ${conf} confirmations` : ''}`}
                </title>
                <rect width={BOX_W} height={BOX_H} rx={8} className="b-bg" />
                <rect width={5} height={BOX_H - 16} x={0} y={8} rx={2} fill={color} />
                <text x={12} y={20} className="b-h">
                  #{e.height}
                </text>
                <text x={BOX_W - 8} y={20} className="b-tag" textAnchor="end">
                  {status === 'active' ? (e.height === 0 ? 'genesis' : `${conf} conf`) : status}
                </text>
                <text x={12} y={38} className="b-sub">
                  {e.height === 0 ? 'hard-coded' : e.block.meta?.miner}
                </text>
                <text x={12} y={54} className="b-sub">
                  {e.block.transactions.length - 1} tx
                </text>
                <text x={12} y={66} className="b-hash">
                  {short(e.hash, 14)}
                </text>
                {lane > 0 && status === 'stale' && <line x1={6} y1={BOX_H - 4} x2={BOX_W - 6} y2={BOX_H - 4} className="stale-line" />}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
