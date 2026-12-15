/**
 * المبيعات — قسم مستقل تمامًا عن المحافظ والدرج.
 *
 * السجل محفوظ في مجموعة تقفيل المحافظ بمعرّف محفوظ walletId = '__sale__'،
 * وكل بيع على الحساب بيعمل دين في '__debt__' مربوط بالبيع بـ debtId.
 *
 * ربح البيع الكاش بيتحسب في يوم البيع. ربح البيع على الحساب بيتحسب في يوم السداد
 * بنسبة المدفوع، وآخر سداد بياخد الباقي بالظبط عشان المجموع يساوي الربح بالقرش.
 */
import { isValidCents } from './accounting.js';
import { DEBT_METHOD, paymentsOf } from './debts.js';

export const SALE_ACCOUNT_ID = '__sale__';
export const SALE_PAYMENT = { cash: 'cash', credit: 'credit' };
export const SALE_PAYMENT_LABELS = {
  [SALE_PAYMENT.cash]: 'كاش',
  [SALE_PAYMENT.credit]: 'على الحساب',
};

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const orderKey = (record) => `${record?.date || ''}T${record?.time || ''}`;
const inRange = (date, from, to) => Boolean(date) && (!from || date >= from) && (!to || date <= to);
const nameOf = (record) => String(record?.customer || '').trim() || 'عميل بدون اسم';

export const isCreditSale = (sale) => sale?.paymentKind === SALE_PAYMENT.credit;

/** كل المبيعات الحية، الأحدث أولًا. */
export function saleRecords(dailyClosings = []) {
  return live(dailyClosings)
    .filter((record) => record.walletId === SALE_ACCOUNT_ID)
    .sort((left, right) => orderKey(right).localeCompare(orderKey(left)));
}

/**
 * توزيع ربح البيع على الحساب على السدادات: كل سداد بياخد نسبة من الربح
 * بنسبة المدفوع، والمجموع بيساوي ربح البيع بالظبط لما الدين يتقفل.
 */
export function creditProfitAllocation({ sale, payments = [] } = {}) {
  const totalCents = amountOf(sale);
  const profitCents = profitOf(sale);
  let cumulativePaid = 0;
  let cumulativeProfit = 0;
  return paymentsOf(payments, sale?.debtId).map((payment) => {
    cumulativePaid += amountOf(payment);
    const cappedPaid = Math.min(cumulativePaid, totalCents);
    const targetProfit = totalCents > 0 ? Math.round((profitCents * cappedPaid) / totalCents) : profitCents;
    const profit = targetProfit - cumulativeProfit;
    cumulativeProfit = targetProfit;
    return { paymentId: payment.id, date: payment.date, time: payment.time || '', profitCents: profit };
  });
}

/** أحداث الربح: ربح البيع الكاش في يومه، وربح كل سداد في يومه. */
export function saleProfitEvents({ sales = [], payments = [] } = {}) {
  const events = [];
  live(sales).forEach((sale) => {
    if (!isCreditSale(sale)) {
      events.push({
        id: `sale-${sale.id}`,
        kind: 'sale',
        date: sale.date,
        time: sale.time || '',
        profitCents: profitOf(sale),
        amountCents: amountOf(sale),
        customer: nameOf(sale),
        saleId: sale.id,
      });
      return;
    }
    creditProfitAllocation({ sale, payments }).forEach((row) => {
      events.push({
        id: `collect-${row.paymentId}`,
        kind: 'collection',
        date: row.date,
        time: row.time,
        profitCents: row.profitCents,
        amountCents: 0,
        customer: nameOf(sale),
        saleId: sale.id,
        paymentId: row.paymentId,
      });
    });
  });
  return events.sort((left, right) => orderKey(right).localeCompare(orderKey(left)));
}

/** أرقام المبيعات لفترة: إجمالي، كاش، على الحساب، والربح. */
export function salesSummary({ sales = [], payments = [], from = null, to = null } = {}) {
  const rows = live(sales).filter((sale) => inRange(sale.date, from, to));
  const cashSales = rows.filter((sale) => !isCreditSale(sale));
  const creditSales = rows.filter(isCreditSale);
  const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
  const saleDebtIds = new Set(live(sales).filter(isCreditSale).map((sale) => sale.debtId).filter(Boolean));
  const salePayments = live(payments).filter((payment) => saleDebtIds.has(payment.debtId));
  const paidInRange = salePayments.filter((payment) => inRange(payment.date, from, to));
  const cashCollectedCents = sum(paidInRange.filter((payment) => payment.method === DEBT_METHOD.cash), amountOf);
  const walletCollectedCents = sum(paidInRange.filter((payment) => payment.method === DEBT_METHOD.wallet), amountOf);
  const events = saleProfitEvents({ sales: live(sales), payments: salePayments })
    .filter((event) => inRange(event.date, from, to));
  const saleProfitCents = sum(events.filter((event) => event.kind === 'sale'), (event) => event.profitCents);
  const collectionProfitCents = sum(events.filter((event) => event.kind === 'collection'), (event) => event.profitCents);
  return {
    from,
    to,
    count: rows.length,
    totalCents: sum(rows, amountOf),
    cashSalesCents: sum(cashSales, amountOf),
    creditSalesCents: sum(creditSales, amountOf),
    cashCollectedCents,
    walletCollectedCents,
    cashFromSalesCents: sum(cashSales, amountOf) + cashCollectedCents,
    saleProfitCents,
    collectionProfitCents,
    profitCents: saleProfitCents + collectionProfitCents,
    sales: rows.slice().sort((left, right) => orderKey(right).localeCompare(orderKey(left))),
    events,
  };
}
