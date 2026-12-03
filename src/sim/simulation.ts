import {
  Block,
  BlockEntry,
  Chain,
  ChainParams,
  HeaderMiner,
  HashAttempt,
  MempoolEntry,
  SATS_PER_BTC,
  Transaction,
  TxOutput,
  ValidationError,
  Wallet,
  blockSubsidy,
  createSignedTransaction,
  formatBtc,
  hashHeader,
  makeParams,
} from '../core';

export type SimEventType =
  | 'block'
  | 'stale'
  | 'reorg'
  | 'tx'
  | 'reject'
  | 'rbf'
  | 'evict'
  | 'retarget'
  | 'halving'
  | 'network'
  | 'info';

export interface SimEvent {
  id: number;
  time: number;
  type: SimEventType;
  message: string;
  block?: string;
  tx?: string;
  color?: string;
}

export const MINER_COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'];

export class SimMiner {
  tip: BlockEntry;
  template: Block | null = null;
  worker: HeaderMiner | null = null;
  templateBuiltAt = 0;
  blocksFound = 0;
  staleFound = 0;
  hashesTotal = 0;
  /** Exponentially smoothed measured hash rate (H/s). */
  hashRate = 0;
  private hashesThisSecond = 0;
  private secondStart = 0;
  isolated = false;
  hashCredit = 0;
  /** Withheld blocks found while isolated. */
  privateTip: BlockEntry | null = null;
  lastAttempts: HashAttempt[] = [];

  constructor(
    readonly id: number,
    readonly name: string,
    readonly color: string,
    readonly wallet: Wallet,
    public weight: number,
    tip: BlockEntry,
  ) {
    this.tip = tip;
  }

  recordHashes(n: number, now: number): void {
    this.hashesTotal += n;
    this.hashesThisSecond += n;
    const elapsed = now - this.secondStart;
    if (elapsed >= 1000) {
      const rate = (this.hashesThisSecond * 1000) / elapsed;
      this.hashRate = this.hashRate === 0 ? rate : this.hashRate * 0.6 + rate * 0.4;
      this.hashesThisSecond = 0;
      this.secondStart = now;
    }
  }
}

export interface SimConfig {
  /** Total hashes per second the whole network tries (shared by miner weight). */
  hashRate: number;
  /** One-way block propagation delay between miners (ms). */
  latencyMs: number;
  /** Average simulated user transactions per second. */
  txPerSecond: number;
  /** How often miners refresh their block template with new mempool txs. */
  templateRefreshMs: number;
  /** Max wall-clock ms spent hashing per tick (keeps the UI responsive). */
  maxHashMsPerTick: number;
}

export const DEFAULT_CONFIG: SimConfig = {
  hashRate: 25_000,
  latencyMs: 600,
  txPerSecond: 1.2,
  templateRefreshMs: 2_500,
  maxHashMsPerTick: 9,
};

interface Delivery {
  at: number;
  minerId: number;
  hash: string;
}

const USER_NAMES = ['Alice', 'Bob', 'Carol', 'Dave', 'Erin', 'Frank'];
const MINER_NAMES = ['Foundry', 'AntPool', 'F2Pool', 'ViaBTC', 'Luxor', 'Braiins', 'SpiderPool', 'Ocean'];

export interface SendResult {
  ok: boolean;
  message: string;
  tx?: Transaction;
}

/**
 * Discrete-time simulation of a small Bitcoin network. One `Chain` acts as an
 * observer node (the "explorer"); each miner keeps its own view of the best
 * tip, learns of others' blocks after a propagation delay, and does *real*
 * double-SHA256 proof of work against the chain's target.
 */
export class Simulation {
  config: SimConfig;
  params: ChainParams;
  chain!: Chain;
  miners: SimMiner[] = [];
  users: Wallet[] = [];
  you!: Wallet;
  time = 0;
  running = true;
  events: SimEvent[] = [];
  /** Incremented on every state change; the UI uses it to decide when to redraw. */
  version = 0;
  private eventSeq = 0;
  private deliveries: Delivery[] = [];
  private nextMinerId = 0;
  autoTx = true;
  /** Txids created by the "You" wallet. */
  yourTxs: string[] = [];

