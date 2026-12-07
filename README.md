# Bitcoin-Typescript

A TypeScript implementation of Bitcoin's core ideas, plus a live, interactive simulator
that shows what's happening: miners racing on real proof of work, transactions flowing
through the mempool, forks, reorgs, difficulty adjustment and halvings.

![Simulator dashboard: network controls, miners, block chain, charts, mempool, wallet and event log](0.png)
*The dashboard: miners racing on the next block, the chain, the mempool and your wallet.*

![Transaction inspector showing inputs, outputs, fee rate and a verified signature](1.png)
*Transaction inspector: inputs and outputs, fee rate, and signature verification.*

![Block inspector showing the header, its hash against the target, and the Merkle tree](2.png)
*Block inspector: the header hashed against the target, and the Merkle tree of its transactions.*

```bash
npm install
npm run dev      # web simulator at http://localhost:5173
npm run cli      # headless run in the terminal: npm run cli -- <blocks> <hashRate>
npm test         # unit tests for consensus rules
npm run build    # typecheck + production build
```

## What's implemented

**Core (`src/core`)** – framework-free, runs in Node and the browser

- **Keys & addresses** – secp256k1 key pairs, P2PKH-style base58check addresses (`hash160(pubkey)`)
- **Transactions** – UTXO inputs/outputs in satoshis, ECDSA signatures over the txid, coinbase transactions
- **UTXO set** – indexed by outpoint and address, with undo data so blocks can be disconnected
- **Merkle trees** – Bitcoin-style (odd levels duplicate the last hash), with SPV inclusion proofs
- **Blocks & proof of work** – 112-byte header, double SHA-256, 256-bit target; an incremental nonce miner
- **Consensus validation** – PoW, target, median-time-past, merkle root, txid commitments, block size,
  signatures, double spends, overspends, coinbase amount and coinbase maturity
- **Fork choice & reorgs** – every block is kept in a tree; the valid branch with the most cumulative
  work wins (first-seen breaks ties); reorgs disconnect/reconnect blocks and resurrect transactions
- **Difficulty retargeting** – every N blocks, clamped to 4× either way
- **Subsidy halving** and an emergent supply cap
- **Mempool** – fee-rate ordering, block template selection, **replace-by-fee**, conflict eviction
- **Wallet** – coin selection, change outputs, dust handling

**Simulation (`src/sim`)** – several miners with configurable hash-power shares do *real* SHA-256
work against the chain's target. Each miner hears about others' blocks after a propagation delay, so
natural forks and stale blocks happen. Simulated users send payments with a mix of fee rates. Miners can
be **partitioned** from the network: they mine a private branch which is broadcast on reconnect and may
trigger a deep reorg.

**Frontend (`src/ui`)** – React + Vite

- Block tree with the active chain, stale forks and withheld (private) branches, plus the block being mined
- Per-miner live hash stream, nonce, best hash vs target, share of hash power, partition toggle
- Mempool as projected next blocks, tiles sized by vsize and colored by fee rate
- Block interval and difficulty charts
- Block inspector: header → hash, Merkle tree with proof-path highlighting, and a *tamper* demo
- Transaction inspector: inputs/outputs, signature verification, fee rate, Merkle proof
- Your wallet: send payments, bump fees (RBF), attempt double-spends, theft and inflation (all rejected)
- Network knobs: total hash power, latency, user activity; filterable event log

The running simulation is exposed as `window.sim` in the browser console for poking around.

## Simplifications

Parameters are scaled down so things happen in seconds (10 s blocks, retarget every 10 blocks,
halving every 50, 4 000 vB blocks, coinbase maturity 5). There is no script language (just P2PKH
semantics), no real P2P layer (propagation is simulated), and mempool transactions may only spend
confirmed outputs, so there are no unconfirmed chains / CPFP. The genesis block pre-allocates coins
to the simulated wallets so there's something to spend from the start.

## Ideas for next steps

- Selfish-mining / 51% attack scenarios with a double-spend against a merchant
- SPV light client that only syncs headers and verifies Merkle proofs
- Run mining in a Web Worker for higher hash rates
- Script system (P2SH / multisig / timelocks), SegWit-style weight, Lightning channels
