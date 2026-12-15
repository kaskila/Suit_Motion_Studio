# 0016 · Manual credits for the pilot

- **Status:** Accepted
- **Date:** 2026-12-15
- **Phase:** 3, 5

## Decision
During the pilot, the admin adds credits by hand after a cash, bank or mobile money transfer. Flutterwave comes in Phase 5.

## Why
Revenue can start without any payment code.

## How it was implemented
Phase 0 built the `adjust` and `pilot_grant` ledger entries that the admin panel will call. See [0011](0011-credit-ledger-locking.md).
