[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Donnyp21/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/rank.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815) [![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/Donnyp21/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/reward.svg)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
# Pump.fun 6H Paper Sprint (Dec 15) — deep-curve momentum pyramid

[![make.fun](https://img.shields.io/badge/make.fun-entry-blue)](https://make.fun/c/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
![license](https://img.shields.io/badge/license-MIT-green)
![node](https://img.shields.io/badge/node-22-green)

Deterministic paper-trading bot for the make.fun `pumpfun-replay`
template (10 SOL paper capital, ranked by net PnL after fees).

Strategy, from winner study of this sprint series (paid places
concentrate on ~21-25 coins, pyramid into winners, harvest before
graduation; diffuse entries bleed fees):

- **Entry:** young launches (age 4-40 slots) with proven demand —
  at least 16 trades and 30-55 SOL real reserve. Hottest first.
- **Sizing:** 0.99% of real reserve per order (under the 1% harness
  cap), ceiling 1 SOL, at most five open coins.
- **Pyramid:** up to two adds on +20% value steps, only while the
  curve stays deep (≥15 SOL real reserve).
- **Exits:** −12% hard stop; half banked at +15%; trailing exit armed
  at +15% firing 8% below peak; full exit at 72 SOL reserve
  (pre-graduation harvest); 2400-slot time stop.
- **Guardrail rescue:** the entry bar drops only if the window is
  nearly over with the 20-coin minimum unmet.

Local dev grade (kit `grade-local --driver process`): **+0.576 SOL**
net PnL, 137 fills / 48 coins, 52% win rate, 4.6% max drawdown,
guardrails met, still positive at 2x fees (+0.096 SOL). Hold-cash
baseline is 0. No clock, randomness or network — the two graded runs
are byte-identical.
