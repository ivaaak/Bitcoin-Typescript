export const SATS_PER_BTC = 100_000_000;

export interface ChainParams {
  /** Target seconds between blocks (Bitcoin: 600). */
  targetBlockTimeMs: number;
  /** Blocks between difficulty retargets (Bitcoin: 2016). */
  retargetInterval: number;
  /** Blocks between subsidy halvings (Bitcoin: 210 000). */
  halvingInterval: number;
  /** Initial block subsidy in sats (Bitcoin: 50 BTC). */
  initialSubsidy: number;
  /** Max block weight in virtual bytes (Bitcoin: ~1 000 000 vB). */
  maxBlockVsize: number;
  /** Confirmations before a coinbase output may be spent (Bitcoin: 100). */
  coinbaseMaturity: number;
  /** Minimum fee rate for mempool acceptance, sat/vB. */
  minRelayFeeRate: number;
  /** Initial PoW target as a 256-bit integer. */
  initialTarget: bigint;
  /** Easiest allowed target. */
  powLimit: bigint;
}

/** Build params tuned so the genesis difficulty matches an expected hash rate. */
export function makeParams(overrides: Partial<ChainParams> & { expectedHashRate?: number } = {}): ChainParams {
  const targetBlockTimeMs = overrides.targetBlockTimeMs ?? 10_000;
  const expectedHashRate = overrides.expectedHashRate ?? 20_000;
  const expectedHashes = BigInt(Math.max(1, Math.round((expectedHashRate * targetBlockTimeMs) / 1000)));
  const powLimit = (1n << 252n) - 1n; // at least one leading zero hex digit
  let initialTarget = (1n << 256n) / expectedHashes - 1n;
  if (initialTarget > powLimit) initialTarget = powLimit;
  const { expectedHashRate: _ignored, ...rest } = overrides;
  void _ignored;
  return {
    targetBlockTimeMs,
    retargetInterval: 10,
    halvingInterval: 50,
    initialSubsidy: 50 * SATS_PER_BTC,
    maxBlockVsize: 4_000,
    coinbaseMaturity: 5,
    minRelayFeeRate: 1,
    powLimit,
    ...rest,
    initialTarget: overrides.initialTarget ?? initialTarget,
  };
}

export function blockSubsidy(height: number, params: ChainParams): number {
  const halvings = Math.floor(height / params.halvingInterval);
  if (halvings >= 64) return 0;
  return Math.floor(params.initialSubsidy / 2 ** halvings);
}

export function formatBtc(sats: number, digits = 8): string {
  const s = (sats / SATS_PER_BTC).toFixed(digits);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}