  constructor(config: Partial<SimConfig> = {}, params?: Partial<ChainParams>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.params = makeParams({ expectedHashRate: this.config.hashRate, ...params });
    this.reset();
  }

  reset(): void {
    this.time = Date.now();
    this.events = [];
    this.deliveries = [];
    this.yourTxs = [];
    this.nextMinerId = 0;
    this.params = makeParams({
      expectedHashRate: this.config.hashRate,
      targetBlockTimeMs: this.params.targetBlockTimeMs,
      retargetInterval: this.params.retargetInterval,
      halvingInterval: this.params.halvingInterval,
      maxBlockVsize: this.params.maxBlockVsize,
      coinbaseMaturity: this.params.coinbaseMaturity,
    });

    this.you = new Wallet('You');
    this.users = USER_NAMES.map((n) => new Wallet(n));
    const allocations: TxOutput[] = [];
    // Each wallet starts with several coins so it can make multiple payments per block
    // (this sim does not allow spending unconfirmed change).
    for (const w of [this.you, ...this.users]) {
      for (let i = 0; i < 6; i++) {
        allocations.push({ address: w.address, value: Math.round((1 + Math.random() * 4) * SATS_PER_BTC) });
      }
    }
    this.chain = new Chain(this.params, allocations, this.time);
    this.chain.listener = {
      onMempoolEvicted: (entries, reason) => {
        for (const e of entries) {
          this.log('evict', `Tx ${short(e.tx.id)} evicted from mempool (${reason})`, { tx: e.tx.id });
        }
      },
    };
    this.miners = [];
    const weights = [32, 26, 18, 14];
    weights.forEach((w) => this.addMiner(w));
    this.log('info', `Genesis block created. ${allocations.length} coins allocated to ${this.users.length + 1} wallets.`, {
      block: this.chain.genesis.hash,
    });
    this.version++;
  }

  // ---------------- Miners ----------------

  addMiner(weight = 15): SimMiner {
    const id = this.nextMinerId++;
    const name = MINER_NAMES[id % MINER_NAMES.length] + (id >= MINER_NAMES.length ? ` ${Math.floor(id / MINER_NAMES.length) + 1}` : '');
    const m = new SimMiner(id, name, MINER_COLORS[id % MINER_COLORS.length], new Wallet(name), weight, this.chain.tip);
    m.tip = this.chain.tip;
    this.miners.push(m);
    this.rebuildTemplate(m);
    this.version++;
    return m;
  }

  removeMiner(id: number): void {
    const m = this.miners.find((x) => x.id === id);
    if (!m) return;
    if (m.isolated) this.setIsolated(m, false);
    this.miners = this.miners.filter((x) => x.id !== id);
    this.log('network', `${m.name} left the network`, { color: m.color });
    this.version++;
  }

  totalWeight(): number {
    return this.miners.reduce((s, m) => s + m.weight, 0) || 1;
  }

  /** Partition a miner from the network (its blocks are withheld until it rejoins). */
  setIsolated(m: SimMiner, isolated: boolean): void {
    if (m.isolated === isolated) return;
    m.isolated = isolated;
    if (isolated) {
      m.privateTip = null;
      this.log('network', `🔌 ${m.name} was partitioned from the network – it keeps mining on its own branch`, {
        color: m.color,
      });
    } else {
      this.log('network', `🔗 ${m.name} reconnected`, { color: m.color });
      // Its private branch is broadcast; it also learns the public tip.
      if (m.privateTip) {
        const res = this.chain.reveal(m.privateTip);
        this.reportResult(res, m, true);
        this.broadcast(m.privateTip, m);
      }
      m.privateTip = null;
      this.schedule(m.id, this.chain.tip.hash);
    }
    this.version++;
  }

