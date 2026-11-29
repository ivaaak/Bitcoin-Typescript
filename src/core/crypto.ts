import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { createBase58check } from '@scure/base';

export { bytesToHex, hexToBytes, utf8ToBytes };

const base58check = createBase58check(sha256);

/** Bitcoin's double SHA-256. */
export function sha256d(data: Uint8Array): Uint8Array {
  return sha256(sha256(data));
}

export function sha256dHex(data: Uint8Array | string): string {
  return bytesToHex(sha256d(typeof data === 'string' ? utf8ToBytes(data) : data));
}

/** RIPEMD160(SHA256(x)) – used to turn a public key into an address payload. */
export function hash160(data: Uint8Array): Uint8Array {
  return ripemd160(sha256(data));
}

/** Legacy P2PKH-style address: base58check(0x00 || hash160(pubkey)). */
export function pubKeyToAddress(pubKey: Uint8Array): string {
  const payload = new Uint8Array(21);
  payload[0] = 0x00;
  payload.set(hash160(pubKey), 1);
  return base58check.encode(payload);
}

export function isValidAddress(address: string): boolean {
  try {
    const decoded = base58check.decode(address);
    return decoded.length === 21 && decoded[0] === 0x00;
  } catch {
    return false;
  }
}

export interface KeyPair {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

export function generateKeyPair(): KeyPair {
  const { secretKey, publicKey } = secp256k1.keygen();
  return { privateKey: secretKey, publicKey };
}

/** Sign a 32-byte message hash (already hashed, so no extra prehash). */
export function signHash(hashHex: string, privateKey: Uint8Array): string {
  return bytesToHex(secp256k1.sign(hexToBytes(hashHex), privateKey, { prehash: false }));
}

export function verifyHash(signatureHex: string, hashHex: string, publicKeyHex: string): boolean {
  try {
    return secp256k1.verify(hexToBytes(signatureHex), hexToBytes(hashHex), hexToBytes(publicKeyHex), {
      prehash: false,
    });
  } catch {
    return false;
  }
}

// ---------- 256-bit target helpers ----------

export const MAX_TARGET = (1n << 256n) - 1n;

export function bigintToHex32(n: bigint): string {
  return n.toString(16).padStart(64, '0');
}

export function hexToBigint(hex: string): bigint {
  return BigInt('0x' + hex);
}

/** Expected number of hashes needed to find a hash <= target. */
export function workForTarget(target: bigint): bigint {
  return (1n << 256n) / (target + 1n);
}

/** Count leading zero hex digits – a friendly way to show "how close" a hash is. */
export function leadingZeroHex(hex: string): number {
  let i = 0;
  while (i < hex.length && hex[i] === '0') i++;
  return i;
}

/** Leading zero *bits* of a hex hash. */
export function leadingZeroBits(hex: string): number {
  let bits = 0;
  for (const ch of hex) {
    const v = parseInt(ch, 16);
    if (v === 0) {
      bits += 4;
      continue;
    }
    return bits + (Math.clz32(v) - 28);
  }
  return bits;
}
