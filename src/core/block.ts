import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from './crypto';
import { Transaction } from './transaction';
import { merkleRoot } from './merkle';

export interface BlockHeader {
  version: number;
  prevHash: string;
  merkleRoot: string;
  /** Milliseconds (simulation clock). */
  timestamp: number;
  /** 256-bit PoW target, hex. A valid block hash must be <= target. */
  target: string;
  nonce: number;
}

export interface Block {
  header: BlockHeader;
  hash: string;
  height: number;
  transactions: Transaction[];
  /** Non-consensus metadata used by the visualiser. */
  meta?: { miner?: string; foundAt?: number };
}

export const HEADER_SIZE = 112;
const NONCE_OFFSET = HEADER_SIZE - 4;

export function serializeHeader(h: BlockHeader): Uint8Array {
  const buf = new Uint8Array(HEADER_SIZE);
  const view = new DataView(buf.buffer);
  view.setUint32(0, h.version, true);
  buf.set(hexToBytes(h.prevHash), 4);
  buf.set(hexToBytes(h.merkleRoot), 36);
  view.setBigUint64(68, BigInt(Math.floor(h.timestamp)), true);
  buf.set(hexToBytes(h.target), 76);
  view.setUint32(NONCE_OFFSET, h.nonce >>> 0, true);
  return buf;
}

export function hashHeader(h: BlockHeader): string {
  return bytesToHex(sha256(sha256(serializeHeader(h))));
}

/** Big-endian byte comparison: is hash <= target? */
export function hashMeetsTarget(hash: Uint8Array, target: Uint8Array): boolean {
  for (let i = 0; i < 32; i++) {
    if (hash[i] < target[i]) return true;
    if (hash[i] > target[i]) return false;
  }
  return true;
}

export function computeMerkleRoot(txs: Transaction[]): string {
  return merkleRoot(txs.map((t) => t.id));
}

export interface HashAttempt {
  nonce: number;
  hash: string;
}

/**
 * Fast incremental miner over a fixed header: only the nonce changes, so the
 * header is serialized once and the nonce bytes are patched in place.
 */
export class HeaderMiner {
  private buf: Uint8Array;
  private view: DataView;
  private targetBytes: Uint8Array;
  nonce: number;
  hashes = 0;
  bestHash = 'f'.repeat(64);
  lastAttempts: HashAttempt[] = [];

  constructor(public header: BlockHeader) {
    this.buf = serializeHeader(header);
    this.view = new DataView(this.buf.buffer);
    this.targetBytes = hexToBytes(header.target);
    this.nonce = header.nonce;
  }

  /**
   * Try up to `count` nonces. Returns the winning header or null.
   * `sampleEvery` controls how often an attempt is recorded for display.
   */
  mine(count: number, sampleEvery = 0): BlockHeader | null {
    for (let i = 0; i < count; i++) {
      if (this.nonce > 0xffffffff) return null; // exhausted – caller should rebuild template
      this.view.setUint32(NONCE_OFFSET, this.nonce, true);
      const h = sha256(sha256(this.buf));
      this.hashes++;
      const record = sampleEvery > 0 && this.hashes % sampleEvery === 0;
      if (record || h[0] === 0) {
        const hex = bytesToHex(h);
        if (hex < this.bestHash) this.bestHash = hex;
        if (record) {
          this.lastAttempts.push({ nonce: this.nonce, hash: hex });
          if (this.lastAttempts.length > 6) this.lastAttempts.shift();
        }
      }
      if (hashMeetsTarget(h, this.targetBytes)) {
        const found = { ...this.header, nonce: this.nonce };
        this.nonce++;
        return found;
      }
      this.nonce++;
    }
    return null;
  }
}

/** Convenience synchronous miner (used by tests / CLI). */
export function mineHeader(header: BlockHeader, maxTries = 50_000_000): BlockHeader {
  const m = new HeaderMiner(header);
  const found = m.mine(maxTries);
  if (!found) throw new Error('nonce space exhausted');
  return found;
}
