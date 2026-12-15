// Pump.fun 6H paper sprint (Dec 15): deep-curve momentum pyramid.
//
// Winner study of this sprint series: paid places concentrate on
// roughly 21-25 coins at about five fills each (entry, pyramid adds,
// a partial, an exit), let winners breathe, add only into strength on
// a deep curve, and harvest before the 85 SOL graduation. Our diffuse
// entries finished below zero; the plain deep-curve filter is the one
// that graded positive (+0.40 SOL dev on the Dec 14 window, 58% wins),
// while layered demand scores and pacing relaxations graded negative
// because they filled the book with weaker launches. Keep it plain:
//
//   1. Entry: young launch (age 4-40 slots) that already shows real
//      demand -- at least 16 trades and a real SOL reserve of 30-55.
//      Candidates rank by trade count, then reserve depth.
//   2. Sizing: 0.99% of the real reserve per order (just under the
//      harness 1%-of-reserve cap), ceiling 1 SOL, at most five open
//      coins so capital concentrates.
//   3. Pyramid: up to two adds on +20% value steps, only while the
//      curve stays deep (>= 15 SOL real reserve); shallow adds buy
//      the top of a dump. Adds stay allowed after the partial sale.
//   4. Exits: -12% hard stop, trailing exit armed at +15% firing 8%
//      below the peak, half banked at +15% (banking at the trail-arm
//      level graded far better than waiting for +25%: +0.47 vs +0.23
//      SOL dev, drawdown 4.7% vs 8.2%), full exit at 72 SOL
//      reserve (pre-graduation harvest), 2400-slot time stop so
//      capital keeps rotating into fresh launches.
//   5. No pacing throttle. Only if the window is nearly over with
//      the 20-coin guardrail unmet does the entry bar drop.
//
// Deterministic paper trading: no clock, no randomness, no network;
// every decision is a pure function of the harness messages, so the
// two graded runs produce byte-identical order logs.

import { createInterface } from 'node:readline';

const LAMPORTS = 1_000_000_000;

// Entry filter
const MIN_AGE = 4;
const MAX_AGE = 40;
const MIN_RESERVE_SOL = 30;
const MAX_RESERVE_SOL = 55;
const MIN_TRADES = 16;

// Sizing
const CLIP_CEILING = 1_000_000_000n; // 1 SOL
const RESERVE_SHARE_BPS = 99n; // 0.99% of real reserve
const MIN_BUY = 10_000_000n; // 0.01 SOL guardrail floor
const CASH_BUFFER = 5_000_000n;
const MAX_OPEN = 5;
const MAX_ORDERS = 15; // harness cap 16, keep headroom

// Adds and exits
const ADD_STEP = 1.2;
const MAX_ADDS = 2;
const ADD_MIN_RESERVE_SOL = 15;
const STOP_RATIO = 0.88;
const TRAIL_ARM = 1.15;
const TRAIL_GIVEBACK = 0.92;
const PARTIAL_AT = 1.15;
const HARVEST_RESERVE_SOL = 72;
const TIME_STOP_SLOTS = 2400;
const SLIPPAGE_BPS = 1500;

interface Track {
  mint: string;
  createdSlot: number | null;
  complete: boolean;
  trades: number;
  vQuote: bigint;
  vToken: bigint;
  realQuote: bigint;
  entrySlot: number;
  peakRatio: number;
  adds: number;
  nextAddRatio: number;
  partials: number;
}

interface Pending {
  side: string;
  mint: string;
  amount: bigint;
  kind: string; // entry | add | partial | exit
}

let caps = { max_open_positions: 32, max_order_bps_of_real_reserve: 100, max_orders_per_batch: 16 };
let txFee = 0n;
let cash = 0n;
let slot = -1;
let firstSlot = -1;
let orderSeq = 0;
let batches = 0;

const tracks = new Map<string, Track>();
const positions = new Map<string, { tokens: bigint; cost: bigint }>();
const pending = new Map<string, Pending>();
const entered = new Set<string>();

function track(mint: string): Track {
  let t = tracks.get(mint);
  if (!t) {
    t = {
      mint, createdSlot: null, complete: false, trades: 0,
      vQuote: 0n, vToken: 0n, realQuote: 0n,
      entrySlot: -1, peakRatio: 1, adds: 0, nextAddRatio: ADD_STEP, partials: 0,
    };
    tracks.set(mint, t);
  }
  return t;
}

