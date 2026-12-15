import { describe, expect, it } from 'vitest';
import { PERIOD, dailySeries, homeSummary, periodRange, profitEvents, profitEventLabel, seriesTotals } from '../src/lib/home.js';

const money = (cents) => `${(cents / 100).toFixed(2)} ج.م`;

const tx = (overrides = {}) => ({
  id: overrides.id, type: overrides.type || 'in', walletId: 'w1', amountCents: 20000,
  date: '2026-12-14', time: '10:00', counterparty: 'مينا', deletedAt: null, ...overrides,
});
const delivery = (overrides = {}) => tx({
  id: overrides.id, clientKind: 'receive', receiptStatus: 'received',
  profitCents: 2000, handedOverCents: 18000, deliveredDate: '2026-12-14', deliveredTime: '12:00', ...overrides,
});
const charge = (overrides = {}) => ({
  id: overrides.id || 'c1', cardId: 'card1', kind: 'charge', amountCents: 2250, profitCents: 200,
  date: '2026-12-14', time: '09:00', deletedAt: null, ...overrides,
});

describe('period ranges', () => {
  it('covers the day, the last seven days, and the whole month', () => {
    expect(periodRange('2026-12-14', PERIOD.day)).toEqual({ from: '2026-12-14', to: '2026-12-14' });
    expect(periodRange('2026-12-14', PERIOD.week)).toEqual({ from: '2026-12-08', to: '2026-12-14' });
    expect(periodRange('2026-12-14', PERIOD.month)).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('handles a short month and a week crossing into the previous month', () => {
    expect(periodRange('2026-02-10', PERIOD.month)).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('2026-01-03', PERIOD.week)).toEqual({ from: '2025-12-28', to: '2026-01-03' });
  });
});

describe('home summary', () => {
  const transactions = [
    tx({ id: 'in-today', amountCents: 20000 }),
    tx({ id: 'in-old', amountCents: 50000, date: '2026-12-02' }),
    tx({ id: 'out-today', type: 'out', amountCents: 12000 }),
    tx({ id: 'move', type: 'transfer', amountCents: 70000, fromWalletId: 'w1', toWalletId: 'w2' }),
    delivery({ id: 'del-today', date: '2026-12-10', deliveredDate: '2026-12-14' }),
    delivery({ id: 'del-old', date: '2026-11-20', amountCents: 30000, deliveredDate: '2026-12-02', profitCents: 5000 }),
    tx({ id: 'pending-1', clientKind: 'receive', receiptStatus: 'pending', amountCents: 35000, date: '2026-12-11' }),
    tx({ id: 'cancelled', clientKind: 'receive', receiptStatus: 'pending', amountCents: 9000, date: '2026-12-09', deliveredDate: null, profitCents: 0 }),
  ];

  it('counts today only for the day filter', () => {
    const summary = homeSummary({ transactions, cardTransactions: [charge()], date: '2026-12-14', period: PERIOD.day });
    expect(summary.incomingCents).toBe(20000);
    expect(summary.outgoingCents).toBe(12000);
    expect(summary.deliveredCount).toBe(1);
    expect(summary.deliveredCents).toBe(20000);
    expect(summary.deliveryProfitCents).toBe(2000);
    expect(summary.machineProfitCents).toBe(200);
    expect(summary.profitCents).toBe(2200);
  });

  it('widens to the month and picks up older operations', () => {
    const summary = homeSummary({ transactions, cardTransactions: [charge()], date: '2026-12-14', period: PERIOD.month });
    expect(summary.incomingCents).toBe(134000);
    expect(summary.deliveredCount).toBe(2);
    expect(summary.deliveryProfitCents).toBe(7000);
  });

  it('never counts a cancelled delivery as delivered or as profit', () => {
    const summary = homeSummary({ transactions, cardTransactions: [], date: '2026-12-14', period: PERIOD.month });
    expect(summary.deliveries.map((item) => item.id)).not.toContain('cancelled');
    expect(summary.deliveryProfitCents).toBe(7000);
    expect(summary.pendingCount).toBe(2);
    expect(summary.pendingCents).toBe(44000);
  });

  it('keeps internal transfers out of income and gives income per wallet', () => {
    const summary = homeSummary({ transactions, cardTransactions: [], date: '2026-12-14', period: PERIOD.month });
    expect(summary.incomingByWallet.get('w1')).toBe(134000);
    expect(summary.incomingCents).toBe(134000);
  });

  it('passes the three balances through untouched', () => {
    const summary = homeSummary({
      transactions: [], cardTransactions: [], date: '2026-12-14', period: PERIOD.day,
      walletsTotalCents: 1234500, machineCents: 50000, drawerCents: 300000,
    });
    expect(summary.balances).toEqual({ walletsCents: 1234500, machineCents: 50000, drawerCents: 300000 });
  });
});

describe('profit events', () => {
  const wallets = [{ id: 'w1', name: 'فودافون كاش' }];

  it('lists deliveries and machine charges newest first with a readable line', () => {
    const events = profitEvents({
      transactions: [delivery({ id: 'd1', profitCents: 2000 }), delivery({ id: 'd2', deliveredDate: '2026-12-13', profitCents: 5000, counterparty: 'سيد' })],
      cardTransactions: [charge()],
      wallets,
    });
    expect(events.map((event) => event.kind)).toEqual(['delivery', 'machine', 'delivery']);
    expect(profitEventLabel(events[0], money)).toBe('كسبت 20.00 ج.م من تسليم 200.00 ج.م لـمينا (فودافون كاش)');
    expect(profitEventLabel(events[1], money)).toBe('كسبت 2.00 ج.م من شحن 22.50 ج.م من فوري');
  });

  it('leaves out a cancelled delivery and a charge with no profit', () => {
    const events = profitEvents({
      transactions: [delivery({ id: 'cancelled', receiptStatus: 'pending', deliveredDate: null, profitCents: 0 })],
      cardTransactions: [charge({ id: 'c2', profitCents: 0 })],
      wallets,
    });
    expect(events).toHaveLength(0);
  });
});

describe('daily series', () => {
  const transactions = [
    tx({ id: 'in-14', amountCents: 20000, date: '2026-12-14' }),
    tx({ id: 'in-13', amountCents: 50000, date: '2026-12-13' }),
    tx({ id: 'out-13', type: 'out', amountCents: 10000, date: '2026-12-13' }),
    delivery({ id: 'del-14', date: '2026-12-10', deliveredDate: '2026-12-14', profitCents: 2000 }),
    delivery({ id: 'del-13', date: '2026-12-09', deliveredDate: '2026-12-13', amountCents: 30000, profitCents: 5000 }),
    delivery({ id: 'cancelled', date: '2026-12-09', receiptStatus: 'pending', deliveredDate: null, profitCents: 0 }),
  ];
  const cardTransactions = [charge({ id: 'c14', profitCents: 200, date: '2026-12-14' }), charge({ id: 'c13', profitCents: 400, date: '2026-12-13' })];

  it('gives one row per day, oldest first, ending on the selected date', () => {
    const series = dailySeries({ transactions, cardTransactions, date: '2026-12-14', days: 3 });
    expect(series.map((row) => row.date)).toEqual(['2026-12-12', '2026-12-13', '2026-12-14']);
  });

  it('puts each figure on its own day and leaves cancelled deliveries out', () => {
    const series = dailySeries({ transactions, cardTransactions, date: '2026-12-14', days: 3 });
    const day14 = series.find((row) => row.date === '2026-12-14');
    const day13 = series.find((row) => row.date === '2026-12-13');
    expect(day14.incomingCents).toBe(20000);
    expect(day14.deliveredCount).toBe(1);
    expect(day14.deliveryProfitCents).toBe(2000);
    expect(day14.machineProfitCents).toBe(200);
    expect(day14.profitCents).toBe(2200);
    expect(day13.outgoingCents).toBe(10000);
    expect(day13.deliveryProfitCents).toBe(5000);
    expect(day13.profitCents).toBe(5400);
  });

  it('agrees with the home summary for the same day', () => {
    const series = dailySeries({ transactions, cardTransactions, date: '2026-12-14', days: 2 });
    const summary = homeSummary({ transactions, cardTransactions, date: '2026-12-14', period: PERIOD.day });
    expect(series[1].profitCents).toBe(summary.profitCents);
    expect(series[1].incomingCents).toBe(summary.incomingCents);
  });

  it('adds up exactly the days that are selected', () => {
    const series = dailySeries({ transactions, cardTransactions, date: '2026-12-14', days: 3 });
    expect(seriesTotals(series, ['2026-12-14'])).toMatchObject({ days: 1, profitCents: 2200, incomingCents: 20000 });
    expect(seriesTotals(series, ['2026-12-13', '2026-12-14'])).toMatchObject({ days: 2, profitCents: 7600, outgoingCents: 10000, deliveredCount: 2 });
    expect(seriesTotals(series, [])).toMatchObject({ days: 0, profitCents: 0 });
  });
});
