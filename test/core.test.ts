import { describe, expect, it } from 'vitest';
import {
  Block,
  Chain,
  SATS_PER_BTC,
  Wallet,
  blockSubsidy,
  createSignedTransaction,
  makeParams,
  merkleProof,
  merkleRoot,
  mineHeader,
  hashHeader,
  verifyMerkleProof,
  sha256dHex,
  computeTxId,
} from '../src/core';
import { Simulation } from '../src/sim/simulation';

// Very easy PoW so tests are fast.
const params = makeParams({ expectedHashRate: 50, targetBlockTimeMs: 1000, coinbaseMaturity: 2, retargetInterval: 5 });

function setup() {
  const alice = new Wallet('Alice');
  const bob = new Wallet('Bob');
  const miner = new Wallet('Miner');
  const chain = new Chain(params, [{ address: alice.address, value: 10 * SATS_PER_BTC }], 1_000_000);
  return { alice, bob, miner, chain };
}

function mine(chain: Chain, to: string, time: number, parent = chain.tip, includeMempool = true): Block {
  const t = chain.createTemplate(to, time, { parent, includeMempool });
  const header = mineHeader(t.header);
  return { ...t, header, hash: hashHeader(header) };
}

describe('merkle', () => {
  it('builds roots and verifies proofs (odd leaf count)', () => {
    const leaves = ['a', 'b', 'c', 'd', 'e'].map((x) => sha256dHex(x));
    const root = merkleRoot(leaves);
    for (let i = 0; i < leaves.length; i++) {
      expect(verifyMerkleProof(leaves[i], merkleProof(leaves, i), root)).toBe(true);
    }
    expect(verifyMerkleProof(sha256dHex('z'), merkleProof(leaves, 0), root)).toBe(false);
  });
});

