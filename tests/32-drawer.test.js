import { describe, expect, it } from 'vitest';
import { calculateWalletDay } from '../src/lib/accounting.js';
import {
  CLIENT_KIND, DRAWER_ACCOUNT_ID, RECEIPT_STATUS,
} from '../src/lib/clientTransfers.js';
import { FEED_SOURCE, MACHINE_KIND } from '../src/lib/machine.js';
import { drawerDayValues, expectedDrawerCents, inventorySummary } from '../src/lib/drawer.js';

const date = '2026-12-14';

const drawerRecord = (overrides = {}) => ({
  id: `${DRAWER_ACCOUNT_ID}_${date}`,
  walletId: DRAWER_ACCOUNT_ID,
  date,
  openingCents: 100000,
  instantCents: 0,
  actualCents: null,
  actualBalanceCents: 0,
  deletedAt: null,
  ...overrides,
});

const pendingReceipt = (overrides = {}) => ({
  id: 'tx-1', type: 'in', walletId: 'w1', amountCents: 20000, date, time: '10:00',
  counterparty: 'أحمد', note: '', deletedAt: null,
  clientKind: CLIENT_KIND.receive, receiptStatus: RECEIPT_STATUS.pending,
  profitCents: 0, handedOverCents: 0, deliveredDate: null, deliveredTime: null,
  ...overrides,
});

const deliveredReceipt = (overrides = {}) => pendingReceipt({
  receiptStatus: RECEIPT_STATUS.received,
  profitCents: 2000,
  handedOverCents: 18000,
  deliveredDate: date,
  deliveredTime: '11:30',
  ...overrides,
});

describe('drawer day values', () => {
  it('reads the saved day and carries the opening forward to the next day', () => {
    const closings = [drawerRecord({ openingCents: 75000, instantCents: 12000 })];
    expect(drawerDayValues(closings, date)).toMatchObject({ openingCents: 75000, instantCents: 12000 });
    expect(drawerDayValues(closings, '2026-12-15')).toMatchObject({ openingCents: 75000, instantCents: 12000, actualCents: null });
  });

  it('ignores deleted day records', () => {
    const closings = [drawerRecord({ deletedAt: '2026-12-14T00:00:00.000Z', openingCents: 999 })];
    expect(drawerDayValues(closings, date).openingCents).toBe(0);
  });
});

describe('expected drawer cash', () => {
  it('moves with every operation of the day', () => {
    const { rows, movementsCents, expectedCents } = expectedDrawerCents({
      openingCents: 100000,
      date,
      transactions: [
        deliveredReceipt(),
        pendingReceipt({ id: 'tx-2', amountCents: 30000 }),
        { id: 'send', type: 'out', walletId: 'w1', amountCents: 40000, date, time: '12:00', deletedAt: null, clientKind: CLIENT_KIND.send, profitCents: 4000 },
      ],
      cardTransactions: [
        { id: 'c1', cardId: 'machine-1', amountCents: 2250, date, time: '13:00', deletedAt: null, kind: MACHINE_KIND.charge, profitCents: 200 },
        { id: 'f1', cardId: 'machine-1', amountCents: 50000, date, time: '09:00', deletedAt: null, kind: MACHINE_KIND.feed, source: FEED_SOURCE.drawer },
      ],
    });
    expect(rows).toHaveLength(4);
    expect(movementsCents).toBe(-18000 + 44000 + 2450 - 50000);
    expect(expectedCents).toBe(100000 + movementsCents);
  });
});

describe('inventory summary', () => {
  const transactions = [pendingReceipt()];

  it('counts what is owed to pending clients inside the net figure', () => {
    const before = inventorySummary({
      dailyClosings: [drawerRecord()],
      transactions,
      cardTransactions: [],
      walletsTotalCents: 20000,
      date,
    });
    expect(before.expectedDrawerCents).toBe(100000);
    expect(before.owedCents).toBe(20000);
    expect(before.netCents).toBe(100000 + 20000 + 0 - 20000);
    expect(before.varianceCents).toBeNull();
  });

  it('shows the profit after delivery and restores every figure when the delivery is undone', () => {
    const args = { dailyClosings: [drawerRecord()], cardTransactions: [], walletsTotalCents: 20000, date };
    const before = inventorySummary({ ...args, transactions: [pendingReceipt()] });
    const after = inventorySummary({ ...args, transactions: [deliveredReceipt()] });
    const undone = inventorySummary({ ...args, transactions: [pendingReceipt()] });

    expect(after.expectedDrawerCents).toBe(before.expectedDrawerCents - 18000);
    expect(after.owedCents).toBe(0);
    expect(after.netCents).toBe(before.netCents + 2000);
    expect(undone).toEqual(before);
  });

  it('counts the transfer amount once in the wallet and once as cash handed over, never twice', () => {
    const wallet = { id: 'w1', startDate: date, initialBalanceCents: 0 };
    const pendingDay = calculateWalletDay({
      walletId: 'w1', date, openingBalanceCents: 0, transactions: [pendingReceipt()],
    });
    const deliveredDay = calculateWalletDay({
      walletId: 'w1', date, openingBalanceCents: 0, transactions: [deliveredReceipt()],
    });
    expect(pendingDay.incomingCents).toBe(20000);
    expect(deliveredDay.incomingCents).toBe(20000);
    expect(deliveredDay.expectedBalanceCents).toBe(pendingDay.expectedBalanceCents);

    const summary = inventorySummary({
      dailyClosings: [drawerRecord()],
      transactions: [deliveredReceipt()],
      cardTransactions: [],
      walletsTotalCents: wallet.initialBalanceCents + deliveredDay.expectedBalanceCents,
      date,
    });
    expect(summary.rows).toHaveLength(1);
    expect(summary.rows[0].amountCents).toBe(-18000);
    expect(summary.movementsCents).toBe(-18000);
  });

  it('records the counted drawer against the expected one', () => {
    const summary = inventorySummary({
      dailyClosings: [drawerRecord({ actualCents: 95000 })],
      transactions: [pendingReceipt()],
      cardTransactions: [],
      walletsTotalCents: 20000,
      date,
    });
    expect(summary.actualCents).toBe(95000);
    expect(summary.varianceCents).toBe(-5000);
  });
});
