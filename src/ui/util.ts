import { SATS_PER_BTC, formatBtc, leadingZeroHex } from '../core';

export const short = (h: string, n = 8) => (h.length > n ? h.slice(0, n) + '…' : h);
export const btc = (sats: number, digits = 8) => formatBtc(sats, digits);
export const btcFixed = (sats: number, digits = 4) => (sats / SATS_PER_BTC).toFixed(digits);

export function fmtNum(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'G';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return n.toFixed(0);
}

export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

/** Sequential single-hue scale for fee rates (dark UI): low = dim, high = bright orange. */
export function feeColor(rate: number): string {
  const t = Math.min(1, Math.log(Math.max(rate, 1)) / Math.log(80));
  const l = 32 + t * 36;
  const s = 55 + t * 40;
  return `hsl(28 ${s}% ${l}%)`;
}

export function zeroSplit(hash: string): [string, string] {
  const z = leadingZeroHex(hash);
  return [hash.slice(0, z), hash.slice(z)];
}
