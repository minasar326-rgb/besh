import { describe, expect, it } from 'vitest';
import { calculateCardDay, getCardBalanceBeforeDate } from '../src/lib/accounting.js';
import {
  FEED_SOURCE, MACHINE_KIND, chargeDrawerCents, drawerMachineMovements, isMachineCharge,
  isMachineFeed, machineProfitPeriods, machineTotals,
} from '../src/lib/machine.js';

const charge = (overrides = {}) => ({
  id: 'c1', cardId: 'machine-1', amountCents: 2250, date: '2026-12-14', time: '10:00',
  note: 'شحن', deletedAt: null, kind: MACHINE_KIND.charge, profitCents: 200, ...overrides,
});
const feed = (overrides = {}) => ({
  id: 'f1', cardId: 'machine-1', amountCents: 50000, date: '2026-12-14', time: '09:00',
  note: 'تغذية', deletedAt: null, kind: MACHINE_KIND.feed, source: FEED_SOURCE.drawer, ...overrides,
});

describe('machine totals', () => {
  const rows = [
    feed({ id: 'f1', amountCents: 50000 }),
    feed({ id: 'f2', amountCents: 20000, source: FEED_SOURCE.wallet }),
    charge({ id: 'c1', amountCents: 2250, profitCents: 200 }),
    charge({ id: 'c2', amountCents: 1000, profitCents: -50 }),
    { id: 'legacy', cardId: 'machine-1', amountCents: 3000, date: '2026-12-13', time: '10:00', note: 'سحب قديم', deletedAt: null },
    charge({ id: 'gone', amountCents: 999, deletedAt: '2026-12-14T00:00:00.000Z' }),
  ];

  it('adds feeds, subtracts charges and sums the profit including a negative one', () => {
    const totals = machineTotals({ cardTransactions: rows, cardId: 'machine-1' });
    expect(totals.fedInCents).toBe(70000);
    expect(totals.paidOutCents).toBe(6250);
    expect(totals.profitCents).toBe(150);
    expect(totals.chargeCount).toBe(3);
    expect(totals.feedCount).toBe(2);
  });

  it('treats a legacy withdrawal as a charge with no profit and no drawer effect', () => {
    const legacy = { id: 'legacy', cardId: 'machine-1', amountCents: 3000, date: '2026-12-13', time: '10:00', deletedAt: null };
    expect(isMachineCharge(legacy)).toBe(true);
    expect(isMachineFeed(legacy)).toBe(false);
    expect(chargeDrawerCents(legacy)).toBe(0);
    expect(chargeDrawerCents(charge({ profitCents: 200 }))).toBe(2450);
  });

  it('reports profit by day, last seven days and month', () => {
    const periods = machineProfitPeriods({
      cardTransactions: [
        charge({ id: 'today', date: '2026-12-14', profitCents: 200 }),
        charge({ id: 'yesterday', date: '2026-12-13', profitCents: 300 }),
        charge({ id: 'last-week', date: '2026-12-02', profitCents: 900 }),
      ],
      cardId: 'machine-1',
      date: '2026-12-14',
    });
    expect(periods.dayCents).toBe(200);
    expect(periods.weekCents).toBe(500);
    expect(periods.monthCents).toBe(1400);
  });
});

describe('machine balance in the card ledger', () => {
  it('keeps the machine balance as opening plus feeds minus charges', () => {
    const day = calculateCardDay({
      cardId: 'machine-1',
      date: '2026-12-14',
      openingBalanceCents: 10000,
      transactions: [feed({ amountCents: 50000 }), charge({ amountCents: 2250 })],
    });
    expect(day.fedInCents).toBe(50000);
    expect(day.paidOutCents).toBe(2250);
    expect(day.withdrawnCents).toBe(2250);
    expect(day.expectedBalanceCents).toBe(57750);
  });

  it('carries feeds into the next day balance', () => {
    const card = { id: 'machine-1', startDate: '2026-12-14', initialBalanceCents: 10000 };
    const balance = getCardBalanceBeforeDate({
      card,
      date: '2026-12-15',
      transactions: [feed({ amountCents: 50000 }), charge({ amountCents: 2250 })],
      closings: [],
      openings: [],
    });
    expect(balance).toBe(57750);
  });
});

describe('drawer movements from the machine', () => {
  it('adds the amount plus profit on a charge and subtracts a feed from the drawer', () => {
    const rows = drawerMachineMovements({
      cardTransactions: [
        charge({ id: 'c1', amountCents: 2250, profitCents: 200 }),
        feed({ id: 'f1', amountCents: 50000, source: FEED_SOURCE.drawer }),
        feed({ id: 'f2', amountCents: 20000, source: FEED_SOURCE.wallet }),
        feed({ id: 'f3', amountCents: 5000, source: FEED_SOURCE.outside }),
        { id: 'legacy', cardId: 'machine-1', amountCents: 3000, date: '2026-12-14', time: '10:00', deletedAt: null },
      ],
      date: '2026-12-14',
    });
    expect(rows.map((row) => row.amountCents).sort((left, right) => left - right)).toEqual([-50000, 2450]);
  });

  it('does not touch the drawer for a charge on another date', () => {
    expect(drawerMachineMovements({ cardTransactions: [charge({ date: '2026-12-13' })], date: '2026-12-14' })).toEqual([]);
  });
});

describe('no amount counted twice', () => {
  it('moves money between the wallet and the machine without changing the drawer or the total', () => {
    const walletOut = {
      id: 'w-out', type: 'out', walletId: 'w1', amountCents: 5000, date: '2026-12-14', time: '09:00', deletedAt: null,
    };
    const machineFeed = feed({ amountCents: 5000, source: FEED_SOURCE.wallet, linkedTransactionId: 'w-out' });
    const day = calculateCardDay({
      cardId: 'machine-1', date: '2026-12-14', openingBalanceCents: 0, transactions: [machineFeed],
    });
    expect(day.expectedBalanceCents).toBe(5000);
    expect(walletOut.amountCents).toBe(5000);
    expect(drawerMachineMovements({ cardTransactions: [machineFeed], date: '2026-12-14' })).toEqual([]);
    expect(drawerMachineMovements({ cardTransactions: [machineFeed], date: '2026-12-14' })
      .reduce((sum, row) => sum + row.amountCents, 0)).toBe(0);
  });
});
