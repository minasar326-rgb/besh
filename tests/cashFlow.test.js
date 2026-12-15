import { describe, expect, it } from 'vitest';
import { PERIOD } from '../src/lib/home.js';
import { cashFlow, walletCashPositions } from '../src/lib/cashFlow.js';

const day = '2026-12-14';

const send = (overrides = {}) => ({
  id: overrides.id || 'send-1', type: 'out', walletId: 'w1', amountCents: 20000, profitCents: 2000,
  date: day, time: '10:00', counterparty: 'محمد', clientKind: 'send', deletedAt: null, ...overrides,
});
const delivered = (overrides = {}) => ({
  id: overrides.id || 'del-1', type: 'in', walletId: 'w1', amountCents: 20000, profitCents: 2000,
  handedOverCents: 18000, date: '2026-12-13', time: '09:00', counterparty: 'منى',
  clientKind: 'receive', receiptStatus: 'received', deliveredDate: day, deliveredTime: '12:00',
  deletedAt: null, ...overrides,
});
const pending = (overrides = {}) => ({
  id: overrides.id || 'pend-1', type: 'in', walletId: 'w1', amountCents: 35000,
  date: '2026-12-12', time: '09:00', counterparty: 'سامي',
  clientKind: 'receive', receiptStatus: 'pending', deletedAt: null, ...overrides,
});

describe('cash in and cash out', () => {
  const transactions = [send(), delivered(), pending()];

  it('counts cash in as the amount plus the profit the customer handed over', () => {
    const flow = cashFlow({ transactions, date: day, period: PERIOD.day });
    expect(flow.cashInCents).toBe(22000);
    expect(flow.cashIn[0].name).toBe('محمد');
  });

  it('counts cash out as the amount actually handed to the customer', () => {
    const flow = cashFlow({ transactions, date: day, period: PERIOD.day });
    expect(flow.cashOutCents).toBe(18000);
    expect(flow.cashOut[0].name).toBe('منى');
  });

  it('drops a cancelled delivery from cash out', () => {
    const flow = cashFlow({
      transactions: [delivered({ receiptStatus: 'pending', deliveredDate: null, profitCents: 0 })],
      date: day, period: PERIOD.day,
    });
    expect(flow.cashOutCents).toBe(0);
  });

  it('covers the week when the filter asks for it', () => {
    const flow = cashFlow({
      transactions: [send({ date: '2026-12-08' }), delivered({ deliveredDate: '2026-12-14' })],
      date: day, period: PERIOD.week,
    });
    expect(flow.cashInCents).toBe(22000);
    expect(flow.cashOutCents).toBe(18000);
    expect(flow.from).toBe('2026-12-08');
  });

  it('keeps yesterday out of today', () => {
    const flow = cashFlow({ transactions: [send({ date: '2026-12-13' })], date: day, period: PERIOD.day });
    expect(flow.cashInCents).toBe(0);
  });
});

describe('per-wallet cash position', () => {
  const wallets = [{ id: 'w1', name: 'فودافون' }, { id: 'w2', name: 'اتصالات' }];
  const transactions = [delivered(), pending(), delivered({ id: 'del-2', walletId: 'w2', amountCents: 10000, handedOverCents: 9000, profitCents: 1000 })];

  it('shows what each wallet holds, what is still owed to its customers, and what is left', () => {
    const rows = walletCashPositions({
      wallets, transactions, date: day, period: PERIOD.day,
      balanceOf: (wallet) => (wallet.id === 'w1' ? 100000 : 50000),
    });
    expect(rows[0]).toMatchObject({ id: 'w1', balanceCents: 100000, pendingCents: 35000, leftCents: 65000, deliveredCount: 1, deliveredCents: 18000 });
    expect(rows[1]).toMatchObject({ id: 'w2', balanceCents: 50000, pendingCents: 0, leftCents: 50000, deliveredCount: 1, deliveredCents: 9000 });
  });

  it('keeps a wallet with no movement at its balance', () => {
    const rows = walletCashPositions({ wallets: [{ id: 'w3', name: 'بنك' }], transactions: [], date: day, period: PERIOD.day, balanceOf: () => 4200 });
    expect(rows[0]).toMatchObject({ balanceCents: 4200, pendingCents: 0, leftCents: 4200, deliveredCount: 0 });
  });
});
