/**
 * الشكك — فلوس على العملاء (دين للعميل عندي).
 *
 * كل السجلات محفوظة في مجموعة تقفيل المحافظ بمعرّفات محفوظة، بدون أي مجموعة جديدة
 * في Firestore وبدون تغيير القواعد:
 *   walletId = '__debt__'     → دين واحد (العميل عليه مبلغ).
 *   walletId = '__debtpay__'  → سداد واحد (كاش أو من محفظة) مربوط بالدين.
 *
 * الدين بيتقفل لما المدفوع يساوي المبلغ. كل المبالغ بالقروش كأعداد صحيحة.
 */
import { isValidCents } from './accounting.js';

export const DEBT_ACCOUNT_ID = '__debt__';
export const DEBT_PAYMENT_ACCOUNT_ID = '__debtpay__';

export const DEBT_SOURCE = { sale: 'sale', delivery: 'delivery', other: 'other' };
export const DEBT_SOURCE_LABELS = {
  [DEBT_SOURCE.sale]: 'بيع على الحساب',
  [DEBT_SOURCE.delivery]: 'تسليم على الحساب',
  [DEBT_SOURCE.other]: 'دين',
};

export const DEBT_METHOD = { cash: 'cash', wallet: 'wallet' };
export const DEBT_METHOD_LABELS = {
  [DEBT_METHOD.cash]: 'كاش (على الدرج)',
  [DEBT_METHOD.wallet]: 'من محفظة',
};

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const orderKey = (record) => `${record?.date || ''}T${record?.time || ''}`;

/** اسم العميل كما اتكتب، أو وصف افتراضي لو فاضي. */
export const customerNameOf = (record) => String(record?.customer || '').trim() || 'عميل بدون اسم';

/** كل الديون الحية، الأقدم أولًا. */
export function debtRecords(dailyClosings = []) {
  return live(dailyClosings)
    .filter((record) => record.walletId === DEBT_ACCOUNT_ID)
    .sort((left, right) => orderKey(left).localeCompare(orderKey(right)));
}

/** كل السدادات الحية، الأقدم أولًا. */
export function debtPaymentRecords(dailyClosings = []) {
  return live(dailyClosings)
    .filter((record) => record.walletId === DEBT_PAYMENT_ACCOUNT_ID)
    .sort((left, right) => orderKey(left).localeCompare(orderKey(right)));
}

export function paymentsOf(payments = [], debtId) {
  return live(payments)
    .filter((payment) => payment.debtId === debtId)
    .sort((left, right) => orderKey(left).localeCompare(orderKey(right)));
}

/** حالة الدين: المبلغ، المدفوع، والباقي. */
export function debtState(debt, payments = []) {
  const amountCents = amountOf(debt);
  const paidCents = paymentsOf(payments, debt.id).reduce((sum, payment) => sum + amountOf(payment), 0);
  const openCents = Math.max(0, amountCents - paidCents);
  return {
    amountCents,
    paidCents,
    openCents,
    closed: openCents === 0,
    overPaidCents: Math.max(0, paidCents - amountCents),
  };
}

/** ديون لسه فيها باقي، ومعاها حالتها. */
export function openDebts({ debts = [], payments = [] } = {}) {
  return live(debts)
    .map((debt) => ({ debt, state: debtState(debt, payments) }))
    .filter((row) => !row.state.closed);
}

/** إجمالي اللي على العملاء. */
export function totalOwedCents({ debts = [], payments = [] } = {}) {
  return openDebts({ debts, payments }).reduce((sum, row) => sum + row.state.openCents, 0);
}

/** ملخص لكل عميل: عليه كام، دفع كام، وكام دين. */
export function customerSummary({ debts = [], payments = [] } = {}) {
  const map = new Map();
  live(debts).forEach((debt) => {
    const customer = customerNameOf(debt);
    const state = debtState(debt, payments);
    const current = map.get(customer) || { customer, amountCents: 0, paidCents: 0, owedCents: 0, count: 0, openCount: 0 };
    current.amountCents += state.amountCents;
    current.paidCents += state.paidCents;
    current.owedCents += state.openCents;
    current.count += 1;
    if (!state.closed) current.openCount += 1;
    map.set(customer, current);
  });
  return Array.from(map.values()).sort((left, right) => right.owedCents - left.owedCents
    || left.customer.localeCompare(right.customer, 'ar'));
}

/** كشف حساب عميل: كل دين (+) وكل سداد (−) والباقي بعد كل سطر. */
export function customerStatement({ customer, debts = [], payments = [] } = {}) {
  const mine = live(debts).filter((debt) => customerNameOf(debt) === customer);
  const ids = new Set(mine.map((debt) => debt.id));
  const rows = [
    ...mine.map((debt) => ({
      id: debt.id,
      kind: 'charge',
      date: debt.date,
      time: debt.time || '',
      amountCents: amountOf(debt),
      label: DEBT_SOURCE_LABELS[debt.source] || DEBT_SOURCE_LABELS[DEBT_SOURCE.other],
      note: debt.note || '',
      debtId: debt.id,
    })),
    ...live(payments).filter((payment) => ids.has(payment.debtId)).map((payment) => ({
      id: payment.id,
      kind: 'payment',
      date: payment.date,
      time: payment.time || '',
      amountCents: amountOf(payment),
      label: `سداد ${DEBT_METHOD_LABELS[payment.method] || ''}`.trim(),
      note: payment.note || '',
      debtId: payment.debtId,
    })),
  ].sort((left, right) => orderKey(left).localeCompare(orderKey(right)) || left.kind.localeCompare(right.kind));
  let balanceCents = 0;
  const withBalance = rows.map((row) => {
    balanceCents += row.kind === 'charge' ? row.amountCents : -row.amountCents;
    return { ...row, balanceCents };
  });
  return {
    customer,
    rows: withBalance,
    amountCents: mine.reduce((sum, debt) => sum + amountOf(debt), 0),
    paidCents: live(payments).filter((payment) => ids.has(payment.debtId)).reduce((sum, payment) => sum + amountOf(payment), 0),
    owedCents: Math.max(0, balanceCents),
    debts: mine,
  };
}

/** أسماء العملاء اللي عليهم شكك، لاقتراحها في النماذج. */
export function customerNames({ debts = [], sales = [] } = {}) {
  const names = new Set();
  live(debts).forEach((debt) => { const name = customerNameOf(debt); if (name) names.add(name); });
  sales.forEach((sale) => { const name = customerNameOf(sale); if (name && name !== 'عميل بدون اسم') names.add(name); });
  return Array.from(names).sort((left, right) => left.localeCompare(right, 'ar'));
}

/** أثر السداد الكاش على الدرج في يوم السداد. */
export function drawerDebtPayments({ payments = [], date }) {
  return live(payments)
    .filter((payment) => payment.method === DEBT_METHOD.cash && payment.date === date)
    .map((payment) => ({
      id: `debtpay-${payment.id}`,
      kind: 'debtpay',
      label: `سداد من ${customerNameOf(payment)}`,
      amountCents: amountOf(payment),
    }));
}