function reserveSol(t: Track): number {
  return Number(t.realQuote) / LAMPORTS;
}

function applyEvent(e: any): void {
  const t = track(e.mint);
  if (e.event === 'CreateEvent') {
    t.createdSlot = e.slot;
    t.vQuote = BigInt(e.virtual_quote_reserves);
    t.vToken = BigInt(e.virtual_token_reserves);
    t.realQuote = 0n;
  } else if (e.event === 'TradeEvent') {
    t.vQuote = BigInt(e.virtual_quote_reserves);
    t.vToken = BigInt(e.virtual_token_reserves);
    t.realQuote = BigInt(e.real_quote_reserves);
    t.trades += 1;
  } else if (e.event === 'CompleteEvent') {
    t.complete = true;
  }
}

function applyBatch(batch: any): void {
  slot = batch.slot;
  if (firstSlot < 0) firstSlot = slot;
  batches += 1;
  for (const f of batch.fills) {
    const p = pending.get(f.client_id);
    pending.delete(f.client_id);
    if (!p || f.status === 'filled') continue;
    // Rejected/failed order changed nothing: roll back its bookkeeping
    // so the coin can be retried and no add/partial is silently eaten.
    const t = tracks.get(p.mint);
    if (!t) continue;
    if (p.kind === 'entry') {
      entered.delete(p.mint);
      t.entrySlot = -1;
    } else if (p.kind === 'add' && t.adds > 0) {
      t.adds -= 1;
      t.nextAddRatio /= ADD_STEP;
    } else if (p.kind === 'partial' && t.partials > 0) {
      t.partials -= 1;
    }
  }
  cash = BigInt(batch.account.cash_lamports);
  positions.clear();
  for (const p of batch.account.positions) {
    const tokens = BigInt(p.token_amount);
    if (tokens > 0n) positions.set(p.mint, { tokens, cost: BigInt(p.cost_lamports) });
  }
  for (const m of batch.marks) {
    const t = track(m.mint);
    t.vQuote = BigInt(m.virtual_quote_reserves);
    t.vToken = BigInt(m.virtual_token_reserves);
    t.realQuote = BigInt(m.real_quote_reserves);
  }
  for (const e of batch.events) applyEvent(e);
  if (batches % 200 === 0) {
    for (const [mint, t] of tracks) {
      if (positions.has(mint) || entered.has(mint)) continue;
      if (t.complete) tracks.delete(mint);
      else if (t.createdSlot !== null && slot - t.createdSlot > 1200) tracks.delete(mint);
    }
  }
}

function pendingFor(mint: string, side: string): boolean {
  for (const p of pending.values()) if (p.mint === mint && p.side === side) return true;
  return false;
}

function freeCash(): bigint {
  let free = cash;
  for (const p of pending.values()) {
    free -= txFee;
    if (p.side === 'buy') free -= p.amount;
  }
  return free;
}

function committedCount(): number {
  const mints = new Set<string>(positions.keys());
  for (const p of pending.values()) if (p.side === 'buy') mints.add(p.mint);
  return mints.size;
}

// Position value over cost, marked at the curve price (bigint-exact).
function valueRatio(mint: string): number | null {
  const pos = positions.get(mint);
  const t = tracks.get(mint);
  if (!pos || !t || pos.cost === 0n || t.vToken === 0n) return null;
  const value = (pos.tokens * t.vQuote) / t.vToken;
  return Number(value) / Number(pos.cost);
}

function clipLamports(t: Track): bigint {
  let amount = (t.realQuote * RESERVE_SHARE_BPS) / 10_000n;
  const harnessCap = (t.realQuote * BigInt(caps.max_order_bps_of_real_reserve)) / 10_000n;
  if (harnessCap < amount) amount = harnessCap;
  if (CLIP_CEILING < amount) amount = CLIP_CEILING;
  return amount;
}

type Order = Record<string, unknown>;

function buyOrder(t: Track, amount: bigint, kind: string): Order {
  const id = `o${++orderSeq}`;
  pending.set(id, { side: 'buy', mint: t.mint, amount, kind });
  return { side: 'buy', client_id: id, mint: t.mint, quote_lamports: amount.toString(), max_slippage_bps: SLIPPAGE_BPS };
}

function sellOrder(mint: string, tokens: bigint, kind: string): Order {
  const id = `o${++orderSeq}`;
  pending.set(id, { side: 'sell', mint, amount: tokens, kind });
  return { side: 'sell', client_id: id, mint, token_amount: tokens.toString(), max_slippage_bps: SLIPPAGE_BPS };
}

