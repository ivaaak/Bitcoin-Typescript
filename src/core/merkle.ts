import { sha256d, bytesToHex, hexToBytes } from './crypto';

function hashPair(a: string, b: string): string {
  const buf = new Uint8Array(64);
  buf.set(hexToBytes(a), 0);
  buf.set(hexToBytes(b), 32);
  return bytesToHex(sha256d(buf));
}

/**
 * Build all levels of a Bitcoin-style Merkle tree (odd levels duplicate the
 * last node). levels[0] are the leaves, levels[last] is [root].
 */
export function merkleLevels(leaves: string[]): string[][] {
  if (leaves.length === 0) return [['0'.repeat(64)]];
  const levels: string[][] = [leaves.slice()];
  while (levels[levels.length - 1].length > 1) {
    const prev = levels[levels.length - 1];
    const next: string[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      next.push(hashPair(prev[i], prev[i + 1] ?? prev[i]));
    }
    levels.push(next);
  }
  return levels;
}

export function merkleRoot(leaves: string[]): string {
  const levels = merkleLevels(leaves);
  return levels[levels.length - 1][0];
}

export interface MerkleProofStep {
  hash: string;
  side: 'left' | 'right';
}

/** Proof that leaf `index` is in the tree – what an SPV wallet would request. */
export function merkleProof(leaves: string[], index: number): MerkleProofStep[] {
  const levels = merkleLevels(leaves);
  const proof: MerkleProofStep[] = [];
  let idx = index;
  for (let l = 0; l < levels.length - 1; l++) {
    const level = levels[l];
    const isRight = idx % 2 === 1;
    const siblingIdx = isRight ? idx - 1 : idx + 1;
    proof.push({ hash: level[siblingIdx] ?? level[idx], side: isRight ? 'left' : 'right' });
    idx = Math.floor(idx / 2);
  }
  return proof;
}

export function verifyMerkleProof(leaf: string, proof: MerkleProofStep[], root: string): boolean {
  let h = leaf;
  for (const step of proof) h = step.side === 'left' ? hashPair(step.hash, h) : hashPair(h, step.hash);
  return h === root;
}
