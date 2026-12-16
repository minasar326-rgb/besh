import { describe, expect, it } from 'vitest';
import {
  SUPPLY_STATUS, allocateSupply, buildSupplyTransactions, drawerSupplierReceipts,
  isSupply, receivedFields, supplierIdOf, supplierSummary, supplyOperations, supplyRows,
} from '../src/lib/suppliers.js';

const supply = (over = {}) => ({
  id: 't1', type: 'out', source: 'supplier',
  supplierName: 'أحمد المورد', supplierId: supplierIdOf('أحمد المورد'),
  walletId: 'w1', amountCents: 100000,
  supplyGroupId: 'g1', supplyStatus: SUPPLY_STATUS.waiting,
  date: '2026-12-16', time: '10:00',
  ...over,
});

describe('supply transactions leave the wallet', () => {
  it('recognises only supplier outflow and ignores client transfers and deletions', () => {
    expect(isSupply(supply())).toBe(true);
    expect(isSupply(supply({ type: 'in' }))).toBe(false);
    expect(isSupply(supply({ clientKind: 'send' }))).toBe(false);
    expect(isSupply(supply({ deletedAt: '2026-12-16' }))).toBe(false);
    expect(isSupply(supply({ source: 'client' }))).toBe(false);
  });

  it('writes one out row per wallet, waiting for cash, and never an in row', () => {
    const rows = buildSupplyTransactions({
      supplierName: 'أحمد المورد', amountCents: 100000,
      allocations: [{ walletId: 'w1', amountCents: 60000 }, { walletId: 'w2', amountCents: 40000 }],
      date: '2026-12-16', time: '10:00',
    });
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.type === 'out')).toBe(true);
    expect(rows.every((row) => row.supplyStatus === SUPPLY_STATUS.waiting)).toBe(true);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(100000);
    expect(new Set(rows.map((row) => row.supplyGroupId)).size).toBe(1);
  });

  it('refuses a split that does not add up, and needs a name and a date', () => {
    expect(() => allocateSupply({ amountCents: 100000, allocations: [{ walletId: 'w1', amountCents: 90000 }] })).toThrow();
    expect(() => allocateSupply({ amountCents: 0, allocations: [{ walletId: 'w1', amountCents: 0 }] })).toThrow();
    expect(() => buildSupplyTransactions({ supplierName: ' ', amountCents: 1000, allocations: [{ walletId: 'w1', amountCents: 1000 }], date: '2026-12-16' })).toThrow();
    expect(() => buildSupplyTransactions({ supplierName: 'أحمد', amountCents: 1000, allocations: [{ walletId: 'w1', amountCents: 1000 }], date: '' })).toThrow();
  });
});

describe('waiting to received', () => {
  const rows = [
    supply({ id: 'a', walletId: 'w1', amountCents: 60000 }),
    supply({ id: 'b', walletId: 'w2', amountCents: 40000 }),
  ];

  it('keeps the operation waiting until every row is marked received', () => {
    const ops = supplyOperations(rows);
    expect(ops).toHaveLength(1);
    expect(ops[0].status).toBe(SUPPLY_STATUS.waiting);
    expect(ops[0].amountCents).toBe(100000);
    expect(ops[0].rowIds.sort()).toEqual(['a', 'b']);

    const half = supplyOperations([{ ...rows[0], supplyStatus: SUPPLY_STATUS.received, receivedDate: '2026-12-17' }, rows[1]]);
    expect(half[0].status).toBe(SUPPLY_STATUS.waiting);
  });

  it('puts the cash in the drawer only on the day it is received', () => {
    const fields = receivedFields({ date: '2026-12-17', time: '12:00' });
    expect(fields.supplyStatus).toBe(SUPPLY_STATUS.received);
    const received = rows.map((row) => ({ ...row, ...fields }));
    expect(drawerSupplierReceipts({ transactions: received, date: '2026-12-16' })).toHaveLength(0);
    const sameDay = drawerSupplierReceipts({ transactions: received, date: '2026-12-17' });
    expect(sameDay).toHaveLength(2);
    expect(sameDay.reduce((sum, row) => sum + row.amountCents, 0)).toBe(100000);
    expect(drawerSupplierReceipts({ transactions: rows, date: '2026-12-16' })).toHaveLength(0);
  });
});

describe('supplier summary', () => {
  const wallets = [
    { id: 'w1', name: 'فودافون', balanceCents: 70000 },
    { id: 'w2', name: 'اتصالات', balanceCents: 30000 },
  ];

  it('splits sent, received and still outstanding per supplier', () => {
    const transactions = [
      supply({ id: 'a', walletId: 'w1', amountCents: 60000, supplyStatus: SUPPLY_STATUS.received, receivedDate: '2026-12-17' }),
      supply({ id: 'b', walletId: 'w2', amountCents: 40000 }),
      supply({ id: 'c', supplierName: 'مورد تاني', supplierId: supplierIdOf('مورد تاني'), walletId: 'w2', amountCents: 20000, supplyGroupId: 'g2' }),
      { id: 'x', type: 'in', clientKind: 'send', walletId: 'w1', amountCents: 99999, date: '2026-12-16' },
    ];
    const rows = supplierSummary({ transactions, wallets });
    const first = rows.find((row) => row.supplierName === 'أحمد المورد');
    expect(first.sentCents).toBe(100000);
    expect(first.receivedCents).toBe(60000);
    expect(first.outstandingCents).toBe(40000);
    expect(first.operations).toBe(1);
    expect(rows.find((row) => row.supplierName === 'مورد تاني').outstandingCents).toBe(20000);
  });

  it('drops deleted supplies and lists newest first', () => {
    const transactions = [
      supply({ id: 'old', date: '2026-12-15', time: '09:00', supplyGroupId: 'g1' }),
      supply({ id: 'new', date: '2026-12-16', time: '11:00', supplyGroupId: 'g2' }),
      supply({ id: 'gone', deletedAt: '2026-12-16', supplyGroupId: 'g3' }),
    ];
    expect(supplyRows(transactions).map((row) => row.id)).toEqual(['new', 'old']);
    expect(supplierSummary({ transactions, wallets })[0].sentCents).toBe(200000);
  });
});