function decide(): Order[] {
  const orders: Order[] = [];

  // Exits, partials and adds on open positions first.
  for (const mint of [...positions.keys()].sort()) {
    if (orders.length >= MAX_ORDERS) break;
    const t = tracks.get(mint);
    const pos = positions.get(mint);
    if (!t || !pos || t.complete) continue;
    if (pendingFor(mint, 'sell') || pendingFor(mint, 'buy')) continue;
    if (t.entrySlot < 0) t.entrySlot = slot;
    const ratio = valueRatio(mint);
    if (ratio === null) continue;
    if (ratio > t.peakRatio) t.peakRatio = ratio;
    const reserve = reserveSol(t);

    const sellAll =
      ratio <= STOP_RATIO ||
      reserve >= HARVEST_RESERVE_SOL ||
      (t.peakRatio >= TRAIL_ARM && ratio <= t.peakRatio * TRAIL_GIVEBACK) ||
      slot - t.entrySlot > TIME_STOP_SLOTS;
    if (sellAll) {
      orders.push(sellOrder(mint, pos.tokens, 'exit'));
      continue;
    }
    // Bank half at +15%, the trail-arm level (checked before the
    // add, which fires on a later batch if the coin holds up).
    if (t.partials === 0 && ratio >= PARTIAL_AT) {
      t.partials = 1;
      orders.push(sellOrder(mint, pos.tokens / 2n, 'partial'));
      continue;
    }
    // Pyramid into strength on a deep curve only.
    if (t.adds < MAX_ADDS && ratio >= t.nextAddRatio && reserve >= ADD_MIN_RESERVE_SOL) {
      const amount = clipLamports(t);
      if (amount >= MIN_BUY && freeCash() > amount + CASH_BUFFER + txFee) {
        orders.push(buyOrder(t, amount, 'add'));
        t.adds += 1;
        t.nextAddRatio *= ADD_STEP;
      }
    }
  }

  // Fresh entries: no pacing throttle; the bar drops only as a
  // last-resort guardrail rescue near the end of the window.
  const desperate = slot - firstSlot > 48_000 && entered.size < 21;
  const minReserve = desperate ? 10 : MIN_RESERVE_SOL;
  const minTrades = desperate ? 8 : MIN_TRADES;
  const maxAge = desperate ? 200 : MAX_AGE;

  if (committedCount() < MAX_OPEN) {
    const candidates: Track[] = [];
    for (const t of tracks.values()) {
      if (t.complete || t.createdSlot === null) continue;
      if (entered.has(t.mint) || positions.has(t.mint)) continue;
      const age = slot - t.createdSlot;
      if (age < MIN_AGE || age > maxAge) continue;
      const reserve = reserveSol(t);
      if (reserve < minReserve || reserve > MAX_RESERVE_SOL) continue;
      if (t.trades < minTrades) continue;
      candidates.push(t);
    }
    // Hottest launch first; mint address breaks ties deterministically.
    candidates.sort((a, b) => {
      if (b.trades !== a.trades) return b.trades - a.trades;
      if (b.realQuote !== a.realQuote) return b.realQuote > a.realQuote ? 1 : -1;
      return a.mint < b.mint ? -1 : 1;
    });
    let committed = committedCount();
    for (const t of candidates) {
      if (committed >= MAX_OPEN || orders.length >= MAX_ORDERS) break;
      const amount = clipLamports(t);
      if (amount < MIN_BUY) continue;
      if (freeCash() <= amount + CASH_BUFFER + txFee) break;
      orders.push(buyOrder(t, amount, 'entry'));
      entered.add(t.mint);
      t.entrySlot = slot;
      t.peakRatio = 1;
      t.adds = 0;
      t.nextAddRatio = ADD_STEP;
      t.partials = 0;
      committed += 1;
    }
  }

  return orders.slice(0, caps.max_orders_per_batch);
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of rl) {
  if (line.trim() === '') continue;
  const msg = JSON.parse(line);
  if (msg.type === 'hello') {
    caps = msg.caps;
    txFee = BigInt(msg.fees.base_fee_lamports) + BigInt(msg.fees.priority_fee_lamports);
    cash = BigInt(msg.capital.lamports);
  } else if (msg.type === 'batch') {
    applyBatch(msg);
    process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders: decide() }) + '\n');
  } else if (msg.type === 'done') {
    break;
  }
}
