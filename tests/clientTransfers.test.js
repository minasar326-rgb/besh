import { describe, expect, it } from 'vitest';
import {
  CLIENT_KIND, RECEIPT_STATUS, clientDaySummary, clientProfitCents, deliveriesOn, deliverySplit,
  drawerClientMovements, handedCentsOf, isDeliverySkipped, isPendingReceipt, isReceivedReceipt,
  owedToClientsCents, pendingByWallet, pendingReceipts, skippedReceipts, walletClientSummary,
} from '../src/lib/clientTransfers.js';

const receipt = (overrides = {}) => ({
  id: 'tx-1',
  type: 'in',
  walletId: 'w1',
  amountCents: 20000,
  date: '2026-12-14',
  time: '10:00',
  counterparty: 'أحمد',
  note: '',
  deletedAt: null,
  clientKind: CLIENT_KIND.receive,
  receiptStatus: RECEIPT_STATUS.pending,
  profitCents: 0,
  handedOverCents: 0,
  deliveredDate: null,
  deliveredTime: null,
  ...overrides,
});

const delivered = (overrides = {}) => receipt({
  receiptStatus: RECEIPT_STATUS.received,
  profitCents: 2000,
  handedOverCents: 18000,
  deliveredDate: '2026-12-14',
  deliveredTime: '11:30',
  ...overrides,
});

describe('client transfer split', () => {
  it('subtracts the profit from the amount to get what is handed over', () => {
    expect(deliverySplit(20000, 2000)).toEqual({ amountCents: 20000, profitCents: 2000, handedOverCents: 18000 });
    expect(deliverySplit(20000, 0).handedOverCents).toBe(20000);
  });

  it('rejects a profit larger than the amount or a negative profit', () => {
    expect(() => deliverySplit(20000, 20001)).toThrow();
    expect(() => deliverySplit(20000, -1)).toThrow();
    expect(() => deliverySplit(0, 0)).toThrow();
  });

  it('falls back to amount minus profit for old records without a stored split', () => {
    expect(handedCentsOf({ amountCents: 20000, profitCents: 2000 })).toBe(18000);
    expect(handedCentsOf({ amountCents: 20000, profitCents: 2000, handedOverCents: 17500 })).toBe(17500);
  });
});

describe('pending and received clients', () => {
  const transactions = [
    receipt({ id: 'a', amountCents: 20000 }),
    delivered({ id: 'b', amountCents: 30000, profitCents: 3000, handedOverCents: 27000 }),
    receipt({ id: 'c', amountCents: 5000, date: '2026-12-10', counterparty: 'منى' }),
    { id: 'legacy', type: 'in', walletId: 'w1', amountCents: 7000, date: '2026-12-14', time: '09:00', deletedAt: null },
    receipt({ id: 'gone', amountCents: 9000, deletedAt: '2026-12-14T00:00:00.000Z' }),
    { id: 'send', type: 'out', walletId: 'w1', amountCents: 40000, date: '2026-12-14', time: '12:00', deletedAt: null, clientKind: CLIENT_KIND.send, profitCents: 4000 },
  ];

  it('lists only client receipts that are still pending, oldest first', () => {
    expect(pendingReceipts(transactions).map((tx) => tx.id)).toEqual(['c', 'a']);
  });

  it('counts the amount owed to pending clients and nothing else', () => {
    expect(owedToClientsCents(transactions)).toBe(25000);
  });

  it('never treats legacy transactions or deleted records as pending clients', () => {
    expect(pendingReceipts(transactions).some((tx) => tx.id === 'legacy')).toBe(false);
    expect(pendingReceipts(transactions).some((tx) => tx.id === 'gone')).toBe(false);
    expect(isPendingReceipt({ type: 'in', amountCents: 100 })).toBe(false);
    expect(isReceivedReceipt({ type: 'in', amountCents: 100 })).toBe(false);
  });

  it('summarises today separately from earlier pending items', () => {
    const summary = clientDaySummary(transactions, '2026-12-14');
    expect(summary).toMatchObject({
      count: 2,
      amountCents: 50000,
      receivedCount: 1,
      receivedAmountCents: 30000,
      leftCount: 1,
      leftAmountCents: 20000,
    });
  });

  it('lists deliveries of a date with their handed amounts', () => {
    const todays = deliveriesOn(transactions, '2026-12-14');
    expect(todays.map((tx) => tx.id)).toEqual(['b']);
    expect(handedCentsOf(todays[0])).toBe(27000);
  });
});

describe('drawer movements from clients', () => {
  it('moves the drawer once per event: down by the handed amount on delivery, up by amount plus profit for outgoing client transfers', () => {
    const transactions = [
      delivered({ id: 'b', amountCents: 20000, profitCents: 2000, handedOverCents: 18000 }),
      receipt({ id: 'a', amountCents: 15000 }),
      { id: 'send', type: 'out', walletId: 'w1', amountCents: 40000, date: '2026-12-14', time: '12:00', deletedAt: null, clientKind: CLIENT_KIND.send, profitCents: 4000 },
      { id: 'legacy-out', type: 'out', walletId: 'w1', amountCents: 9000, date: '2026-12-14', time: '08:00', deletedAt: null },
    ];
    const rows = drawerClientMovements({ transactions, date: '2026-12-14' });
    expect(rows).toHaveLength(2);
    expect(rows.reduce((sum, row) => sum + row.amountCents, 0)).toBe(44000 - 18000);
    expect(rows.map((row) => row.amountCents).sort((left, right) => left - right)).toEqual([-18000, 44000]);
  });

  it('does not touch the drawer for a pending receipt or on a different date', () => {
    const rows = drawerClientMovements({
      transactions: [receipt({ id: 'a' }), delivered({ id: 'b', deliveredDate: '2026-12-13' })],
      date: '2026-12-14',
    });
    expect(rows).toEqual([]);
  });
});

