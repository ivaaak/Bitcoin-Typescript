import { isValidAddress } from './crypto';
import { ChainParams } from './params';
import { Transaction, computeTxId, isCoinbase, outpointKey, verifyInputScript, sumOutputs } from './transaction';
import { Utxo } from './utxo';

export class ValidationError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export type UtxoLookup = (txid: string, vout: number) => Utxo | undefined;

/**
 * Context-dependent validation of a non-coinbase transaction.
 * Returns the fee (inputs - outputs) in sats.
 */
export function validateTransaction(
  tx: Transaction,
  lookup: UtxoLookup,
  spendHeight: number,
  params: ChainParams,
): { fee: number; spent: Utxo[] } {
  if (isCoinbase(tx)) throw new ValidationError('coinbase', 'unexpected coinbase transaction');
  if (computeTxId(tx) !== tx.id) throw new ValidationError('bad-txid', 'txid does not match contents');
  if (tx.inputs.length === 0) throw new ValidationError('no-inputs', 'transaction has no inputs');
  if (tx.outputs.length === 0) throw new ValidationError('no-outputs', 'transaction has no outputs');

  for (const o of tx.outputs) {
    if (!Number.isSafeInteger(o.value) || o.value <= 0) throw new ValidationError('bad-amount', 'invalid output value');
    if (!isValidAddress(o.address)) throw new ValidationError('bad-address', `invalid address ${o.address}`);
  }

  const seen = new Set<string>();
  const spent: Utxo[] = [];
  let inValue = 0;
  for (const input of tx.inputs) {
    const key = outpointKey(input.txid, input.vout);
    if (seen.has(key)) throw new ValidationError('dup-input', 'transaction spends the same output twice');
    seen.add(key);
    const utxo = lookup(input.txid, input.vout);
    if (!utxo) throw new ValidationError('missing-input', `input ${key.slice(0, 12)}… is missing or already spent`);
    if (utxo.coinbase && utxo.height > 0 && spendHeight - utxo.height < params.coinbaseMaturity) {
      throw new ValidationError(
        'immature-coinbase',
        `coinbase output needs ${params.coinbaseMaturity} confirmations (has ${spendHeight - utxo.height})`,
      );
    }
    if (!verifyInputScript(tx, input, utxo.address)) {
      throw new ValidationError('bad-signature', 'signature or public key does not unlock the output');
    }
    inValue += utxo.value;
    spent.push(utxo);
  }

  const outValue = sumOutputs(tx);
  if (outValue > inValue) throw new ValidationError('overspend', 'outputs exceed inputs');
  return { fee: inValue - outValue, spent };
}
