import { KeyPair, generateKeyPair, pubKeyToAddress, bytesToHex } from './crypto';
import { Transaction, TxOutput, createSignedTransaction } from './transaction';
import { Utxo } from './utxo';

export class InsufficientFunds extends Error {}

/** A single-key wallet (one address), like the simplest possible Bitcoin wallet. */
export class Wallet {
  readonly key: KeyPair;
  readonly address: string;

  constructor(
    readonly name: string,
    key?: KeyPair,
  ) {
    this.key = key ?? generateKeyPair();
    this.address = pubKeyToAddress(this.key.publicKey);
  }

  get publicKeyHex(): string {
    return bytesToHex(this.key.publicKey);
  }

  /**
   * Build and sign a payment. Coin selection: largest-first until amount + fee
   * is covered. Fee is fee rate × estimated vsize; change returns to self.
   */
  createPayment(
    spendable: Utxo[],
    to: string,
    amount: number,
    feeRate: number,
    timestamp: number,
    opts: { exactInputs?: Utxo[] } = {},
  ): Transaction {
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('amount must be a positive number of sats');
    const pool = opts.exactInputs ?? spendable.slice().sort((a, b) => b.value - a.value);
    const chosen: Utxo[] = [];
    let total = 0;
    const vsizeFor = (ins: number, outs: number) => 10 + 148 * ins + 34 * outs;
    for (const u of pool) {
      chosen.push(u);
      total += u.value;
      if (!opts.exactInputs && total >= amount + Math.ceil(feeRate * vsizeFor(chosen.length, 2))) break;
    }
    let fee = Math.ceil(feeRate * vsizeFor(chosen.length, 2));
    if (total < amount + fee) {
      throw new InsufficientFunds(`insufficient funds: have ${total} sats, need ${amount + fee}`);
    }
    const outputs: TxOutput[] = [{ address: to, value: amount }];
    const change = total - amount - fee;
    const DUST = 546;
    if (change > DUST) outputs.push({ address: this.address, value: change });
    else fee += change; // dust change goes to the miner
    return createSignedTransaction(
      chosen.map((u) => ({ txid: u.txid, vout: u.vout })),
      outputs,
      this.key,
      timestamp,
    );
  }
}
