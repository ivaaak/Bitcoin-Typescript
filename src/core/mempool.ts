import { ChainParams } from './params';
import { Outpoint, Transaction, outpointKey, txVsize } from './transaction';
import { UtxoSet } from './utxo';
import { ValidationError, validateTransaction } from './validation';

export interface MempoolEntry {
  tx: Transaction;
  fee: number;
  vsize: number;
  /** sat/vB */
  feeRate: number;
  addedAt: number;
}

export interface AcceptResult {
  entry: MempoolEntry;
  replaced: MempoolEntry[];
}

/**
 * Unconfirmed transactions waiting to be mined. Supports full replace-by-fee.
 * Simplification: transactions may only spend *confirmed* outputs.
 */
export class Mempool {
  private entries = new Map<string, MempoolEntry>();
  private spends = new Map<Outpoint, string>();

  get size(): number {
    return this.entries.size;
  }

  get vsize(): number {
    let s = 0;
    for (const e of this.entries.values()) s += e.vsize;
    return s;
  }

  has(txid: string): boolean {
    return this.entries.has(txid);
  }

  get(txid: string): MempoolEntry | undefined {
    return this.entries.get(txid);
  }

  all(): MempoolEntry[] {
    return [...this.entries.values()];
  }

  isSpent(txid: string, vout: number): string | undefined {
    return this.spends.get(outpointKey(txid, vout));
  }

  accept(tx: Transaction, utxos: UtxoSet, nextHeight: number, params: ChainParams, now: number): AcceptResult {
    if (this.entries.has(tx.id)) throw new ValidationError('duplicate', 'transaction already in mempool');

    const lookup = (txid: string, vout: number) => {
      const u = utxos.get(txid, vout);
      if (!u && this.entries.has(txid)) {
        throw new ValidationError('unconfirmed-parent', 'spending unconfirmed outputs is not supported in this sim');
      }
      return u;
    };
    const { fee } = validateTransaction(tx, lookup, nextHeight, params);
    const vsize = txVsize(tx);
    const feeRate = fee / vsize;
    if (feeRate < params.minRelayFeeRate) {
      throw new ValidationError('low-fee', `fee rate ${feeRate.toFixed(2)} sat/vB below minimum ${params.minRelayFeeRate}`);
    }

    // Replace-by-fee: conflicting txs may be evicted if the new one pays more.
    const conflicts = new Set<string>();
    for (const i of tx.inputs) {
      const c = this.spends.get(outpointKey(i.txid, i.vout));
      if (c) conflicts.add(c);
    }
    const replaced: MempoolEntry[] = [];
    if (conflicts.size > 0) {
      const old = [...conflicts].map((id) => this.entries.get(id)!);
      const oldFee = old.reduce((s, e) => s + e.fee, 0);
      const maxRate = Math.max(...old.map((e) => e.feeRate));
      const minBump = params.minRelayFeeRate * vsize;
      if (fee < oldFee + minBump || feeRate <= maxRate) {
        throw new ValidationError(
          'double-spend',
          `double spend of an output already spent by ${old[0].tx.id.slice(0, 10)}… (RBF needs fee ≥ ${oldFee + minBump} sats and rate > ${maxRate.toFixed(1)} sat/vB)`,
        );
      }
      for (const e of old) {
        this.remove(e.tx.id);
        replaced.push(e);
      }
    }

    const entry: MempoolEntry = { tx, fee, vsize, feeRate, addedAt: now };
    this.entries.set(tx.id, entry);
    for (const i of tx.inputs) this.spends.set(outpointKey(i.txid, i.vout), tx.id);
    return { entry, replaced };
  }

  remove(txid: string): MempoolEntry | undefined {
    const e = this.entries.get(txid);
    if (!e) return undefined;
    this.entries.delete(txid);
    for (const i of e.tx.inputs) this.spends.delete(outpointKey(i.txid, i.vout));
    return e;
  }

  /** Remove txs confirmed by a block, plus any that now conflict with it. */
  removeForBlock(txs: Transaction[]): { confirmed: number; conflicted: MempoolEntry[] } {
    let confirmed = 0;
    const conflicted: MempoolEntry[] = [];
    for (const tx of txs) {
      if (this.remove(tx.id)) {
        confirmed++;
        continue;
      }
      for (const i of tx.inputs) {
        const c = this.spends.get(outpointKey(i.txid, i.vout));
        if (c) conflicted.push(this.remove(c)!);
      }
    }
    return { confirmed, conflicted };
  }

  /** Greedy highest-fee-rate-first selection, the classic block template. */
  selectForBlock(maxVsize: number): MempoolEntry[] {
    const sorted = this.all().sort((a, b) => b.feeRate - a.feeRate || a.addedAt - b.addedAt);
    const picked: MempoolEntry[] = [];
    let used = 0;
    for (const e of sorted) {
      if (used + e.vsize > maxVsize) continue;
      picked.push(e);
      used += e.vsize;
    }
    return picked;
  }

  /** Split the mempool into the blocks it would likely fill, for visualisation. */
  projectedBlocks(maxVsize: number, count: number): MempoolEntry[][] {
    const sorted = this.all().sort((a, b) => b.feeRate - a.feeRate || a.addedAt - b.addedAt);
    const blocks: MempoolEntry[][] = [];
    let cur: MempoolEntry[] = [];
    let used = 0;
    for (const e of sorted) {
      if (used + e.vsize > maxVsize) {
        blocks.push(cur);
        if (blocks.length === count) return blocks;
        cur = [];
        used = 0;
      }
      cur.push(e);
      used += e.vsize;
    }
    if (cur.length) blocks.push(cur);
    return blocks;
  }

  clear(): MempoolEntry[] {
    const all = this.all();
    this.entries.clear();
    this.spends.clear();
    return all;
  }
}
