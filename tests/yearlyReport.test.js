import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { CLIENT_KIND, RECEIPT_STATUS } from '../src/lib/clientTransfers.js';
import { MACHINE_KIND } from '../src/lib/machine.js';
import {
  AR_MONTHS, availableYears, yearlyClientReport, yearlyMachineReport, yearlyReport,
} from '../src/lib/yearlyReport.js';
import { buildYearlyReportXlsx } from '../src/lib/excelExport.js';

const wallets = [
  { id: 'w1', name: 'فودافون كاش' },
  { id: 'w2', name: 'اتصالات كاش' },
];

const cards = [
  { id: 'c1', name: 'مكنة فوري 1' },
];

const delivery = (overrides = {}) => ({
  id: 'd1',
  type: 'in',
  walletId: 'w1',
  amountCents: 20000,
  date: '2026-03-02',
  time: '10:00',
  counterparty: 'أحمد',
  deletedAt: null,
  clientKind: CLIENT_KIND.receive,
  receiptStatus: RECEIPT_STATUS.received,
  profitCents: 2000,
  handedOverCents: 18000,
  deliveredDate: '2026-03-02',
  deliveredTime: '11:30',
  ...overrides,
});

const pending = (overrides = {}) => delivery({
  id: 'p1',
  receiptStatus: RECEIPT_STATUS.pending,
  handedOverCents: 0,
  deliveredDate: null,
  deliveredTime: null,
  ...overrides,
});

const charge = (overrides = {}) => ({
  id: 'ch1',
  cardId: 'c1',
  amountCents: 10000,
  profitCents: 1500,
  date: '2026-03-05',
  time: '12:00',
  note: '',
  deletedAt: null,
  kind: MACHINE_KIND.charge,
  ...overrides,
});

const feed = (overrides = {}) => ({
  id: 'f1',
  cardId: 'c1',
  amountCents: 50000,
  profitCents: 0,
  date: '2026-03-05',
  time: '09:00',
  note: '',
  deletedAt: null,
  kind: MACHINE_KIND.feed,
  source: 'drawer',
  ...overrides,
});

describe('yearly client report', () => {
  it('counts only delivered receipts, in the year of the delivery date', () => {
    const transactions = [
      delivery({ id: 'd1', deliveredDate: '2026-01-04', handedOverCents: 18000 }),
      delivery({ id: 'd2', deliveredDate: '2025-12-31', handedOverCents: 5000, profitCents: 500 }),
      pending({ id: 'p1' }),
    ];
    const report = yearlyClientReport({ year: 2026, wallets, transactions });
    expect(report.totals.count).toBe(1);
    expect(report.totals.handedCents).toBe(18000);
    expect(report.totals.profitCents).toBe(2000);
    expect(report.rows).toHaveLength(1);
  });

  it('splits deliveries per wallet and per month without double counting', () => {
    const transactions = [
      delivery({ id: 'd1', walletId: 'w1', deliveredDate: '2026-03-02' }),
      delivery({ id: 'd2', walletId: 'w1', deliveredDate: '2026-03-20', handedOverCents: 30000, profitCents: 3000 }),
      delivery({ id: 'd3', walletId: 'w2', deliveredDate: '2026-07-01', handedOverCents: 12000, profitCents: 1000 }),
    ];
    const report = yearlyClientReport({ year: 2026, wallets, transactions });
    const first = report.rows.find((row) => row.walletId === 'w1');
    const second = report.rows.find((row) => row.walletId === 'w2');
    expect(first.count).toBe(2);
    expect(first.handedCents).toBe(48000);
    expect(first.profitCents).toBe(5000);
    expect(first.months[2].count).toBe(2);
    expect(first.months[2].handedCents).toBe(48000);
    expect(second.count).toBe(1);
    expect(second.months[6].handedCents).toBe(12000);
    const rowsSum = report.rows.reduce((sum, row) => sum + row.handedCents, 0);
    expect(rowsSum).toBe(report.totals.handedCents);
    expect(report.totals.handedCents).toBe(60000);
    const monthsSum = report.totals.months.reduce((sum, month) => sum + month.handedCents, 0);
    expect(monthsSum).toBe(report.totals.handedCents);
    expect(report.walletMonths.reduce((sum, row) => sum + row.handedCents, 0)).toBe(report.totals.handedCents);
  });

  it('falls back to amount minus profit when the handed amount is missing', () => {
    const report = yearlyClientReport({
      year: 2026,
      wallets,
      transactions: [delivery({ handedOverCents: undefined, amountCents: 25000, profitCents: 2500 })],
    });
    expect(report.totals.handedCents).toBe(22500);
  });

  it('ignores deleted records, legacy transfers and other years', () => {
    const report = yearlyClientReport({
      year: 2026,
      wallets,
      transactions: [
        delivery({ id: 'deleted', deletedAt: '2026-04-01' }),
        { id: 'legacy', type: 'in', walletId: 'w1', amountCents: 9000, date: '2026-05-01', deletedAt: null },
        delivery({ id: 'old', deliveredDate: '2024-05-05' }),
      ],
    });
    expect(report.totals.count).toBe(0);
    expect(report.rows).toHaveLength(0);
    expect(report.totals.months.every((month) => month.handedCents === 0)).toBe(true);
  });

  it('names a wallet that no longer exists instead of dropping the delivery', () => {
    const report = yearlyClientReport({
      year: 2026,
      wallets,
      transactions: [delivery({ walletId: 'gone' })],
    });
    expect(report.rows[0].name).toBe('محفظة غير موجودة');
    expect(report.totals.count).toBe(1);
  });
});