  private rebuildTemplate(m: SimMiner): void {
    const parent = m.tip;
    // A miner only has an up-to-date mempool for the tip the network agrees on.
    const includeMempool = parent === this.chain.tip && !m.isolated;
    const msg = `/${m.name}/`;
    m.template = this.chain.createTemplate(m.wallet.address, this.time, { parent, includeMempool, message: msg });
    m.worker = new HeaderMiner(m.template.header);
    m.templateBuiltAt = this.time;
  }

  private schedule(minerId: number, hash: string): void {
    const jitter = 0.6 + Math.random() * 0.8;
    this.deliveries.push({ at: this.time + this.config.latencyMs * jitter, minerId, hash });
  }

  private broadcast(entry: BlockEntry, from: SimMiner): void {
    for (const other of this.miners) {
      if (other !== from && !other.isolated) this.schedule(other.id, entry.hash);
    }
  }

  private receive(m: SimMiner, hash: string): void {
    const entry = this.chain.blocks.get(hash);
    if (!entry || entry.status === 'invalid' || entry.hidden) return;
    if (entry.chainWork > m.tip.chainWork) {
      m.tip = entry;
      this.rebuildTemplate(m);
    }
  }

  private onBlockFound(m: SimMiner, found: Block): void {
    const isolated = m.isolated;
    const res = this.chain.addBlock(found, { hidden: isolated });
    if (res.kind === 'invalid') {
      this.log('reject', `Block from ${m.name} rejected: ${res.reason}`, { color: m.color });
      this.rebuildTemplate(m);
      return;
    }
    if (res.kind === 'duplicate') return;
    const entry = res.entry;
    m.blocksFound++;
    m.tip = entry;
    if (isolated) {
      m.privateTip = entry;
      this.log('stale', `🔒 ${m.name} privately mined #${entry.height} (withheld – partitioned)`, {
        block: entry.hash,
        color: m.color,
      });
    } else {
      this.reportResult(res, m, false);
      this.broadcast(entry, m);
    }
    this.rebuildTemplate(m);
  }

  private reportResult(
    res: ReturnType<Chain['addBlock']>,
    m: SimMiner,
    revealed: boolean,
  ): void {
    if (res.kind === 'invalid' || res.kind === 'duplicate') return;
    const e = res.entry;
    const txCount = e.block.transactions.length - 1;
    if (res.kind === 'extended') {
      const fees = e.fees ?? 0;
      this.log(
        'block',
        `⛏ #${e.height} mined by ${m.name} · ${txCount} tx · reward ${formatBtc(blockSubsidy(e.height, this.params))} + ${formatBtc(fees)} fees · nonce ${e.block.header.nonce}`,
        { block: e.hash, color: m.color },
      );
      this.checkMilestones(e);
    } else if (res.kind === 'side') {
      this.log(
        'stale',
        revealed
          ? `${m.name} revealed a ${this.branchLength(e)}-block branch, but it has less work – ignored`
          : `⚠ Fork! ${m.name} found #${e.height} but a competing block arrived first – stale for now`,
        { block: e.hash, color: m.color },
      );
    } else if (res.kind === 'reorg') {
      this.log(
        'reorg',
        `🔀 Reorg depth ${res.disconnected.length}: ${res.connected.length} block(s) from ${m.name} replace ${res.disconnected.length} – their txs return to the mempool`,
        { block: e.hash, color: m.color },
      );
      // Only announce milestones at heights the network hadn't reached before.
      const oldTipHeight = (res.connected[0]?.height ?? 1) - 1 + res.disconnected.length;
      for (const c of res.connected) if (c.height > oldTipHeight) this.checkMilestones(c);
    }
  }

  private branchLength(e: BlockEntry): number {
    let n = 0;
    for (let x: BlockEntry | null = e; x && !this.chain.isActive(x); x = x.parent) n++;
    return n;
  }

  private checkMilestones(e: BlockEntry): void {
    if (e.height % this.params.retargetInterval === 0 && e.parent) {
      const before = this.chain.difficulty(e.parent);
      const after = this.chain.difficulty(e);
      const pct = ((after / before - 1) * 100).toFixed(1);
      this.log('retarget', `🎯 Difficulty retarget at #${e.height}: ${before.toFixed(3)} → ${after.toFixed(3)} (${Number(pct) >= 0 ? '+' : ''}${pct}%)`, {
        block: e.hash,
      });
    }
    if (e.height % this.params.halvingInterval === 0) {
      this.log('halving', `✂ Halving at #${e.height}! Subsidy is now ${formatBtc(blockSubsidy(e.height, this.params))} BTC`, {
        block: e.hash,
      });
    }
  }

