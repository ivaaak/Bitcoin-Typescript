import { createContext, useContext } from 'react';
import { Simulation } from '../sim/simulation';

/** The single simulation instance. Lives in its own module so UI hot-reloads keep the running chain. */
export const sim = new Simulation();
// Handy for poking at the simulation from the devtools console.
(globalThis as unknown as { sim: Simulation }).sim = sim;

export interface Selection {
  block: string | null;
  tx: string | null;
  openBlock: (hash: string | null) => void;
  openTx: (id: string | null) => void;
  /** Force an immediate re-render after mutating the simulation from a control. */
  refresh: () => void;
}

export const SimContext = createContext<Simulation>(sim);
export const SelectionContext = createContext<Selection>({
  block: null,
  tx: null,
  openBlock: () => {},
  openTx: () => {},
  refresh: () => {},
});
export const useSim = () => useContext(SimContext);
export const useSelection = () => useContext(SelectionContext);
