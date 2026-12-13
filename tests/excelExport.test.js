import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { buildTransactionsXlsx } from '../src/lib/excelExport.js';

describe('Arabic Excel export', () => {
  it('creates a readable RTL workbook with exact integer cents and escaped text', () => {
    const bytes = buildTransactionsXlsx([{
      date: '2026-04-03',
      time: '10:30',
      type: 'داخل',
      wallet: 'محفظة <الشغل>',
      amountCents: 1234,
      amount: 12.34,
      counterparty: 'عميل & شريك',
      note: 'تحويل باسم "علي"',
    }]);
    const archive = unzipSync(bytes);
    const sheet = strFromU8(archive['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('rightToLeft="1"');
    expect(sheet).toContain('1234');
    expect(sheet).toContain('12.34');
    expect(sheet).toContain('محفظة &lt;الشغل&gt;');
    expect(sheet).toContain('عميل &amp; شريك');
    expect(archive['xl/workbook.xml']).toBeTruthy();
  });
});