  // ---------------- Main loop ----------------

  tick(realDtMs: number): void {
    if (!this.running) return;
    const dt = Math.min(realDtMs, 250);
    this.time += dt;

    // 1. Block propagation.
    if (this.deliveries.length) {
      const due = this.deliveries.filter((d) => d.at <= this.time);
      if (due.length) {
        this.deliveries = this.deliveries.filter((d) => d.at > this.time);
        for (const d of due) {
          const m = this.miners.find((x) => x.id === d.minerId);
          if (m && !m.isolated) this.receive(m, d.hash);
        }
      }
    }

    // 2. Simulated users make payments.
    if (this.autoTx) {
      const n = poisson((this.config.txPerSecond * dt) / 1000);
      for (let i = 0; i < n; i++) this.randomPayment();
    }

    // 3. Template refresh so new transactions get picked up.
    for (const m of this.miners) {
      if (m.tip === this.chain.tip && !m.isolated && this.time - m.templateBuiltAt > this.config.templateRefreshMs) {
        this.rebuildTemplate(m);
      }
    }

    // 4. Proof of work.
    this.mine(dt);
    this.version++;
  }

  private mine(dt: number): void {
    if (!this.miners.length) return;
    const total = this.totalWeight();
    const budget = (this.config.hashRate * dt) / 1000;
    // Hash "credit" carries fractional budgets across ticks; it is capped so a
    // CPU-starved tick does not snowball into a giant backlog.
    for (const m of this.miners) {
      const share = (budget * m.weight) / total;
      m.hashCredit = Math.min(m.hashCredit + share, Math.max(share * 2, 1));
    }
    const deadline = now() + this.config.maxHashMsPerTick;
    const ROUND = 400; // hashes per round across all miners, split by weight
    let active = true;
    while (active && now() < deadline) {
      active = false;
      for (const m of this.miners) {
        if (m.hashCredit < 1 || !m.worker) continue;
        const chunk = Math.max(1, Math.round((ROUND * m.weight) / total));
        const n = Math.min(chunk, Math.floor(m.hashCredit));
        m.hashCredit -= n;
        const worker = m.worker;
        const found = worker.mine(n, 97);
        m.recordHashes(n, this.time);
        m.lastAttempts = worker.lastAttempts;
        if (found) {
          const block: Block = {
            ...m.template!,
            header: found,
            hash: hashHeader(found),
            meta: { miner: m.name, foundAt: this.time },
          };
          this.onBlockFound(m, block);
        } else if (worker.nonce > 0xffffffff) {
          this.rebuildTemplate(m);
        }
        if (m.hashCredit >= 1) active = true;
      }
    }
  }

  // ---------------- Transactions ----------------

  allWallets(): Wallet[] {
    return [this.you, ...this.users, ...this.miners.map((m) => m.wallet)];
  }

  walletByAddress(address: string): Wallet | undefined {
    return this.allWallets().find((w) => w.address === address);
  }

  nameOf(address: string): string {
    return this.walletByAddress(address)?.name ?? address.slice(0, 8) + '…';
  }

  private randomPayment(): void {
    const senders = [...this.users, ...this.miners.map((m) => m.wallet)];
    const sender = senders[Math.floor(Math.random() * senders.length)];
    const spendable = this.chain.spendable(sender.address);
    if (!spendable.length) return;
    const recipients = this.allWallets().filter((w) => w !== sender);
    const to = recipients[Math.floor(Math.random() * recipients.length)];
    const biggest = Math.max(...spendable.map((u) => u.value));
    const amount = Math.max(10_000, Math.floor(biggest * (0.03 + Math.random() * 0.35)));
    const feeRate = sampleFeeRate();
    try {
      const tx = sender.createPayment(spendable, to.address, amount, feeRate, this.time);
      this.submit(tx, false);
    } catch {
      /* not enough funds – skip */
    }
  }

