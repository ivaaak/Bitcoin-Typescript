import { Outpoint, outpointKey } from './transaction';

export interface Utxo {
  txid: string;
  vout: number;
  address: string;
  value: number;
  /** Height of the block that created it. */
  height: number;
  coinbase: boolean;
}

/** The set of unspent transaction outputs, indexed by outpoint and by address. */
export class UtxoSet {
  private byOutpoint = new Map<Outpoint, Utxo>();
  private byAddress = new Map<string, Set<Outpoint>>();
  totalValue = 0;

  get size(): number {
    return this.byOutpoint.size;
  }

  get(txid: string, vout: number): Utxo | undefined {
    return this.byOutpoint.get(outpointKey(txid, vout));
  }

  has(key: Outpoint): boolean {
    return this.byOutpoint.has(key);
  }

  add(u: Utxo): void {
    const key = outpointKey(u.txid, u.vout);
    if (this.byOutpoint.has(key)) throw new Error(`duplicate utxo ${key}`);
    this.byOutpoint.set(key, u);
    let set = this.byAddress.get(u.address);
    if (!set) this.byAddress.set(u.address, (set = new Set()));
    set.add(key);
    this.totalValue += u.value;
  }

  remove(txid: string, vout: number): Utxo {
    const key = outpointKey(txid, vout);
    const u = this.byOutpoint.get(key);
    if (!u) throw new Error(`missing utxo ${key}`);
    this.byOutpoint.delete(key);
    const set = this.byAddress.get(u.address)!;
    set.delete(key);
    if (set.size === 0) this.byAddress.delete(u.address);
    this.totalValue -= u.value;
    return u;
  }

  forAddress(address: string): Utxo[] {
    const set = this.byAddress.get(address);
    if (!set) return [];
    return [...set].map((k) => this.byOutpoint.get(k)!);
  }

  balance(address: string): number {
    return this.forAddress(address).reduce((s, u) => s + u.value, 0);
  }

  values(): IterableIterator<Utxo> {
    return this.byOutpoint.values();
  }
}
