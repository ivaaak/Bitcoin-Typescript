import { sha256dHex, signHash, verifyHash, bytesToHex, hash160, hexToBytes, pubKeyToAddress } from './crypto';

export interface TxInput {
  /** txid of the transaction whose output is being spent. */
  txid: string;
  /** Output index in that transaction. */
  vout: number;
  /** Hex compressed public key of the spender (like P2PKH scriptSig). */
  pubKey: string;
  /** Hex ECDSA signature over this transaction's id. */
  signature: string;
}

export interface TxOutput {
  address: string;
  /** Amount in satoshis. */
  value: number;
}

export interface Transaction {
  id: string;
  inputs: TxInput[];
  outputs: TxOutput[];
  timestamp: number;
  /** Present only on coinbase transactions. */
  coinbase?: { height: number; message?: string };
}

export type Outpoint = `${string}:${number}`;

export function outpointKey(txid: string, vout: number): Outpoint {
  return `${txid}:${vout}`;
}

export function isCoinbase(tx: Transaction): boolean {
  return tx.coinbase !== undefined;
}

/**
 * The txid commits to everything except signatures (similar to how SegWit
 * excludes witness data), so every input can sign the same digest.
 */
export function computeTxId(tx: Omit<Transaction, 'id'>): string {
  const preimage = JSON.stringify({
    i: tx.inputs.map((i) => [i.txid, i.vout, i.pubKey]),
    o: tx.outputs.map((o) => [o.address, o.value]),
    t: tx.timestamp,
    c: tx.coinbase ?? null,
  });
  return sha256dHex(preimage);
}

/** Virtual size estimate using typical P2PKH sizes. */
export function txVsize(tx: Transaction): number {
  if (isCoinbase(tx)) return 10 + 41 + 34 * tx.outputs.length;
  return 10 + 148 * tx.inputs.length + 34 * tx.outputs.length;
}

export interface UnsignedInput {
  txid: string;
  vout: number;
}

export interface SignableKey {
  privateKey: Uint8Array;
  publicKey: Uint8Array;
}

export function createSignedTransaction(
  inputs: UnsignedInput[],
  outputs: TxOutput[],
  key: SignableKey,
  timestamp: number,
): Transaction {
  const pubKey = bytesToHex(key.publicKey);
  const draft = {
    inputs: inputs.map((i) => ({ txid: i.txid, vout: i.vout, pubKey, signature: '' })),
    outputs,
    timestamp,
  };
  const id = computeTxId(draft);
  const signature = signHash(id, key.privateKey);
  return { id, ...draft, inputs: draft.inputs.map((i) => ({ ...i, signature })) };
}

export function createCoinbase(height: number, outputs: TxOutput[], timestamp: number, message?: string): Transaction {
  const draft = { inputs: [], outputs, timestamp, coinbase: { height, ...(message ? { message } : {}) } };
  return { id: computeTxId(draft), ...draft };
}

/** Does this input's public key + signature unlock an output locked to `address`? */
export function verifyInputScript(tx: Transaction, input: TxInput, address: string): boolean {
  let pk: Uint8Array;
  try {
    pk = hexToBytes(input.pubKey);
  } catch {
    return false;
  }
  if (pubKeyToAddress(pk) !== address) return false;
  return verifyHash(input.signature, tx.id, input.pubKey);
}

export function sumOutputs(tx: Transaction): number {
  return tx.outputs.reduce((s, o) => s + o.value, 0);
}

export { hash160 };
