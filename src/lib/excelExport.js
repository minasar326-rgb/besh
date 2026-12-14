import { strToU8, zipSync } from 'fflate';
import { AR_MONTHS } from './yearlyReport.js';

const columns = [
  { title: 'التاريخ', key: 'date', width: 15 },
  { title: 'الوقت', key: 'time', width: 10 },
  { title: 'النوع', key: 'type', width: 18 },
  { title: 'المحفظة', key: 'wallet', width: 28 },
  { title: 'المبلغ بالقروش', key: 'amountCents', width: 17 },
  { title: 'المبلغ بالجنيه', key: 'amount', width: 17 },
  { title: 'الطرف الآخر', key: 'counterparty', width: 24 },
  { title: 'ملاحظات', key: 'note', width: 40 },
];

const xmlEscape = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

function columnName(index) {
  let name = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    name = String.fromCharCode(65 + ((value - 1) % 26)) + name;
  }
  return name;
}

function cellXml(reference, value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${reference}"><v>${value}</v></c>`;
  }
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value ?? '')}</t></is></c>`;
}

export function buildTransactionsXlsx(transactions) {
  const rows = [
    columns.map((column) => column.title),
    ...transactions.map((transaction) => columns.map((column) => transaction[column.key] ?? '')),
  ];
  const rowXml = rows.map((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    return `<row r="${rowNumber}">${row.map((value, columnIndex) => cellXml(`${columnName(columnIndex)}${rowNumber}`, value)).join('')}</row>`;
  }).join('');
  const colsXml = columns.map((column, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${column.width}" customWidth="1"/>`,
  ).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><cols>${colsXml}</cols><sheetData>${rowXml}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="العمليات" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  };
  return zipSync(files, { level: 6 });
}


const SHEET_NAME_MAX = 31;

function sheetName(value, index) {
  const cleaned = String(value || `ورقة${index + 1}`).replace(/[[\]:*?/\\]/g, ' ').trim();
  return (cleaned || `ورقة${index + 1}`).slice(0, SHEET_NAME_MAX);
}