describe('chain', () => {
  it('mines blocks, pays the miner and tracks UTXOs', () => {
    const { chain, miner } = setup();
    const b = mine(chain, miner.address, 1_001_000);
    expect(chain.addBlock(b).kind).toBe('extended');
    expect(chain.height).toBe(1);
    expect(chain.utxos.balance(miner.address)).toBe(blockSubsidy(1, params));
  });

  it('validates signed payments and rejects double spends / bad signatures', () => {
    const { chain, alice, bob } = setup();
    const coins = chain.spendable(alice.address);
    const tx = alice.createPayment(coins, bob.address, SATS_PER_BTC, 2, 1_000_500);
    chain.mempool.accept(tx, chain.utxos, 1, params, 0);

    // Same coin, lower fee -> double spend rejected.
    const ds = createSignedTransaction([{ txid: coins[0].txid, vout: 0 }], [{ address: bob.address, value: coins[0].value - 300 }], alice.key, 1);
    expect(() => chain.mempool.accept(ds, chain.utxos, 1, params, 0)).toThrow(/double spend/);

    // Bob can't sign for Alice's coin.
    const theft = createSignedTransaction([{ txid: coins[0].txid, vout: 0 }], [{ address: bob.address, value: SATS_PER_BTC }], bob.key, 2);
    expect(() => chain.mempool.accept(theft, chain.utxos, 1, params, 0)).toThrow(/signature/);

    // Mine it and check balances.
    chain.addBlock(mine(chain, bob.address, 1_001_000));
    expect(chain.mempool.size).toBe(0);
    expect(chain.utxos.balance(bob.address)).toBe(SATS_PER_BTC + blockSubsidy(1, params) + (chain.tip.fees ?? 0));
  });

  it('replace-by-fee swaps a pending transaction', () => {
    const { chain, alice, bob } = setup();
    const coins = chain.spendable(alice.address);
    const a = alice.createPayment(coins, bob.address, SATS_PER_BTC, 2, 1);
    chain.mempool.accept(a, chain.utxos, 1, params, 0);
    const b = alice.createPayment(coins, bob.address, SATS_PER_BTC, 20, 2);
    const res = chain.mempool.accept(b, chain.utxos, 1, params, 0);
    expect(res.replaced.map((r) => r.tx.id)).toEqual([a.id]);
    expect(chain.mempool.has(a.id)).toBe(false);
  });

  it('enforces coinbase maturity', () => {
    const { chain, miner, bob } = setup();
    chain.addBlock(mine(chain, miner.address, 1_001_000));
    const coins = chain.utxos.forAddress(miner.address);
    const tx = miner.createPayment(coins, bob.address, SATS_PER_BTC, 1, 5);
    expect(() => chain.mempool.accept(tx, chain.utxos, 2, params, 0)).toThrow(/confirmations/);
  });

  it('reorganises to the branch with more work and restores the mempool', () => {
    const { chain, alice, bob, miner } = setup();
    const tx = alice.createPayment(chain.spendable(alice.address), bob.address, SATS_PER_BTC, 3, 10);
    chain.mempool.accept(tx, chain.utxos, 1, params, 0);
    const genesis = chain.tip;

    const a1 = mine(chain, miner.address, 1_001_000); // includes tx
    expect(chain.addBlock(a1).kind).toBe('extended');
    expect(chain.mempool.size).toBe(0);

    // Competing branch from genesis, built without the tx.
    const b1 = mine(chain, bob.address, 1_001_100, genesis, false);
    expect(chain.addBlock(b1).kind).toBe('side');
    const b1Entry = chain.blocks.get(b1.hash)!;
    const b2 = mine(chain, bob.address, 1_002_000, b1Entry, false);
    const res = chain.addBlock(b2);
    expect(res.kind).toBe('reorg');
    expect(chain.tip.hash).toBe(b2.hash);
    expect(chain.utxos.balance(miner.address)).toBe(0);
    expect(chain.mempool.has(tx.id)).toBe(true); // back in the mempool
    expect(chain.verifyActiveChain().ok).toBe(true);
  });

  it('rejects blocks with a tampered transaction or overpaying coinbase', () => {
    const { chain, miner } = setup();
    const b = mine(chain, miner.address, 1_001_000);
    const tampered: Block = { ...b, transactions: [{ ...b.transactions[0], outputs: [{ address: miner.address, value: 1e15 }] }] };
    expect(chain.addBlock(tampered)).toMatchObject({ kind: 'invalid', code: 'bad-merkle' });

    const t = chain.createTemplate(miner.address, 1_001_000);
    t.transactions[0] = { ...t.transactions[0], outputs: [{ address: miner.address, value: 100 * SATS_PER_BTC }] };
    t.transactions[0].id = computeTxId(t.transactions[0]);
    t.header.merkleRoot = merkleRoot(t.transactions.map((x) => x.id));
    const header = mineHeader(t.header);
    expect(chain.addBlock({ ...t, header })).toMatchObject({ kind: 'invalid', code: 'bad-cb-amount' });
  });

  it('retargets difficulty when blocks come too fast', () => {
    const { chain, miner } = setup();
    let time = 1_000_000;
    for (let i = 0; i < 5; i++) {
      time += 100; // 10x faster than target
      chain.addBlock(mine(chain, miner.address, time));
    }
    expect(chain.difficulty()).toBeGreaterThan(3.9);
  });

  it('withheld branches reorg the chain when revealed', () => {
    const { chain, miner, bob } = setup();
    const genesis = chain.tip;
    chain.addBlock(mine(chain, miner.address, 1_001_000));
    const p1 = mine(chain, bob.address, 1_001_000, genesis, false);
    expect(chain.addBlock(p1, { hidden: true }).kind).toBe('side');
    const p2 = mine(chain, bob.address, 1_002_000, chain.blocks.get(p1.hash)!, false);
    chain.addBlock(p2, { hidden: true });
    expect(chain.height).toBe(1);
    const res = chain.reveal(chain.blocks.get(p2.hash)!);
    expect(res.kind).toBe('reorg');
    expect(chain.tip.hash).toBe(p2.hash);
  });
});

describe('simulation', () => {
  it('runs headless and mines blocks', () => {
    const sim = new Simulation({ hashRate: 20_000, maxHashMsPerTick: 1000 }, { targetBlockTimeMs: 200 });
    for (let i = 0; i < 200 && sim.chain.height < 3; i++) sim.tick(100);
    expect(sim.chain.height).toBeGreaterThanOrEqual(3);
    expect(sim.chain.verifyActiveChain().ok).toBe(true);
  });
});
