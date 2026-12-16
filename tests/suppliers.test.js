import { describe, expect, it } from 'vitest';
import {
  allocateSupply, buildSupplyTransactions, isSupply, supplierIdOf, supplierSummary, supplyRows,
} from '../src/lib/suppliers.js';

const supply = (over = {}) => ({
  id: 't1',
  type: 'in',
  source: 'supplier',
  supplierName: 'أحمد المورد',
  supplierId: supplierIdOf('أحمد المورد'),
  walletId: 'w1',
  amountCents: 100000,
  profitCents: 0,
  date: '2026-12-16',
  time: '10:00',
  ...over,
});

describe('supplier supply transactions', () => {
  it('recognises a supply and ignores client transfers and deletions', () => {
    expect(isSupply(supply())).toBe(true);
    expect(isSupply(supply({ source: 'client' }))).toBe(false);
    expect(isSupply(supply({ clientKind: 'send' }))).toBe(false);
    expect(isSupply(supply({ deletedAt: '2026-12-16' }))).toBe(false);
    expect(isSupply(supply({ type: 'out' }))).toBe(false);
  });

  it('splits one supply across wallets without changing the total', () => {
    const rows = buildSupplyTransactions({
      supplierName: 'أحمد المورد',
      amountCents: 100000,
      allocations: [{ walletId: 'w1', amountCents: 60000 }, { walletId: 'w2', amountCents: 40000 }],
      date: '2026-12-16',
      time: '10:00',
      profitCents: 5000,
    });
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(100000);
    expect(rows.every((row) => row.type === 'in' && row.source === 'supplier')).toBe(true);
    expect(rows.every((row) => row.date === '2026-12-16')).toBe(true);
    expect(new Set(rows.map((row) => row.supplyGroupId)).size).toBe(1);
    // profit is recorded once per operation, never per allocation
    expect(rows.reduce((sum, row) => sum + row.profitCents, 0)).toBe(5000);
  });

  it('refuses an allocation that does not add up to the amount', () => {
    expect(() => allocateSupply({ amountCents: 100000, allocations: [{ walletId: 'w1', amountCents: 90000 }] }))
      .toThrow();
    expect(() => allocateSupply({ amountCents: 100000, allocations: [] })).toThrow();
    expect(() => allocateSupply({ amountCents: 0, allocations: [{ walletId: 'w1', amountCents: 0 }] })).toThrow();
    expect(() => allocateSupply({
      amountCents: 100000,
      allocations: [{ walletId: 'w1', amountCents: 100000 }, { walletId: 'w2', amountCents: 1 }],
    })).toThrow();
  });

  it('refuses a profit larger than the supply', () => {
    expect(() => buildSupplyTransactions({
      supplierName: 'أحمد', amountCents: 1000, allocations: [{ walletId: 'w1', amountCents: 1000 }],
      date: '2026-12-16', profitCents: 1000,
    })).toThrow();
  });

  it('needs a supplier name and a date', () => {
    expect(() => buildSupplyTransactions({
      supplierName: '  ', amountCents: 1000, allocations: [{ walletId: 'w1', amountCents: 1000 }], date: '2026-12-16',
    })).toThrow();
    expect(() => buildSupplyTransactions({
      supplierName: 'أحمد', amountCents: 1000, allocations: [{ walletId: 'w1', amountCents: 1000 }], date: '',
    })).toThrow();
  });
});

describe('supplier summary', () => {
  const wallets = [
    { id: 'w1', name: 'فودافون', balanceCents: 70000 },
    { id: 'w2', name: 'اتصالات', balanceCents: 30000 },
  ];

  it('totals each supplier and reports the money sitting in their wallets', () => {
    const transactions = [
      supply({ id: 'a', walletId: 'w1', amountCents: 60000, profitCents: 5000 }),
      supply({ id: 'b', walletId: 'w2', amountCents: 40000, supplyGroupId: 'g1' }),
      supply({ id: 'c', supplierName: 'مورد تاني', supplierId: supplierIdOf('مورد تاني'), walletId: 'w2', amountCents: 20000 }),
      { id: 'x', type: 'in', clientKind: 'send', walletId: 'w1', amountCents: 99999, date: '2026-12-16' },
    ];
    const rows = supplierSummary({ transactions, wallets });
    const first = rows.find((row) => row.supplierName === 'أحمد المورد');
    expect(first.suppliedCents).toBe(100000);
    expect(first.profitCents).toBe(5000);
    expect(first.operations).toBe(2);
    expect(first.heldCents).toBe(100000);
    expect(first.wallets.map((wallet) => wallet.id).sort()).toEqual(['w1', 'w2']);
    expect(rows.find((row) => row.supplierName === 'مورد تاني').suppliedCents).toBe(20000);
  });

  it('counts only live supplies, so a deleted one disappears from the totals', () => {
    const transactions = [supply({ id: 'a' }), supply({ id: 'b', deletedAt: '2026-12-16' })];
    const rows = supplierSummary({ transactions, wallets });
    expect(rows[0].suppliedCents).toBe(100000);
    expect(rows[0].operations).toBe(1);
  });

  it('lists supply rows newest first', () => {
    const transactions = [
      supply({ id: 'old', date: '2026-12-15', time: '09:00' }),
      supply({ id: 'new', date: '2026-12-16', time: '11:00' }),
    ];
    expect(supplyRows(transactions).map((row) => row.id)).toEqual(['new', 'old']);
  });
});