describe('yearly machine report', () => {
  it('counts charges only, and keeps feeds out of the yearly charges', () => {
    const report = yearlyMachineReport({
      year: 2026,
      cards,
      cardTransactions: [charge(), charge({ id: 'ch2', date: '2026-11-11', amountCents: 5000, profitCents: 700 }), feed()],
    });
    expect(report.totals.count).toBe(2);
    expect(report.totals.amountCents).toBe(15000);
    expect(report.totals.profitCents).toBe(2200);
    expect(report.totals.months[10].count).toBe(1);
    expect(report.rows[0].name).toBe('مكنة فوري 1');
  });

  it('keeps a negative profit as a negative integer', () => {
    const report = yearlyMachineReport({
      year: 2026,
      cards,
      cardTransactions: [charge({ profitCents: -500 })],
    });
    expect(report.totals.profitCents).toBe(-500);
  });
});

describe('yearly report year picker', () => {
  it('lists years from the data newest first with the current year included', () => {
    const years = availableYears({
      transactions: [delivery({ deliveredDate: '2024-02-02' }), delivery({ id: 'x', date: '2023-01-01', deliveredDate: '2023-01-02' })],
      cardTransactions: [charge({ date: '2025-06-06' })],
      currentYear: 2026,
    });
    expect(years).toEqual(['2026', '2025', '2024', '2023']);
  });

  it('combines client and machine profit for the year', () => {
    const report = yearlyReport({
      year: 2026,
      wallets,
      cards,
      transactions: [delivery()],
      cardTransactions: [charge()],
      currentYear: 2026,
    });
    expect(report.totalProfitCents).toBe(3500);
    expect(report.client.totals.handedCents).toBe(18000);
    expect(report.machine.totals.amountCents).toBe(10000);
  });
});

describe('yearly Excel export', () => {
  it('writes one workbook with a sheet per report and exact integer cents', () => {
    const report = yearlyReport({
      year: 2026,
      wallets,
      cards,
      transactions: [delivery()],
      cardTransactions: [charge()],
      currentYear: 2026,
    });
    const archive = unzipSync(buildYearlyReportXlsx(report));
    expect(archive['xl/workbook.xml']).toBeTruthy();
    expect(strFromU8(archive['xl/workbook.xml'])).toContain('مكنة فوري');
    const summarySheet = strFromU8(archive['xl/worksheets/sheet1.xml']);
    expect(summarySheet).toContain('rightToLeft="1"');
    expect(summarySheet).toContain('18000');
    expect(summarySheet).toContain('180');
    const monthsSheet = strFromU8(archive['xl/worksheets/sheet3.xml']);
    AR_MONTHS.forEach((label) => expect(monthsSheet).toContain(label));
    expect(Object.keys(archive).filter((name) => name.startsWith('xl/worksheets/'))).toHaveLength(5);
  });
});
