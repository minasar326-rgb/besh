import { describe, expect, it } from 'vitest';
import {
  DEBT_ACCOUNT_ID, DEBT_PAYMENT_ACCOUNT_ID, customerStatement, customerSummary,
  debtState, drawerDebtPayments, openDebts, totalOwedCents,
} from '../src/lib/debts.js';

const debt = (overrides = {}) => ({
  id: overrides.id || 'debt-1',
  walletId: DEBT_ACCOUNT_ID,
  customer: 'منى',
  amountCents: 50000,
  source: 'sale',
  date: '2026-12-14',
  time: '10:00',
  actualBalanceCents: 0,
  deletedAt: null,
  ...overrides,
});

const pay = (overrides = {}) => ({
  id: overrides.id || 'pay-1',
  walletId: DEBT_PAYMENT_ACCOUNT_ID,
  debtId: 'debt-1',
  customer: 'منى',
  amountCents: 20000,
  method: 'cash',
  date: '2026-12-15',
  time: '11:00',
  actualBalanceCents: 0,
  deletedAt: null,
  ...overrides,
});

describe('debt state', () => {
  it('opens at the full amount, recalculates after a partial payment, and closes at zero', () => {
    const one = debt();
    expect(debtState(one, []).openCents).toBe(50000);

    const partial = pay({ amountCents: 20000 });
    const afterPartial = debtState(one, [partial]);
    expect(afterPartial.paidCents).toBe(20000);
    expect(afterPartial.openCents).toBe(30000);
    expect(afterPartial.closed).toBe(false);

    const rest = pay({ id: 'pay-2', amountCents: 30000 });
    const afterFull = debtState(one, [partial, rest]);
    expect(afterFull.openCents).toBe(0);
    expect(afterFull.closed).toBe(true);
  });

  it('never shows a negative remainder when the customer overpays', () => {
    const state = debtState(debt({ amountCents: 10000 }), [pay({ amountCents: 12000 })]);
    expect(state.openCents).toBe(0);
    expect(state.overPaidCents).toBe(2000);
  });

  it('ignores cancelled payments', () => {
    const state = debtState(debt(), [pay({ amountCents: 50000, deletedAt: '2026-12-15T12:00:00Z' })]);
    expect(state.openCents).toBe(50000);
  });
});

describe('customer totals', () => {
  const debts = [
    debt({ id: 'd1', customer: 'منى', amountCents: 50000 }),
    debt({ id: 'd2', customer: 'منى', amountCents: 20000, date: '2026-12-13' }),
    debt({ id: 'd3', customer: 'أحمد', amountCents: 15000 }),
    debt({ id: 'd4', customer: 'أحمد', amountCents: 5000, deletedAt: '2026-12-14T12:00:00Z' }),
  ];
  const payments = [
    pay({ id: 'p1', debtId: 'd1', amountCents: 30000 }),
    pay({ id: 'p2', debtId: 'd3', amountCents: 15000, date: '2026-12-16' }),
  ];

  it('totals what is still owed per customer and overall', () => {
    const rows = customerSummary({ debts, payments });
    expect(rows).toEqual([
      { customer: 'منى', amountCents: 70000, paidCents: 30000, owedCents: 40000, count: 2, openCount: 2 },
      { customer: 'أحمد', amountCents: 15000, paidCents: 15000, owedCents: 0, count: 1, openCount: 0 },
    ]);
    expect(totalOwedCents({ debts, payments })).toBe(40000);
    expect(openDebts({ debts, payments }).map((row) => row.debt.id)).toEqual(['d1', 'd2']);
  });

  it('leaves closed debts out of the owed total', () => {
    expect(totalOwedCents({ debts: [debt({ id: 'only' })], payments: [pay({ debtId: 'only', amountCents: 50000 })] })).toBe(0);
  });
});

describe('customer statement', () => {
  it('runs a balance through charges and payments in date order', () => {
    const statement = customerStatement({
      customer: 'منى',
      debts: [debt({ id: 'd1', amountCents: 50000, date: '2026-12-10' }), debt({ id: 'd2', amountCents: 20000, date: '2026-12-14' })],
      payments: [pay({ id: 'p1', debtId: 'd1', amountCents: 30000, date: '2026-12-12' })],
    });
    expect(statement.rows.map((row) => [row.kind, row.amountCents, row.balanceCents])).toEqual([
      ['charge', 50000, 50000],
      ['payment', 30000, 20000],
      ['charge', 20000, 40000],
    ]);
    expect(statement.owedCents).toBe(40000);
    expect(statement.amountCents).toBe(70000);
    expect(statement.paidCents).toBe(30000);
  });
});

describe('drawer effect of a payment', () => {
  it('adds cash payments to the drawer on the day they were paid', () => {
    const rows = drawerDebtPayments({
      payments: [
        pay({ id: 'cash-1', amountCents: 20000, date: '2026-12-15', method: 'cash' }),
        pay({ id: 'wallet-1', amountCents: 9000, date: '2026-12-15', method: 'wallet' }),
        pay({ id: 'cash-2', amountCents: 5000, date: '2026-12-16', method: 'cash' }),
      ],
      date: '2026-12-15',
    });
    expect(rows).toEqual([{ id: 'debtpay-cash-1', kind: 'debtpay', label: 'سداد من منى', amountCents: 20000 }]);
  });
});
