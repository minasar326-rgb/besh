import { describe, expect, it } from 'vitest';
import { PERIOD } from '../src/lib/home.js';
import { movementLabel, walletDetail, walletMovements } from '../src/lib/walletDetail.js';

const day = '2026-12-14';

const tx = (overrides = {}) => ({
  id: overrides.id, type: overrides.type || 'in', walletId: overrides.walletId || 'w1',
  fromWalletId: overrides.fromWalletId || null, toWalletId: overrides.toWalletId || null,
  amountCents: overrides.amountCents ?? 0, date: overrides.date || day, time: overrides.time || '10:00',
  counterparty: overrides.counterparty || '', note: '', deletedAt: null, ...overrides,
});

const receive = (overrides = {}) => tx({
  clientKind: 'receive', receiptStatus: 'pending', profitCents: 0, handedOverCents: 0,
  deliveredDate: null, deliveredTime: null, ...overrides,
});
const delivered = (overrides = {}) => receive({
  receiptStatus: 'received', profitCents: 500, handedOverCents: overrides.amountCents - 500,
  deliveredDate: day, deliveredTime: '12:00', ...overrides,
});

describe('wallet movements', () => {
  it('collects every movement touching the wallet and nothing else', () => {
    const rows = walletMovements({
      walletId: 'w1',
      transactions: [
        tx({ id: 'a' }),
        tx({ id: 'b', walletId: 'w2' }),
        tx({ id: 'c', type: 'transfer', walletId: null, fromWalletId: 'w2', toWalletId: 'w1' }),
        tx({ id: 'd', type: 'transfer', walletId: null, fromWalletId: 'w1', toWalletId: 'w2' }),
        tx({ id: 'e', deletedAt: 'x' }),
        tx({ id: 'f', archivedAt: 'x' }),
      ],
    });
    expect(rows.map((row) => row.id).sort()).toEqual(['a', 'c', 'd']);
  });
});

describe('the 10-in and 5-delivered example', () => {
  const transactions = [
    ...[1, 2, 3, 4, 5].map((index) => delivered({ id: `d${index}`, amountCents: 10000, counterparty: `عميل ${index}` })),
    ...[6, 7, 8, 9, 10].map((index) => receive({ id: `p${index}`, amountCents: 10000, counterparty: `عميل ${index}` })),
  ];
  const detail = walletDetail({ walletId: 'w1', transactions, date: day, period: PERIOD.day });

  it('shows five pending and five delivered for the same wallet', () => {
    expect(detail.pendingCount).toBe(5);
    expect(detail.pendingCents).toBe(50000);
    expect(detail.deliveredCount).toBe(5);
    expect(detail.deliveredCents).toBe(47500);
  });

  it('counts what came in and what was handed out', () => {
    expect(detail.incomingCents).toBe(100000);
    expect(detail.outgoingCents).toBe(0);
    expect(detail.profitCents).toBe(2500);
  });

  it('updates both lists as soon as one of the pending transfers is delivered', () => {
    const after = transactions.map((transaction) => (transaction.id === 'p6'
      ? delivered({ id: 'p6', amountCents: 10000, counterparty: 'عميل 6' })
      : transaction));
    const next = walletDetail({ walletId: 'w1', transactions: after, date: day, period: PERIOD.day });
    expect(next.pendingCount).toBe(4);
    expect(next.deliveredCount).toBe(6);
    expect(next.deliveredCents).toBe(57000);
  });
});

describe('period numbers', () => {
  const transactions = [
    tx({ id: 'in-today', amountCents: 20000 }),
    tx({ id: 'in-week', amountCents: 5000, date: '2026-12-09' }),
    tx({ id: 'in-old', amountCents: 7000, date: '2026-11-01' }),
    tx({ id: 'out-today', type: 'out', amountCents: 3000 }),
    delivered({ id: 'del-week', amountCents: 9000, date: '2026-12-10', deliveredDate: '2026-12-10' }),
  ];

  it('keeps a single day separate from the week and the month', () => {
    const today = walletDetail({ walletId: 'w1', transactions, date: day, period: PERIOD.day });
    expect(today.incomingCents).toBe(20000);
    expect(today.outgoingCents).toBe(3000);
    expect(today.deliveredCount).toBe(0);
    expect(today.profitCents).toBe(0);

    const week = walletDetail({ walletId: 'w1', transactions, date: day, period: PERIOD.week });
    expect(week.incomingCents).toBe(34000);
    expect(week.deliveredCount).toBe(1);
    expect(week.deliveredCents).toBe(8500);
    expect(week.profitCents).toBe(500);

    const month = walletDetail({ walletId: 'w1', transactions, date: day, period: PERIOD.month });
    expect(month.incomingCents).toBe(34000);
    expect(month.pendingCount).toBe(0);
  });

  it('keeps pending a current state, not a period figure', () => {
    const withPending = [...transactions, receive({ id: 'pending', amountCents: 4000, date: '2026-11-20' })];
    const today = walletDetail({ walletId: 'w1', transactions: withPending, date: day, period: PERIOD.day });
    expect(today.pendingCount).toBe(1);
    expect(today.pendingCents).toBe(4000);
  });
});

describe('movement labels', () => {
  it('says what each line did to the wallet', () => {
    expect(movementLabel(tx({ type: 'in' }), 'w1')).toBe('داخل');
    expect(movementLabel(receive({}), 'w1')).toBe('تحويل من عميل — لسه ما استلمش');
    expect(movementLabel(delivered({ amountCents: 1000 }), 'w1')).toBe('تحويل من عميل اتسلّم');
    expect(movementLabel(tx({ type: 'transfer', amountCents: 1000, fromWalletId: 'w2', toWalletId: 'w1' }), 'w1')).toBe('تحويل جاي من محفظة');
  });
});
