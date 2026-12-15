import { describe, expect, it } from 'vitest';
import {
  SALE_ACCOUNT_ID, SALE_PAYMENT, creditProfitAllocation, saleProfitEvents, saleRecords, salesSummary,
} from '../src/lib/sales.js';

const day = '2026-12-14';

const sale = (overrides = {}) => ({
  id: overrides.id || 'sale-1',
  walletId: SALE_ACCOUNT_ID,
  date: day,
  time: '10:00',
  actualBalanceCents: 0,
  deletedAt: null,
  item: 'كارت شحن',
  amountCents: 20000,
  profitCents: 2000,
  paymentKind: SALE_PAYMENT.cash,
  customer: '',
  ...overrides,
});

const payment = (overrides = {}) => ({
  id: overrides.id || 'pay-1',
  walletId: '__debtpay__',
  debtId: 'debt-1',
  customer: 'منى',
  amountCents: 10000,
  method: 'cash',
  date: day,
  time: '12:00',
  actualBalanceCents: 0,
  deletedAt: null,
  ...overrides,
});

describe('sales log', () => {
  it('lists live sales newest first and hides cancelled and archived ones', () => {
    const rows = saleRecords([
      sale({ id: 'old', date: '2026-12-10' }),
      sale({ id: 'new', date: '2026-12-15' }),
      sale({ id: 'cancelled', deletedAt: '2026-12-15T10:00:00Z' }),
      sale({ id: 'archived', archivedAt: '2026-12-15T10:00:00Z' }),
    ]);
    expect(rows.map((row) => row.id)).toEqual(['new', 'old']);
  });
});

describe('cash sale', () => {
  const sales = [sale({ id: 'cash-1', amountCents: 20000, profitCents: 2000 })];

  it('counts the whole amount, the profit, and the cash on the sale day', () => {
    const summary = salesSummary({ sales, payments: [], from: day, to: day });
    expect(summary.count).toBe(1);
    expect(summary.totalCents).toBe(20000);
    expect(summary.profitCents).toBe(2000);
    expect(summary.cashFromSalesCents).toBe(20000);
    expect(summary.creditSalesCents).toBe(0);
  });

  it('stays out of the next day', () => {
    const summary = salesSummary({ sales, payments: [], from: '2026-12-15', to: '2026-12-15' });
    expect(summary.totalCents).toBe(0);
    expect(summary.profitCents).toBe(0);
  });
});

describe('credit sale and its payments', () => {
  const credit = sale({
    id: 'credit-1', amountCents: 50000, profitCents: 5000,
    paymentKind: SALE_PAYMENT.credit, customer: 'منى', debtId: 'debt-1',
  });

  it('counts the sale total on its day but no profit until money arrives', () => {
    const summary = salesSummary({ sales: [credit], payments: [], from: day, to: day });
    expect(summary.totalCents).toBe(50000);
    expect(summary.creditSalesCents).toBe(50000);
    expect(summary.cashSalesCents).toBe(0);
    expect(summary.profitCents).toBe(0);
  });

  it('recognises profit proportionally as the customer pays', () => {
    const first = payment({ id: 'p1', amountCents: 20000, date: '2026-12-15' });
    let summary = salesSummary({ sales: [credit], payments: [first], from: '2026-12-15', to: '2026-12-15' });
    expect(summary.profitCents).toBe(2000);
    expect(summary.cashCollectedCents).toBe(20000);
    expect(summary.cashFromSalesCents).toBe(20000);

    const second = payment({ id: 'p2', amountCents: 30000, date: '2026-12-16' });
    summary = salesSummary({ sales: [credit], payments: [first, second], from: '2026-12-16', to: '2026-12-16' });
    expect(summary.profitCents).toBe(3000);
    expect(salesSummary({ sales: [credit], payments: [first, second], from: day, to: '2026-12-16' }).profitCents).toBe(5000);
  });

  it('allocates the exact profit with no rounding drift', () => {
    const third = sale({ id: 'credit-2', amountCents: 30000, profitCents: 1000, paymentKind: SALE_PAYMENT.credit, debtId: 'debt-2' });
    const payments = [
      payment({ id: 'a', debtId: 'debt-2', amountCents: 10000 }),
      payment({ id: 'b', debtId: 'debt-2', amountCents: 10000 }),
      payment({ id: 'c', debtId: 'debt-2', amountCents: 10000 }),
    ];
    const rows = creditProfitAllocation({ sale: third, payments });
    expect(rows.map((row) => row.profitCents)).toEqual([333, 334, 333]);
    expect(rows.reduce((sum, row) => sum + row.profitCents, 0)).toBe(1000);
  });

  it('ignores payments that belong to a debt from a delivery, not a sale', () => {
    const summary = salesSummary({
      sales: [credit],
      payments: [payment({ id: 'other', debtId: 'debt-delivery', amountCents: 90000 })],
      from: day, to: day,
    });
    expect(summary.cashCollectedCents).toBe(0);
    expect(summary.profitCents).toBe(0);
  });

  it('builds profit events for cash sales and for collections', () => {
    const events = saleProfitEvents({
      sales: [sale({ id: 'cash-2' }), credit],
      payments: [payment({ id: 'p1', amountCents: 25000 })],
    });
    const kinds = events.map((event) => event.kind).sort();
    expect(kinds).toEqual(['collection', 'sale']);
    expect(events.find((event) => event.kind === 'collection').profitCents).toBe(2500);
  });

  it('hides cancelled sales and their payments from the numbers', () => {
    const cancelled = sale({ id: 'credit-3', amountCents: 40000, profitCents: 4000, paymentKind: SALE_PAYMENT.credit, debtId: 'debt-3', deletedAt: '2026-12-14T20:00:00Z' });
    const summary = salesSummary({ sales: [cancelled], payments: [payment({ id: 'x', debtId: 'debt-3', amountCents: 40000 })], from: day, to: day });
    expect(summary.totalCents).toBe(0);
    expect(summary.profitCents).toBe(0);
  });
});

describe('sales range', () => {
  it('sums a custom range across days', () => {
    const sales = [
      sale({ id: 's1', date: '2026-12-01', amountCents: 10000, profitCents: 1000 }),
      sale({ id: 's2', date: '2026-12-05', amountCents: 25000, profitCents: 2500 }),
      sale({ id: 's3', date: '2026-12-20', amountCents: 7000, profitCents: 700 }),
    ];
    const summary = salesSummary({ sales, payments: [], from: '2026-12-01', to: '2026-12-10' });
    expect(summary.totalCents).toBe(35000);
    expect(summary.profitCents).toBe(3500);
    expect(summary.count).toBe(2);
  });
});
