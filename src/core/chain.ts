import { Block, BlockHeader, computeMerkleRoot, hashHeader } from './block';
import { bigintToHex32, hexToBigint, workForTarget } from './crypto';
import { Mempool, MempoolEntry } from './mempool';
import { ChainParams, blockSubsidy } from './params';
import { Transaction, TxOutput, computeTxId, createCoinbase, isCoinbase, outpointKey, sumOutputs, txVsize } from './transaction';
import { Utxo, UtxoSet } from './utxo';
import { ValidationError, validateTransaction } from './validation';

export type BlockStatus = 'active' | 'valid-fork' | 'unvalidated' | 'invalid';

export interface BlockEntry {
  block: Block;
  hash: string;
  height: number;
  parent: BlockEntry | null;
  children: BlockEntry[];
  /** Cumulative expected work from genesis to this block. */
  chainWork: bigint;
  status: BlockStatus;
  /** Spent outputs, recorded when the block is connected so it can be undone. */
  undo?: Utxo[];
  fees?: number;
  /** Order in which this node first saw the block (first-seen tie-break). */
  seq: number;
  invalidReason?: string;
  /** Withheld by a partitioned/private miner: stored but not yet known to this node. */
  hidden?: boolean;
}

export type AddBlockResult =
  | { kind: 'extended'; entry: BlockEntry }
  | { kind: 'side'; entry: BlockEntry }
  | { kind: 'reorg'; entry: BlockEntry; disconnected: BlockEntry[]; connected: BlockEntry[] }
  | { kind: 'duplicate'; entry: BlockEntry }
  | { kind: 'invalid'; reason: string; code: string };

export interface ChainListener {
  onConnect?(entry: BlockEntry): void;
  onDisconnect?(entry: BlockEntry): void;
  onMempoolEvicted?(entries: MempoolEntry[], reason: string): void;
}

/**
 * A full node's view of the block tree. Every block is kept (forks included);
 * the active chain is the valid branch with the most cumulative work, and the
 * UTXO set always reflects the active tip.
 */
export class Chain {
  readonly blocks = new Map<string, BlockEntry>();
  readonly utxos = new UtxoSet();
  readonly mempool = new Mempool();
  readonly genesis: BlockEntry;
  tip: BlockEntry;
  /** Active chain indexed by height. */
  private active: BlockEntry[] = [];
  private seq = 0;
  listener: ChainListener = {};

  constructor(
    readonly params: ChainParams,
    genesisAllocations: TxOutput[],
    genesisTime: number,
  ) {
    const cb = createCoinbase(0, genesisAllocations, genesisTime, 'Genesis – simulated chain');
    const header: BlockHeader = {
      version: 1,
      prevHash: '0'.repeat(64),
      merkleRoot: computeMerkleRoot([cb]),
      timestamp: genesisTime,
      target: bigintToHex32(params.initialTarget),
      nonce: 0,
    };
    // Genesis is hard-coded and not mined, like Bitcoin's.
    const block: Block = { header, hash: hashHeader(header), height: 0, transactions: [cb], meta: { miner: 'genesis' } };
    this.genesis = {
      block,
      hash: block.hash,
      height: 0,
      parent: null,
      children: [],
      chainWork: workForTarget(params.initialTarget),
      status: 'active',
      seq: this.seq++,
      fees: 0,
    };
    this.blocks.set(block.hash, this.genesis);
    this.applyOutputs(cb, 0);
    this.genesis.undo = [];
    this.tip = this.genesis;
    this.active = [this.genesis];
  }

  get height(): number {
    return this.tip.height;
  }

  activeChain(): readonly BlockEntry[] {
    return this.active;
  }

  atHeight(h: number): BlockEntry | undefined {
    return this.active[h];
  }

  isActive(entry: BlockEntry): boolean {
    return this.active[entry.height] === entry;
  }

  confirmations(txid: string): { block: BlockEntry; confirmations: number } | undefined {
    for (let h = this.active.length - 1; h >= 0; h--) {
      const e = this.active[h];
      if (e.block.transactions.some((t) => t.id === txid)) {
        return { block: e, confirmations: this.tip.height - h + 1 };
      }
    }
    return undefined;
  }

  // ---------------- Difficulty ----------------

  /** The target a block built on `parent` must meet. */
  nextTarget(parent: BlockEntry): bigint {
    const parentTarget = hexToBigint(parent.block.header.target);
    const nextHeight = parent.height + 1;
    if (nextHeight % this.params.retargetInterval !== 0) return parentTarget;

    // Walk back to the first block of this retarget period.
    let first: BlockEntry = parent;
    for (let i = 0; i < this.params.retargetInterval - 1 && first.parent; i++) first = first.parent;
    const actual = parent.block.header.timestamp - first.block.header.timestamp;
    const expected = this.params.targetBlockTimeMs * (this.params.retargetInterval - 1);
    const clamped = Math.min(Math.max(actual, expected / 4), expected * 4);
    let target = (parentTarget * BigInt(Math.round(clamped))) / BigInt(Math.round(expected));
    if (target > this.params.powLimit) target = this.params.powLimit;
    if (target < 1n) target = 1n;
    return target;
  }

