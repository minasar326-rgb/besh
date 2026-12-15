import { describe, expect, it } from 'vitest';
import { REPORT_COLUMNS, dailyReport, indexLine } from '../src/lib/dailyReport.js';

const day = '2026-12-14';

const wallets = [{ id: 'w1', name: 'فودافون' }, { id: 'w2', name: 'إنستاباي' }];
const cards = [{ id: 'c1', name: 'مكنة فوري' }];

const tx = (overrides = {}) => ({
  id: overrides.id || 't1', type: overrides.type || 'in', walletId: overrides.walletId || 'w1',
  fromWalletId: overrides.fromWalletId || null, toWalletId: overrides.toWalletId || null,
  amountCents: overrides.amountCents ?? 0, date: overrides.date || day, time: overrides.time || '10:00',
  counterparty: overrides.counterparty || '', note: overrides.note || '', deletedAt: null, ...overrides,
});

describe('daily report sections', () => {
  const transactions = [
    tx({ id: 'in-1', amountCents: 20000, counterparty: 'أحمد', time: '09:10', clientKind: 'receive', receiptStatus: 'pending' }),
    tx({ id: 'in-2', amountCents: 30000, counterparty: 'منى', time: '11:00', clientKind: 'receive', receiptStatus: 'received', profitCents: 2000, handedOverCents: 28000, deliveredDate: day, deliveredTime: '12:30' }),
    tx({ id: 'in-old', amountCents: 5000, date: '2026-12-13', counterparty: 'قديم' }),
    tx({ id: 'out-1', type: 'out', amountCents: 7000, counterparty: 'كهرباء', time: '08:00', note: 'فاتورة' }),
    tx({ id: 'send-1', type: 'out', amountCents: 40000, counterparty: 'سارة', time: '13:00', clientKind: 'send', profitCents: 4000 }),
    tx({ id: 'move-1', type: 'transfer', walletId: null, fromWalletId: 'w2', toWalletId: 'w1', amountCents: 10000, time: '14:00' }),
  ];
  const cardTransactions = [
    { id: 'c1', cardId: 'c1', kind: 'charge', amountCents: 2250, profitCents: 200, date: day, time: '15:00', note: 'شحن كارت', deletedAt: null },
    { id: 'f1', cardId: 'c1', kind: 'feed', amountCents: 50000, date: day, time: '09:00', note: 'تغذية من الدرج', deletedAt: null },
  ];
  const debts = [{ id: 'd1', customer: 'حسن', amountCents: 25000, source: 'delivery', date: day, time: '16:00', deletedAt: null }];
  const debtPayments = [{ id: 'p1', customer: 'منى', amountCents: 10000, method: 'cash', date: day, time: '17:00', debtId: 'd1', deletedAt: null }];
  const sales = [{ id: 's1', customer: '', item: 'شاحن', amountCents: 15000, profitCents: 3000, paymentKind: 'cash', date: day, time: '18:00', deletedAt: null }];

  const report = dailyReport({
    date: day, transactions, cardTransactions, wallets, cards, debts, debtPayments, sales, drawerCents: 250000,
  });

  it('keeps the nine sections in a fixed order with their rows', () => {
    expect(report.sections.map((section) => section.id)).toEqual([
      'incoming', 'deliveries', 'sends', 'outgoing', 'transfers', 'machine', 'debts', 'payments', 'sales',
    ]);
    const byId = Object.fromEntries(report.sections.map((section) => [section.id, section]));
    expect(byId.incoming.count).toBe(2);
    expect(byId.deliveries.count).toBe(1);
    expect(byId.deliveries.rows[0]).toMatchObject({ name: 'منى', wallet: 'فودافون', amountCents: 30000, time: '12:30' });
    expect(byId.outgoing.count).toBe(1);
    expect(byId.sends.count).toBe(1);
    expect(byId.transfers.rows[0].detail).toBe('إنستاباي ← فودافون');
    expect(byId.machine.count).toBe(2);
    expect(byId.debts.rows[0].name).toBe('حسن');
    expect(byId.payments.rows[0].detail).toContain('سداد');
    expect(byId.sales.rows[0].detail).toContain('شاحن');
  });

  it('gives each row the same five columns for the printed table', () => {
    expect(REPORT_COLUMNS).toEqual(['الاسم', 'البيان', 'المحفظة', 'المبلغ', 'الوقت']);
    report.sections.forEach((section) => {
      section.rows.forEach((item) => {
        expect(Object.keys(item).sort()).toEqual(['amountCents', 'detail', 'name', 'time', 'wallet']);
      });
    });
  });

  it('sums the day the same way the home page does', () => {
    expect(report.totals.incomingCents).toBe(50000);
    expect(report.totals.outgoingCents).toBe(47000);
    expect(report.totals.deliveredCount).toBe(1);
    expect(report.totals.deliveredCents).toBe(28000);
    expect(report.totals.pendingCount).toBe(1);
    expect(report.totals.pendingCents).toBe(20000);
    expect(report.totals.deliveryProfitCents).toBe(2000);
    expect(report.totals.machineProfitCents).toBe(200);
    expect(report.totals.sendProfitCents).toBe(4000);
    expect(report.totals.profitCents).toBe(6200);
    expect(report.totals.salesCents).toBe(15000);
    expect(report.totals.paymentsCents).toBe(10000);
    expect(report.totals.drawerCents).toBe(250000);
  });

  it('leaves out deleted, archived and other-day records', () => {
    const dirty = [
      tx({ id: 'gone', amountCents: 900, deletedAt: 'x' }),
      tx({ id: 'archived', amountCents: 900, archivedAt: 'x' }),
      tx({ id: 'other-day', amountCents: 900, date: '2026-12-01' }),
    ];
    const small = dailyReport({ date: day, transactions: dirty, wallets, cards });
    expect(small.totals.incomingCents).toBe(0);
    expect(small.totals.operationCount).toBe(0);
  });

  it('builds an index that names every section and what is under it', () => {
    expect(report.index).toHaveLength(9);
    expect(report.index[0]).toMatchObject({ id: 'incoming', title: 'تحويلات جاية من عملاء', count: 2, totalCents: 50000 });
    expect(report.index.map((entry) => entry.title)).toContain('تسليمات اليوم');
    expect(indexLine({ count: 0, totalCents: 0 })).toBe('مفيش حركات');
    expect(indexLine({ count: 2, totalCents: 50000 }, (cents) => `${cents}`)).toBe('2 حركة · 50000');
  });
});
