/**
 * التقرير السنوي — تسليمات العملاء لكل محفظة ولكل شهر، وشحنات مكنة فوري.
 *
 * كل المبالغ بالقروش كأعداد صحيحة، والجمع يتم على أعداد صحيحة فقط.
 * التسليم يُحسب في سنة تاريخ التسليم (deliveredDate)، وليس سنة التحويل.
 * أي حركة قديمة لا تحمل clientKind أو kind لا تدخل في التقرير إطلاقًا.
 */
import { isValidCents } from './accounting.js';
import { handedCentsOf, isReceivedReceipt } from './clientTransfers.js';
import { isMachineCharge } from './machine.js';

export const AR_MONTHS = [
  'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
  'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر',
];

const live = (records = []) => records.filter((record) => record && !record.deletedAt);
const handedOf = (transaction) => {
  const cents = handedCentsOf(transaction);
  return isValidCents(cents) ? cents : 0;
};
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const yearOf = (date) => (date ? String(date).slice(0, 4) : '');
const monthOf = (date) => Number(String(date).slice(5, 7));

export const emptyMonths = () => AR_MONTHS.map((label, index) => ({
  month: index + 1,
  label,
  count: 0,
  handedCents: 0,
  amountCents: 0,
  profitCents: 0,
}));

/** كل السنوات اللي فيها أي حركة، مع السنة الحالية دايمًا. */
export function availableYears({ transactions = [], cardTransactions = [], currentYear }) {
  const years = new Set([String(currentYear)]);
  [...live(transactions), ...live(cardTransactions)].forEach((record) => {
    const year = yearOf(record.date);
    if (year) years.add(year);
    if (record.deliveredDate) years.add(yearOf(record.deliveredDate));
  });
  return [...years].filter((year) => /^\d{4}$/.test(year)).sort((left, right) => right.localeCompare(left));
}

/** تسليمات العملاء في سنة، لكل محفظة ولكل شهر. */
export function yearlyClientReport({ year, wallets = [], transactions = [] }) {
  const target = String(year);
  const rowsById = new Map();
  const totalMonths = emptyMonths();
  let count = 0;
  let handedCents = 0;
  let profitCents = 0;

  live(transactions)
    .filter(isReceivedReceipt)
    .filter((transaction) => yearOf(transaction.deliveredDate) === target)
    .forEach((transaction) => {
      const walletId = transaction.walletId || '';
      if (!rowsById.has(walletId)) {
        rowsById.set(walletId, {
          walletId,
          name: '',
          count: 0,
          handedCents: 0,
          profitCents: 0,
          months: emptyMonths(),
        });
      }
      const row = rowsById.get(walletId);
      const month = monthOf(transaction.deliveredDate);
      const handed = handedOf(transaction);
      const profit = profitOf(transaction);
      row.count += 1;
      row.handedCents += handed;
      row.profitCents += profit;
      if (month >= 1 && month <= 12) {
        const cell = row.months[month - 1];
        cell.count += 1;
        cell.handedCents += handed;
        cell.profitCents += profit;
        const total = totalMonths[month - 1];
        total.count += 1;
        total.handedCents += handed;
        total.profitCents += profit;
      }
      count += 1;
      handedCents += handed;
      profitCents += profit;
    });

  const nameOf = (walletId) => wallets.find((wallet) => wallet.id === walletId)?.name || 'محفظة غير موجودة';
  const rows = [...rowsById.values()]
    .map((row) => ({ ...row, name: nameOf(row.walletId) }))
    .sort((left, right) => right.handedCents - left.handedCents || left.name.localeCompare(right.name, 'ar'));

  const walletMonths = rows.flatMap((row) => row.months
    .filter((month) => month.count > 0)
    .map((month) => ({
      walletId: row.walletId,
      wallet: row.name,
      month: month.month,
      label: month.label,
      count: month.count,
      handedCents: month.handedCents,
      profitCents: month.profitCents,
    })));

  return {
    year: Number(target),
    rows,
    walletMonths,
    totals: { count, handedCents, profitCents, months: totalMonths },
  };
}

/** شحنات مكنة فوري في سنة، لكل مكنة ولكل شهر. */
export function yearlyMachineReport({ year, cards = [], cardTransactions = [] }) {
  const target = String(year);
  const rowsById = new Map();
  const totalMonths = emptyMonths();
  let count = 0;
  let amountCents = 0;
  let profitCents = 0;

  live(cardTransactions)
    .filter(isMachineCharge)
    .filter((transaction) => yearOf(transaction.date) === target)
    .forEach((transaction) => {
      const cardId = transaction.cardId || '';
      if (!rowsById.has(cardId)) {
        rowsById.set(cardId, {
          cardId,
          name: '',
          count: 0,
          amountCents: 0,
          profitCents: 0,
          months: emptyMonths(),
        });
      }
      const row = rowsById.get(cardId);
      const month = monthOf(transaction.date);
      const amount = amountOf(transaction);
      const profit = profitOf(transaction);
      row.count += 1;
      row.amountCents += amount;
      row.profitCents += profit;
      if (month >= 1 && month <= 12) {
        const cell = row.months[month - 1];
        cell.count += 1;
        cell.amountCents += amount;
        cell.profitCents += profit;
        const total = totalMonths[month - 1];
        total.count += 1;
        total.amountCents += amount;
        total.profitCents += profit;
      }
      count += 1;
      amountCents += amount;
      profitCents += profit;
    });

  const nameOf = (cardId) => cards.find((card) => card.id === cardId)?.name || 'مكنة غير موجودة';
  const rows = [...rowsById.values()]
    .map((row) => ({ ...row, name: nameOf(row.cardId) }))
    .sort((left, right) => right.amountCents - left.amountCents || left.name.localeCompare(right.name, 'ar'));

  return {
    year: Number(target),
    rows,
    totals: { count, amountCents, profitCents, months: totalMonths },
  };
}

/** التقرير الكامل لسنة واحدة: العملاء + المكنة + السنوات المتاحة. */
export function yearlyReport({ year, wallets = [], cards = [], transactions = [], cardTransactions = [], currentYear }) {
  const client = yearlyClientReport({ year, wallets, transactions });
  const machine = yearlyMachineReport({ year, cards, cardTransactions });
  return {
    year: Number(year),
    client,
    machine,
    years: availableYears({ transactions, cardTransactions, currentYear }),
    totalProfitCents: client.totals.profitCents + machine.totals.profitCents,
  };
}