  /** Difficulty relative to the genesis target (1.0 = genesis). */
  difficulty(entry: BlockEntry = this.tip): number {
    const t = hexToBigint(entry.block.header.target);
    return Number((this.params.initialTarget * 1_000_000n) / t) / 1_000_000;
  }

  /** Median time of the last 11 blocks – new blocks must be later than this. */
  medianTimePast(entry: BlockEntry): number {
    const times: number[] = [];
    let e: BlockEntry | null = entry;
    for (let i = 0; i < 11 && e; i++, e = e.parent) times.push(e.block.header.timestamp);
    times.sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)];
  }

  // ---------------- Templates ----------------

  /** Build an unmined block on top of `parent` (default: active tip). */
  createTemplate(
    coinbaseAddress: string,
    timestamp: number,
    opts: { parent?: BlockEntry; includeMempool?: boolean; message?: string } = {},
  ): Block {
    const parent = opts.parent ?? this.tip;
    const height = parent.height + 1;
    const includeMempool = (opts.includeMempool ?? true) && parent === this.tip;
    const coinbaseSize = 10 + 41 + 34;
    const picked = includeMempool ? this.mempool.selectForBlock(this.params.maxBlockVsize - coinbaseSize) : [];
    const fees = picked.reduce((s, e) => s + e.fee, 0);
    const reward = blockSubsidy(height, this.params) + fees;
    const cb = createCoinbase(height, [{ address: coinbaseAddress, value: reward }], timestamp, opts.message);
    const txs = [cb, ...picked.map((e) => e.tx)];
    const header: BlockHeader = {
      version: 1,
      prevHash: parent.hash,
      merkleRoot: computeMerkleRoot(txs),
      timestamp: Math.max(timestamp, this.medianTimePast(parent) + 1),
      target: bigintToHex32(this.nextTarget(parent)),
      nonce: 0,
    };
    return { header, hash: '', height, transactions: txs };
  }

  // ---------------- Block acceptance ----------------

  /**
   * Submit a block. With `hidden`, the block is stored (so its miner can keep
   * building on it) but ignored for tip selection until `reveal` is called –
   * this models a miner that is partitioned from the network or withholding.
   */
  addBlock(block: Block, opts: { hidden?: boolean } = {}): AddBlockResult {
    const hash = hashHeader(block.header);
    const existing = this.blocks.get(hash);
    if (existing) return { kind: 'duplicate', entry: existing };

    try {
      this.checkBlockContextFree(block, hash);
    } catch (e) {
      return this.invalid(e);
    }
    const parent = this.blocks.get(block.header.prevHash);
    if (!parent) return { kind: 'invalid', code: 'orphan', reason: 'unknown parent block' };
    if (parent.status === 'invalid') return { kind: 'invalid', code: 'bad-parent', reason: 'parent is invalid' };

    try {
      if (block.height !== parent.height + 1) throw new ValidationError('bad-height', 'wrong height');
      const expectedTarget = this.nextTarget(parent);
      if (hexToBigint(block.header.target) !== expectedTarget) {
        throw new ValidationError('bad-diffbits', 'incorrect proof-of-work target');
      }
      if (block.header.timestamp <= this.medianTimePast(parent)) {
        throw new ValidationError('time-too-old', 'timestamp not after median time past');
      }
    } catch (e) {
      return this.invalid(e);
    }

    const entry: BlockEntry = {
      block: { ...block, hash },
      hash,
      height: parent.height + 1,
      parent,
      children: [],
      chainWork: parent.chainWork + workForTarget(hexToBigint(block.header.target)),
      status: 'unvalidated',
      seq: this.seq++,
      hidden: opts.hidden || parent.hidden ? true : undefined,
    };
    this.blocks.set(hash, entry);
    parent.children.push(entry);
    if (entry.hidden) return { kind: 'side', entry };

    // Most cumulative work wins; ties keep the first-seen tip.
    if (entry.chainWork <= this.tip.chainWork) return { kind: 'side', entry };

    if (parent === this.tip) {
      try {
        this.connect(entry);
      } catch (e) {
        entry.status = 'invalid';
        entry.invalidReason = (e as Error).message;
        return this.invalid(e);
      }
      return { kind: 'extended', entry };
    }
    return this.reorgTo(entry);
  }

  /** Make a withheld branch public and switch to it if it has more work. */
  reveal(entry: BlockEntry): AddBlockResult {
    for (let e: BlockEntry | null = entry; e && e.hidden; e = e.parent) {
      e.hidden = undefined;
      e.seq = this.seq++;
    }
    if (entry.status === 'invalid') return { kind: 'invalid', code: 'invalid', reason: entry.invalidReason ?? '' };
    if (this.isActive(entry)) return { kind: 'duplicate', entry };
    if (entry.chainWork <= this.tip.chainWork) return { kind: 'side', entry };
    if (entry.parent === this.tip) {
      try {
        this.connect(entry);
      } catch (e) {
        entry.status = 'invalid';
        entry.invalidReason = (e as Error).message;
        return this.invalid(e);
      }
      return { kind: 'extended', entry };
    }
    return this.reorgTo(entry);
  }

  private invalid(e: unknown): AddBlockResult {
    if (e instanceof ValidationError) return { kind: 'invalid', code: e.code, reason: e.message };
    return { kind: 'invalid', code: 'error', reason: String(e) };
  }

  /** Checks that need no chain state. */
  private checkBlockContextFree(block: Block, hash: string): void {
    if (hexToBigint(hash) > hexToBigint(block.header.target)) {
      throw new ValidationError('high-hash', 'proof of work does not meet target');
    }
    if (block.transactions.length === 0 || !isCoinbase(block.transactions[0])) {
      throw new ValidationError('no-coinbase', 'first transaction must be coinbase');
    }
    if (block.transactions.slice(1).some(isCoinbase)) {
      throw new ValidationError('multiple-coinbase', 'more than one coinbase');
    }
    // txids must commit to tx contents, otherwise the merkle root proves nothing.
    if (block.transactions.some((t) => computeTxId(t) !== t.id)) {
      throw new ValidationError('bad-merkle', 'transaction id does not match its contents');
    }
    if (computeMerkleRoot(block.transactions) !== block.header.merkleRoot) {
      throw new ValidationError('bad-merkle', 'merkle root mismatch');
    }
    const size = block.transactions.reduce((s, t) => s + txVsize(t), 0);
    if (size > this.params.maxBlockVsize) throw new ValidationError('too-big', 'block exceeds size limit');
  }

  private applyOutputs(tx: Transaction, height: number): void {
    tx.outputs.forEach((o, vout) =>
      this.utxos.add({ txid: tx.id, vout, address: o.address, value: o.value, height, coinbase: isCoinbase(tx) }),
    );
  }

  /** Fully validate and apply a block on top of the current tip. */
  private connect(entry: BlockEntry): void {
    const { block } = entry;
    const undo: Utxo[] = [];
    let fees = 0;
    const createdHere: Transaction[] = [];
    try {
      const cb = block.transactions[0];
      if (cb.coinbase!.height !== entry.height) throw new ValidationError('bad-cb-height', 'coinbase height mismatch');
      for (const tx of block.transactions.slice(1)) {
        const { fee, spent } = validateTransaction(
          tx,
          (txid, vout) => this.utxos.get(txid, vout),
          entry.height,
          this.params,
        );
        for (const u of spent) {
          this.utxos.remove(u.txid, u.vout);
          undo.push(u);
        }
        this.applyOutputs(tx, entry.height);
        createdHere.push(tx);
        fees += fee;
      }
      const maxReward = blockSubsidy(entry.height, this.params) + fees;
      if (sumOutputs(cb) > maxReward) {
        throw new ValidationError('bad-cb-amount', `coinbase pays ${sumOutputs(cb)} > allowed ${maxReward}`);
      }
      this.applyOutputs(cb, entry.height);
    } catch (e) {
      // Roll back partial application.
      for (const tx of createdHere.reverse()) tx.outputs.forEach((_, v) => this.utxos.remove(tx.id, v));
      for (const u of undo) this.utxos.add(u);
      throw e;
    }
    entry.undo = undo;
    entry.fees = fees;
    entry.status = 'active';
    this.tip = entry;
    this.active[entry.height] = entry;
    this.active.length = entry.height + 1;

    const { conflicted } = this.mempool.removeForBlock(block.transactions.slice(1));
    if (conflicted.length) this.listener.onMempoolEvicted?.(conflicted, 'conflicts with block ' + entry.height);
    this.listener.onConnect?.(entry);
  }

  private disconnectTip(): BlockEntry {
    const entry = this.tip;
    if (!entry.parent) throw new Error('cannot disconnect genesis');
    const txs = entry.block.transactions;
    for (let i = txs.length - 1; i >= 0; i--) {
      txs[i].outputs.forEach((_, v) => this.utxos.remove(txs[i].id, v));
    }
    for (const u of entry.undo ?? []) this.utxos.add(u);
    entry.undo = undefined;
    entry.status = 'valid-fork';
    this.tip = entry.parent;
    this.active.length = this.tip.height + 1;
    this.listener.onDisconnect?.(entry);
    return entry;
  }

  private reorgTo(newTip: BlockEntry): AddBlockResult {
    // Find fork point.
    const branch: BlockEntry[] = [];
    let e: BlockEntry | null = newTip;
    while (e && !this.isActive(e)) {
      branch.push(e);
      e = e.parent;
    }
    const forkPoint = e!;
    branch.reverse();

    const disconnected: BlockEntry[] = [];
    while (this.tip !== forkPoint) disconnected.push(this.disconnectTip());

    const connected: BlockEntry[] = [];
    for (const b of branch) {
      try {
        this.connect(b);
        connected.push(b);
      } catch (err) {
        // Invalid branch: mark it and everything after it, restore old chain.
        const idx = branch.indexOf(b);
        for (const bad of branch.slice(idx)) {
          bad.status = 'invalid';
          bad.invalidReason = (err as Error).message;
        }
        while (this.tip !== forkPoint) this.disconnectTip();
        for (const d of disconnected.slice().reverse()) this.connect(d);
        this.resurrect(connected);
        return this.invalid(err);
      }
    }
    // Transactions from the abandoned branch go back to the mempool if still valid.
    this.resurrect(disconnected);
    return { kind: 'reorg', entry: newTip, disconnected, connected };
  }

  /** After a reorg: re-add txs from disconnected blocks, drop now-invalid mempool txs. */
  private resurrect(disconnected: BlockEntry[]): void {
    const existing = this.mempool.clear();
    const candidates = [
      ...disconnected.flatMap((d) => d.block.transactions.slice(1)),
      ...existing.map((m) => m.tx),
    ];
    const evicted: MempoolEntry[] = [];
    const now = this.tip.block.header.timestamp;
    for (const tx of candidates) {
      if (this.mempool.has(tx.id)) continue;
      if (this.confirmationsQuick(tx.id)) continue;
      try {
        this.mempool.accept(tx, this.utxos, this.tip.height + 1, this.params, now);
      } catch {
        const old = existing.find((m) => m.tx.id === tx.id);
        if (old) evicted.push(old);
      }
    }
    if (evicted.length) this.listener.onMempoolEvicted?.(evicted, 'its inputs are no longer confirmed after the reorg');
  }

  /** True if all of tx's outputs exist confirmed – cheap "already mined" check. */
  private confirmationsQuick(txid: string): boolean {
    return this.utxos.get(txid, 0) !== undefined;
  }

  // ---------------- Queries ----------------

  /** Validate the entire active chain from scratch (headers, links, PoW, merkle). */
  verifyActiveChain(): { ok: boolean; badHeight?: number; reason?: string } {
    for (let h = 1; h < this.active.length; h++) {
      const e = this.active[h];
      const b = e.block;
      if (hashHeader(b.header) !== e.hash) return { ok: false, badHeight: h, reason: 'header hash mismatch' };
      if (b.header.prevHash !== this.active[h - 1].hash) return { ok: false, badHeight: h, reason: 'broken link' };
      if (computeMerkleRoot(b.transactions) !== b.header.merkleRoot) {
        return { ok: false, badHeight: h, reason: 'merkle root mismatch' };
      }
      if (hexToBigint(e.hash) > hexToBigint(b.header.target)) return { ok: false, badHeight: h, reason: 'bad PoW' };
    }
    return { ok: true };
  }

  /** Spendable confirmed outputs for an address, excluding ones already spent in the mempool. */
  spendable(address: string): Utxo[] {
    const nextHeight = this.tip.height + 1;
    return this.utxos
      .forAddress(address)
      .filter((u) => !this.mempool.isSpent(u.txid, u.vout))
      .filter((u) => !u.coinbase || u.height === 0 || nextHeight - u.height >= this.params.coinbaseMaturity);
  }

  findTx(txid: string): { tx: Transaction; entry?: BlockEntry; mempool?: MempoolEntry } | undefined {
    const m = this.mempool.get(txid);
    if (m) return { tx: m.tx, mempool: m };
    for (let h = this.active.length - 1; h >= 0; h--) {
      const tx = this.active[h].block.transactions.find((t) => t.id === txid);
      if (tx) return { tx, entry: this.active[h] };
    }
    return undefined;
  }

  issuedSupply(): number {
    return this.utxos.totalValue;
  }

  outpointSpent(txid: string, vout: number): boolean {
    return !this.utxos.has(outpointKey(txid, vout));
  }
}
