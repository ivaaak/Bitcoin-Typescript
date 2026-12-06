import type { CSSProperties } from 'react';
import { useState } from 'react';
import { SimEventType } from '../../sim/simulation';
import { useSelection, useSim } from '../context';

const FILTERS: { key: string; label: string; types: SimEventType[] | null }[] = [
  { key: 'all', label: 'All', types: null },
  { key: 'chain', label: 'Blocks', types: ['block', 'retarget', 'halving'] },
  { key: 'forks', label: 'Forks', types: ['stale', 'reorg', 'network'] },
  { key: 'tx', label: 'Txs', types: ['tx', 'rbf', 'evict'] },
  { key: 'reject', label: 'Rejected', types: ['reject'] },
];

export function EventLog() {
  const sim = useSim();
  const { openBlock, openTx } = useSelection();
  const [filter, setFilter] = useState('all');
  const types = FILTERS.find((f) => f.key === filter)!.types;
  const events = sim.events.filter((e) => !types || types.includes(e.type)).slice(0, 120);
  const t0 = sim.chain.genesis.block.header.timestamp;

  return (
    <div className="panel grow log-panel">
      <div className="panel-head">
        <h2>Event log</h2>
        <div className="chips">
          {FILTERS.map((f) => (
            <button key={f.key} className={`chip ${filter === f.key ? 'on' : ''}`} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      </div>
      <div className="log">
        {events.map((e) => (
          <div
            key={e.id}
            className={`ev ev-${e.type} ${e.block || e.tx ? 'clickable' : ''}`}
            style={e.color ? ({ '--c': e.color } as CSSProperties) : undefined}
            onClick={() => (e.block ? openBlock(e.block) : e.tx ? openTx(e.tx) : undefined)}
          >
            <span className="ev-time mono">{((e.time - t0) / 1000).toFixed(1)}s</span>
            <span className="ev-msg">{e.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
