import { describe, expect, it } from 'vitest';
import { calculateWalletDay } from '../src/lib/accounting.js';
import { clientProfitCents } from '../src/lib/clientTransfers.js';
import {
  SUPPLY_STATUS, addSupplyReceipt, allocateSupply, buildSupplyTransactions, drawerSupplierReceipts,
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

  it('starts waiting, and part of the cash makes it a partial receipt', () => {
    const ops = supplyOperations(rows);
    expect(ops).toHaveLength(1);
    expect(ops[0].status).toBe(SUPPLY_STATUS.waiting);
    expect(ops[0].amountCents).toBe(100000);
    expect(ops[0].rowIds.sort()).toEqual(['a', 'b']);

    // جزء وصل على محفظة واحدة بس: العملية بقت استلام جزئي، مش مقفولة ولا مستنية كلها
    const half = supplyOperations([{ ...rows[0], supplyStatus: SUPPLY_STATUS.received, receivedDate: '2026-12-17' }, rows[1]]);
    expect(half[0].status).toBe(SUPPLY_STATUS.partial);
    expect(half[0].receivedCents).toBe(60000);
    expect(half[0].remainingCents).toBe(40000);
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

  it('totals what each supplier supplied into each wallet, separate from the balance', () => {
    const transactions = [
      supply({ id: 'a1', walletId: 'w1', amountCents: 60000, supplyStatus: SUPPLY_STATUS.received, receivedDate: '2026-12-17' }),
      supply({ id: 'a2', walletId: 'w1', amountCents: 15000, supplyGroupId: 'g9' }),
      supply({ id: 'a3', walletId: 'w2', amountCents: 40000 }),
      supply({ id: 'b1', supplierName: 'مورد تاني', supplierId: supplierIdOf('مورد تاني'), walletId: 'w2', amountCents: 20000, supplyGroupId: 'g2' }),
    ];
    const rows = supplierSummary({ transactions, wallets });
    const first = rows.find((row) => row.supplierName === 'أحمد المورد');
    const w1 = first.wallets.find((wallet) => wallet.id === 'w1');
    const w2 = first.wallets.find((wallet) => wallet.id === 'w2');
    expect(w1.suppliedCents).toBe(75000);
    expect(w2.suppliedCents).toBe(40000);
    expect(w1.balanceCents).toBe(70000);
    const other = rows.find((row) => row.supplierName === 'مورد تاني');
    expect(other.wallets.find((wallet) => wallet.id === 'w2').suppliedCents).toBe(20000);
    expect(other.sentCents).toBe(20000);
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

describe('partial receipts', () => {
  const wallets = [
    { id: 'w1', name: 'فودافون', balanceCents: 70000 },
    { id: 'w2', name: 'اتصالات', balanceCents: 30000 },
  ];
  const base = [
    supply({ id: 'a', walletId: 'w1', amountCents: 60000, supplyReceipts: [] }),
    supply({ id: 'b', walletId: 'w2', amountCents: 40000, supplyReceipts: [] }),
  ];
  const apply = (rows, result) => rows.map((row) => ({ ...row, ...result.fields }));

  it('records what actually arrived and keeps the rest outstanding', () => {
    const op = supplyOperations(base)[0];
    const first = addSupplyReceipt({ operation: op, amountCents: 40000, date: '2026-12-17', time: '12:00' });
    expect(first.status).toBe(SUPPLY_STATUS.partial);
    expect(first.receivedCents).toBe(40000);
    expect(first.remainingCents).toBe(60000);

    const rows = apply(base, first);
    const op2 = supplyOperations(rows)[0];
    expect(op2.status).toBe(SUPPLY_STATUS.partial);
    expect(op2.receivedCents).toBe(40000);
    expect(op2.remainingCents).toBe(60000);

    const summary = supplierSummary({ transactions: rows, wallets })[0];
    expect(summary.sentCents).toBe(100000);
    expect(summary.receivedCents).toBe(40000);
    expect(summary.outstandingCents).toBe(60000);
    // المستحق على المورد = مجموع الباقي على العمليات المفتوحة
    expect(supplyOperations(rows).reduce((sum, row) => sum + row.remainingCents, 0)).toBe(summary.outstandingCents);
  });

  it('refuses a receipt bigger than what is left, and closes only when the whole amount arrived', () => {
    const op = supplyOperations(base)[0];
    expect(() => addSupplyReceipt({ operation: op, amountCents: 100001, date: '2026-12-17' })).toThrow();
    expect(() => addSupplyReceipt({ operation: op, amountCents: 0, date: '2026-12-17' })).toThrow();
    expect(() => addSupplyReceipt({ operation: op, amountCents: 40000, date: '' })).toThrow();

    const first = addSupplyReceipt({ operation: op, amountCents: 40000, date: '2026-12-17', time: '12:00' });
    const rows = apply(base, first);
    const op2 = supplyOperations(rows)[0];
    expect(() => addSupplyReceipt({ operation: op2, amountCents: 60001, date: '2026-12-18' })).toThrow();

    const second = addSupplyReceipt({ operation: op2, amountCents: 60000, date: '2026-12-18', time: '09:00' });
    expect(second.status).toBe(SUPPLY_STATUS.received);
    expect(second.remainingCents).toBe(0);
    const done = supplyOperations(apply(base, second))[0];
    expect(done.status).toBe(SUPPLY_STATUS.received);
    expect(done.receivedCents).toBe(100000);
    expect(() => addSupplyReceipt({ operation: done, amountCents: 1000, date: '2026-12-19' })).toThrow();
  });

  it('moves the drawer by the received amount only, on the day it arrived', () => {
    const op = supplyOperations(base)[0];
    const first = addSupplyReceipt({ operation: op, amountCents: 40000, date: '2026-12-17', time: '12:00' });
    let rows = apply(base, first);
    expect(drawerSupplierReceipts({ transactions: rows, date: '2026-12-16' })).toHaveLength(0);
    const dayOne = drawerSupplierReceipts({ transactions: rows, date: '2026-12-17' });
    expect(dayOne).toHaveLength(1);
    expect(dayOne[0].amountCents).toBe(40000);

    const second = addSupplyReceipt({ operation: supplyOperations(rows)[0], amountCents: 60000, date: '2026-12-18', time: '09:00' });
    rows = apply(base, second);
    expect(drawerSupplierReceipts({ transactions: rows, date: '2026-12-17' })[0].amountCents).toBe(40000);
    expect(drawerSupplierReceipts({ transactions: rows, date: '2026-12-18' })[0].amountCents).toBe(60000);
    expect(drawerSupplierReceipts({ transactions: rows, date: '2026-12-16' })).toHaveLength(0);
    expect(drawerSupplierReceipts({ transactions: rows, date: '2026-12-17' }).length
      + drawerSupplierReceipts({ transactions: rows, date: '2026-12-18' }).length).toBe(2);
  });
});

describe('a supply never touches recorded profit', () => {
  it('leaves the wallet profit figure exactly as it was', () => {
    const clientSend = {
      id: 'c1', type: 'in', clientKind: 'send', walletId: 'w1',
      amountCents: 50000, profitCents: 7000, date: '2026-12-15', time: '09:00',
    };
    const before = clientProfitCents([clientSend]);
    const rows = buildSupplyTransactions({
      supplierName: 'أحمد المورد', amountCents: 30000,
      allocations: [{ walletId: 'w1', amountCents: 30000 }],
      date: '2026-12-16', time: '10:00',
    });
    const after = clientProfitCents([clientSend, ...rows]);
    expect(before).toBe(7000);
    expect(after).toBe(before);

    const dayBefore = calculateWalletDay({ walletId: 'w1', date: '2026-12-15', openingBalanceCents: 100000, transactions: [clientSend] });
    const dayAfter = calculateWalletDay({ walletId: 'w1', date: '2026-12-16', openingBalanceCents: dayBefore.expectedBalanceCents, transactions: rows });
    expect(dayAfter.outgoingCents).toBe(30000);
    expect(dayAfter.incomingCents).toBe(0);
    expect(dayAfter.expectedBalanceCents).toBe(150000 - 30000);
  });
});
