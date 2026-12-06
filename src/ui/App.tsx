import { useEffect, useState } from 'react';
import { SelectionContext, SimContext, sim } from './context';
import { TopBar } from './components/TopBar';
import { MinersPanel } from './components/MinersPanel';
import { ChainView } from './components/ChainView';
import { MempoolView } from './components/MempoolView';
import { WalletPanel } from './components/WalletPanel';
import { EventLog } from './components/EventLog';
import { Charts } from './components/Charts';
import { BlockDetail } from './components/BlockDetail';
import { TxDetail } from './components/TxDetail';
import { NetworkControls } from './components/NetworkControls';

const RENDER_EVERY_MS = 125;

export function App() {
  const [, setFrame] = useState(0);
  const [block, openBlock] = useState<string | null>(null);
  const [tx, openTx] = useState<string | null>(null);

  useEffect(() => {
    let last = performance.now();
    let lastRender = 0;
    let raf = 0;
    const loop = (t: number) => {
      sim.tick(t - last);
      last = t;
      if (t - lastRender > RENDER_EVERY_MS) {
        lastRender = t;
        setFrame((f) => f + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        openTx(null);
        openBlock(null);
      }
      if (e.key === ' ' && (e.target as HTMLElement).tagName !== 'INPUT' && (e.target as HTMLElement).tagName !== 'BUTTON') {
        e.preventDefault();
        sim.running = !sim.running;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <SimContext.Provider value={sim}>
      <SelectionContext.Provider value={{ block, tx, openBlock, openTx, refresh: () => setFrame((f) => f + 1) }}>
        <div className="app">
          <TopBar />
          <main className="layout">
            <aside className="col col-left">
              <NetworkControls />
              <MinersPanel />
            </aside>
            <section className="col col-center">
              <ChainView />
              <Charts />
              <MempoolView />
            </section>
            <aside className="col col-right">
              <WalletPanel />
              <EventLog />
            </aside>
          </main>
          {block && <BlockDetail hash={block} />}
          {tx && <TxDetail id={tx} />}
        </div>
      </SelectionContext.Provider>
    </SimContext.Provider>
  );
}