function sheetBody(columns, rows) {
  const header = columns.map((column) => column.title);
  const allRows = [header, ...rows];
  const rowXml = allRows.map((row, rowIndex) => {
    const rowNumber = rowIndex + 1;
    return `<row r="${rowNumber}">${columns.map((column, columnIndex) => cellXml(`${columnName(columnIndex)}${rowNumber}`, row[columnIndex] ?? '')).join('')}</row>`;
  }).join('');
  const colsXml = columns.map((column, index) =>
    `<col min="${index + 1}" max="${index + 1}" width="${column.width || 18}" customWidth="1"/>`,
  ).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0" rightToLeft="1"/></sheetViews><cols>${colsXml}</cols><sheetData>${rowXml}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}

/** ملف Excel بصفحات متعددة، كل صفحة بعناوينها وصفوفها. */
export function buildSheetsXlsx(sheets) {
  if (!Array.isArray(sheets) || sheets.length === 0) throw new Error('لا توجد بيانات لتصديرها.');
  const names = sheets.map((sheet, index) => sheetName(sheet.name, index));
  const files = {};
  const overrides = sheets.map((sheet, index) =>
    `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join('');
  files['[Content_Types].xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${overrides}</Types>`);
  files['_rels/.rels'] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  const sheetEntries = names.map((name, index) =>
    `<sheet name="${xmlEscape(name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
  ).join('');
  files['xl/workbook.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${sheetEntries}</sheets></workbook>`);
  const relationships = sheets.map((sheet, index) =>
    `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join('');
  files['xl/_rels/workbook.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`);
  sheets.forEach((sheet, index) => {
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(sheetBody(sheet.columns, sheet.rows || []));
  });
  return zipSync(files, { level: 6 });
}

const money = (cents) => (Number.isSafeInteger(cents) ? cents / 100 : 0);

/** تقرير سنة كاملة: ملخص، محافظ، شهور، محفظة وشهر، مكنة فوري. */
export function buildYearlyReportXlsx(report) {
  const client = report.client;
  const machine = report.machine;
  const summary = [
    ['تسليمات العملاء', client.totals.count, client.totals.handedCents, money(client.totals.handedCents), client.totals.profitCents, money(client.totals.profitCents)],
    ['شحنات مكنة فوري', machine.totals.count, machine.totals.amountCents, money(machine.totals.amountCents), machine.totals.profitCents, money(machine.totals.profitCents)],
    ['إجمالي الربح', '', '', '', report.totalProfitCents, money(report.totalProfitCents)],
  ];
  const summaryColumns = [
    { title: 'البند', width: 24 },
    { title: 'العدد', width: 10 },
    { title: 'المبلغ بالقروش', width: 17 },
    { title: 'المبلغ بالجنيه', width: 17 },
    { title: 'الربح بالقروش', width: 17 },
    { title: 'الربح بالجنيه', width: 17 },
  ];
  const walletColumns = [
    { title: 'المحفظة', width: 30 },
    { title: 'عدد التسليمات', width: 14 },
    { title: 'المسلَّم بالقروش', width: 18 },
    { title: 'المسلَّم بالجنيه', width: 18 },
    { title: 'الربح بالقروش', width: 17 },
    { title: 'الربح بالجنيه', width: 17 },
  ];
  const walletRows = client.rows.map((row) => [
    row.name, row.count, row.handedCents, money(row.handedCents), row.profitCents, money(row.profitCents),
  ]);
  walletRows.push([
    'الإجمالي', client.totals.count, client.totals.handedCents, money(client.totals.handedCents),
    client.totals.profitCents, money(client.totals.profitCents),
  ]);
  const monthColumns = [
    { title: 'الشهر', width: 12 },
    { title: 'تسليمات العملاء', width: 15 },
    { title: 'المسلَّم بالقروش', width: 18 },
    { title: 'المسلَّم بالجنيه', width: 18 },
    { title: 'ربح التسليمات بالقروش', width: 21 },
    { title: 'ربح التسليمات بالجنيه', width: 21 },
    { title: 'شحنات المكنة', width: 14 },
    { title: 'مبلغ الشحن بالقروش', width: 19 },
    { title: 'مبلغ الشحن بالجنيه', width: 19 },
    { title: 'ربح المكنة بالقروش', width: 19 },
    { title: 'ربح المكنة بالجنيه', width: 19 },
  ];
  const monthRows = AR_MONTHS.map((label, index) => {
    const clientMonth = client.totals.months[index];
    const machineMonth = machine.totals.months[index];
    return [
      label,
      clientMonth.count, clientMonth.handedCents, money(clientMonth.handedCents),
      clientMonth.profitCents, money(clientMonth.profitCents),
      machineMonth.count, machineMonth.amountCents, money(machineMonth.amountCents),
      machineMonth.profitCents, money(machineMonth.profitCents),
    ];
  });
  monthRows.push([
    'الإجمالي',
    client.totals.count, client.totals.handedCents, money(client.totals.handedCents),
    client.totals.profitCents, money(client.totals.profitCents),
    machine.totals.count, machine.totals.amountCents, money(machine.totals.amountCents),
    machine.totals.profitCents, money(machine.totals.profitCents),
  ]);
  const walletMonthColumns = [
    { title: 'المحفظة', width: 30 },
    { title: 'الشهر', width: 12 },
    { title: 'عدد التسليمات', width: 14 },
    { title: 'المسلَّم بالقروش', width: 18 },
    { title: 'المسلَّم بالجنيه', width: 18 },
    { title: 'الربح بالقروش', width: 17 },
    { title: 'الربح بالجنيه', width: 17 },
  ];
  const walletMonthRows = client.walletMonths.map((row) => [
    row.wallet, row.label, row.count, row.handedCents, money(row.handedCents), row.profitCents, money(row.profitCents),
  ]);
  const machineColumns = [
    { title: 'المكنة', width: 30 },
    { title: 'عدد الشحنات', width: 14 },
    { title: 'مبلغ الشحن بالقروش', width: 19 },
    { title: 'مبلغ الشحن بالجنيه', width: 19 },
    { title: 'الربح بالقروش', width: 17 },
    { title: 'الربح بالجنيه', width: 17 },
  ];
  const machineRows = machine.rows.map((row) => [
    row.name, row.count, row.amountCents, money(row.amountCents), row.profitCents, money(row.profitCents),
  ]);
  machineRows.push([
    'الإجمالي', machine.totals.count, machine.totals.amountCents, money(machine.totals.amountCents),
    machine.totals.profitCents, money(machine.totals.profitCents),
  ]);
  return buildSheetsXlsx([
    { name: `ملخص ${report.year}`, columns: summaryColumns, rows: summary },
    { name: 'المحافظ', columns: walletColumns, rows: walletRows },
    { name: 'الشهور', columns: monthColumns, rows: monthRows },
    { name: 'محفظة وشهر', columns: walletMonthColumns, rows: walletMonthRows },
    { name: 'مكنة فوري', columns: machineColumns, rows: machineRows },
  ]);
}