describe('per-wallet client summary', () => {
  const transactions = [
    receipt({ id: 'a', amountCents: 20000 }),
    delivered({ id: 'b', amountCents: 30000, profitCents: 3000, handedOverCents: 27000 }),
    receipt({ id: 'other-wallet', walletId: 'w2', amountCents: 10000 }),
    { id: 'send', type: 'out', walletId: 'w1', amountCents: 40000, date: '2026-12-14', time: '12:00', deletedAt: null, clientKind: CLIENT_KIND.send, profitCents: 4000 },
  ];

  it('adds up transferred in, transferred out, delivered and profit for one wallet', () => {
    const summary = walletClientSummary({ walletId: 'w1', transactions });
    expect(summary.transferredInCents).toBe(50000);
    expect(summary.transferredOutCents).toBe(40000);
    expect(summary.deliveredCents).toBe(27000);
    expect(summary.profitCents).toBe(7000);
    expect(summary.pendingCents).toBe(20000);
    expect(summary.pending.map((tx) => tx.id)).toEqual(['a']);
    expect(summary.received.map((tx) => tx.id)).toEqual(['b']);
  });

  it('filters the period without losing the pending list', () => {
    const summary = walletClientSummary({ walletId: 'w1', transactions, from: '2026-12-15', to: '2026-12-31' });
    expect(summary.transferredInCents).toBe(0);
    expect(summary.deliveredCents).toBe(0);
    expect(summary.pendingCents).toBe(20000);
  });
});

describe('client profit', () => {
  it('counts a delivery on its delivery date and an outgoing transfer on its own date', () => {
    const transactions = [
      delivered({ id: 'b', profitCents: 2000, deliveredDate: '2026-12-15' }),
      { id: 'send', type: 'out', walletId: 'w1', amountCents: 40000, date: '2026-12-14', time: '12:00', deletedAt: null, clientKind: CLIENT_KIND.send, profitCents: 4000 },
    ];
    expect(clientProfitCents(transactions, { from: '2026-12-14', to: '2026-12-14' })).toBe(4000);
    expect(clientProfitCents(transactions, { from: '2026-12-15', to: '2026-12-15' })).toBe(2000);
    expect(clientProfitCents(transactions, { from: '2026-12-01', to: '2026-12-31' })).toBe(6000);
  });
});

describe('not for delivery', () => {
  it('drops a skipped old transfer out of the pending list and out of what is owed', () => {
    const transactions = [receipt({ id: 'a' }), receipt({ id: 'b', counterparty: 'سيد' })];
    expect(pendingReceipts(transactions)).toHaveLength(2);
    expect(owedToClientsCents(transactions)).toBe(40000);

    const skipped = [transactions[0], { ...transactions[1], deliverySkippedAt: '2026-12-15' }];
    expect(isDeliverySkipped(skipped[1])).toBe(true);
    expect(pendingReceipts(skipped).map((transaction) => transaction.id)).toEqual(['a']);
    expect(owedToClientsCents(skipped)).toBe(20000);
    expect(skippedReceipts(skipped).map((transaction) => transaction.id)).toEqual(['b']);
  });

  it('puts a skipped transfer back when the flag is cleared', () => {
    const transaction = receipt({ id: 'a', deliverySkippedAt: '2026-12-15' });
    const restored = { ...transaction, deliverySkippedAt: null };
    expect(isPendingReceipt(transaction)).toBe(false);
    expect(isPendingReceipt(restored)).toBe(true);
    expect(pendingReceipts([restored])).toHaveLength(1);
    expect(skippedReceipts([restored])).toHaveLength(0);
  });

  it('never lists a delivered or a deleted transfer as skipped', () => {
    const transactions = [
      delivered({ id: 'done', deliverySkippedAt: '2026-12-15' }),
      receipt({ id: 'gone', deletedAt: '2026-12-15', deliverySkippedAt: '2026-12-15' }),
    ];
    expect(skippedReceipts(transactions)).toHaveLength(0);
  });

  it('never puts his own top-ups or internal transfers in the delivery list', () => {
    const transactions = [
      receipt({ id: 'client' }),
      { id: 'topup', type: 'in', walletId: 'w1', amountCents: 50000, date: '2026-12-14', time: '09:00', deletedAt: null, clientKind: null },
      { id: 'move', type: 'transfer', walletId: 'w1', fromWalletId: 'w1', toWalletId: 'w2', amountCents: 70000, date: '2026-12-14', time: '09:30', deletedAt: null },
      { id: 'legacy', type: 'in', walletId: 'w1', amountCents: 30000, date: '2026-11-01', time: '09:00', deletedAt: null },
    ];
    expect(pendingReceipts(transactions).map((transaction) => transaction.id)).toEqual(['client']);
    expect(owedToClientsCents(transactions)).toBe(20000);
  });
});

describe('pending totals per wallet', () => {
  it('adds up the count and the amount of what is still undelivered for each wallet', () => {
    const transactions = [
      receipt({ id: 'a', walletId: 'w1', amountCents: 20000 }),
      receipt({ id: 'b', walletId: 'w1', amountCents: 15500 }),
      receipt({ id: 'c', walletId: 'w2', amountCents: 9000 }),
      delivered({ id: 'd', walletId: 'w1' }),
      receipt({ id: 'e', walletId: 'w2', deliverySkippedAt: '2026-12-15' }),
    ];
    const byWallet = pendingByWallet(transactions);
    expect(byWallet.get('w1')).toEqual({ count: 2, amountCents: 35500 });
    expect(byWallet.get('w2')).toEqual({ count: 1, amountCents: 9000 });
    expect(byWallet.has('w3')).toBe(false);
  });
});