  /** Validate a transaction and add it to the mempool. */
  submit(tx: Transaction, verbose = true): SendResult {
    try {
      const { entry, replaced } = this.chain.mempool.accept(tx, this.chain.utxos, this.chain.height + 1, this.params, this.time);
      for (const r of replaced) {
        this.log('rbf', `♻ RBF: ${short(r.tx.id)} (${r.feeRate.toFixed(1)} sat/vB) replaced by ${short(tx.id)} (${entry.feeRate.toFixed(1)} sat/vB)`, {
          tx: tx.id,
        });
      }
      const from = tx.inputs[0] ? this.nameOfInput(tx) : '?';
      const to = tx.outputs.map((o) => this.nameOf(o.address)).filter((n) => n !== from);
      this.log('tx', `${from} → ${to.join(', ') || from}: ${formatBtc(tx.outputs[0].value)} BTC @ ${entry.feeRate.toFixed(1)} sat/vB`, { tx: tx.id });
      this.version++;
      return { ok: true, message: `Accepted into mempool (${entry.vsize} vB, fee ${entry.fee} sats)`, tx };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (verbose) this.log('reject', `✖ Tx ${short(tx.id)} rejected: ${msg}`, { tx: tx.id });
      return { ok: false, message: msg, tx };
    }
  }

  private nameOfInput(tx: Transaction): string {
    const w = this.allWallets().find((w) => w.publicKeyHex === tx.inputs[0].pubKey);
    return w?.name ?? 'unknown';
  }

  sendFromYou(toAddress: string, amountBtc: number, feeRate: number): SendResult {
    try {
      const tx = this.you.createPayment(
        this.chain.spendable(this.you.address),
        toAddress,
        Math.round(amountBtc * SATS_PER_BTC),
        feeRate,
        this.time,
      );
      const res = this.submit(tx);
      if (res.ok) this.yourTxs.unshift(tx.id);
      return res;
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    }
  }

  /** Re-spend the inputs of one of your pending txs to someone else. */
  doubleSpend(txid: string, toAddress: string, feeRate: number): SendResult {
    const entry = this.chain.mempool.get(txid);
    const found = entry?.tx ?? this.chain.findTx(txid)?.tx;
    if (!found) return { ok: false, message: 'transaction not found' };
    // Reconstruct the coins it spends: from the UTXO set if unconfirmed, else from history.
    const inputs = found.inputs.map((i) => {
      const u = this.chain.utxos.get(i.txid, i.vout);
      if (u) return u;
      const prev = this.chain.findTx(i.txid)?.tx.outputs[i.vout];
      return { txid: i.txid, vout: i.vout, address: prev?.address ?? this.you.address, value: prev?.value ?? 0, height: 0, coinbase: false };
    });
    const total = inputs.reduce((s, u) => s + u.value, 0);
    const vsize = 10 + 148 * inputs.length + 34;
    const fee = Math.ceil(feeRate * vsize);
    if (total <= fee) return { ok: false, message: 'inputs too small for that fee' };
    const tx = createSignedTransaction(
      inputs.map((u) => ({ txid: u.txid, vout: u.vout })),
      [{ address: toAddress, value: total - fee }],
      this.you.key,
      this.time,
    );
    const res = this.submit(tx);
    if (res.ok) this.yourTxs.unshift(tx.id);
    return res;
  }

  /** Replace-by-fee: same payment, higher fee. */
  bumpFee(txid: string, newFeeRate: number): SendResult {
    const entry = this.chain.mempool.get(txid);
    if (!entry) return { ok: false, message: 'only unconfirmed transactions can be bumped' };
    const tx = entry.tx;
    const inputs = tx.inputs.map((i) => this.chain.utxos.get(i.txid, i.vout)!);
    const total = inputs.reduce((s, u) => s + u.value, 0);
    const pay = tx.outputs[0];
    const vsize = 10 + 148 * inputs.length + 34 * 2;
    const fee = Math.ceil(newFeeRate * vsize);
    const change = total - pay.value - fee;
    if (change < 0) return { ok: false, message: 'not enough input value for that fee' };
    const outputs: TxOutput[] = [pay];
    if (change > 546) outputs.push({ address: this.you.address, value: change });
    const replacement = createSignedTransaction(
      inputs.map((u) => ({ txid: u.txid, vout: u.vout })),
      outputs,
      this.you.key,
      this.time,
    );
    const res = this.submit(replacement);
    if (res.ok) this.yourTxs.unshift(replacement.id);
    return res;
  }

  /** Attempt to spend someone else's coin with your key – must fail signature checks. */
  forgeTheft(victim: Wallet): SendResult {
    const coin = this.chain.spendable(victim.address)[0];
    if (!coin) return { ok: false, message: `${victim.name} has no spendable coins` };
    const tx = createSignedTransaction(
      [{ txid: coin.txid, vout: coin.vout }],
      [{ address: this.you.address, value: coin.value - 1000 }],
      this.you.key,
      this.time,
    );
    return this.submit(tx);
  }

  /** Try to create money: outputs larger than inputs. */
  forgeInflation(): SendResult {
    const coin = this.chain.spendable(this.you.address)[0];
    if (!coin) return { ok: false, message: 'you have no spendable coins' };
    const tx = createSignedTransaction(
      [{ txid: coin.txid, vout: coin.vout }],
      [{ address: this.you.address, value: coin.value * 10 }],
      this.you.key,
      this.time,
    );
    return this.submit(tx);
  }

  // ---------------- Queries ----------------

  pendingFor(address: string): { incoming: number; outgoing: number } {
    let incoming = 0;
    let outgoing = 0;
    for (const e of this.chain.mempool.all()) {
      for (const i of e.tx.inputs) {
        const u = this.chain.utxos.get(i.txid, i.vout);
        if (u?.address === address) outgoing += u.value;
      }
      for (const o of e.tx.outputs) if (o.address === address) incoming += o.value;
    }
    return { incoming, outgoing };
  }

  txStatus(txid: string): { state: 'mempool' | 'confirmed' | 'dropped'; confirmations?: number; entry?: MempoolEntry } {
    const m = this.chain.mempool.get(txid);
    if (m) return { state: 'mempool', entry: m };
    const c = this.chain.confirmations(txid);
    if (c) return { state: 'confirmed', confirmations: c.confirmations };
    return { state: 'dropped' };
  }

  /** Intervals between recent active-chain blocks, in ms. */
  recentBlockIntervals(n = 30): { height: number; interval: number; miner?: string }[] {
    const chain = this.chain.activeChain();
    const out: { height: number; interval: number; miner?: string }[] = [];
    for (let h = Math.max(1, chain.length - n); h < chain.length; h++) {
      out.push({
        height: h,
        interval: chain[h].block.header.timestamp - chain[h - 1].block.header.timestamp,
        miner: chain[h].block.meta?.miner,
      });
    }
    return out;
  }

  staleCount(): number {
    let n = 0;
    for (const e of this.chain.blocks.values()) if (!this.chain.isActive(e) && !e.hidden) n++;
    return n;
  }

  measuredHashRate(): number {
    return this.miners.reduce((s, m) => s + m.hashRate, 0);
  }

  log(type: SimEventType, message: string, extra: Partial<SimEvent> = {}): void {
    this.events.unshift({ id: this.eventSeq++, time: this.time, type, message, ...extra });
    if (this.events.length > 400) this.events.length = 400;
  }
}

function short(id: string): string {
  return id.slice(0, 8) + '…';
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function poisson(lambda: number): number {
  if (lambda <= 0) return 0;
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= Math.random();
  } while (p > L);
  return k - 1;
}

/** Bimodal-ish fee market: most people are cheap, some are in a hurry. */
function sampleFeeRate(): number {
  const r = Math.random();
  if (r < 0.55) return 1 + Math.random() * 4;
  if (r < 0.88) return 5 + Math.random() * 15;
  return 20 + Math.random() * 60;
}

export { ValidationError };
