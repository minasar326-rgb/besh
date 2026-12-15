/**
 * ملخص الرئيسية: أرقام الفترة (النهارده / الأسبوع / الشهر) وآخر المكاسب.
 *
 * كل المبالغ بالقروش كأعداد صحيحة. الحساب من كل الحركات الحية، فالتسليم الملغي
 * (اللي رجع receiptStatus = pending) ما بيتحسبش مكسب ولا تسليم.
 */
import { isValidCents } from './accounting.js';
import { isClientReceive, isReceivedReceipt, pendingReceipts, RECEIPT_STATUS } from './clientTransfers.js';
import { isMachineCharge } from './machine.js';

export const PERIOD = { day: 'day', week: 'week', month: 'month' };

const DAY_MS = 86400000;
const toDate = (value) => new Date(`${value}T12:00:00`);
const isoDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

/** مدى الفترة: اليوم نفسه، آخر ٧ أيام ending في اليوم، أو شهر اليوم كامل. */
export function periodRange(date, period = PERIOD.day) {
  if (period === PERIOD.week) {
    const end = toDate(date);
    const start = new Date(end.getTime() - 6 * DAY_MS);
    return { from: isoDate(start), to: isoDate(end) };
  }
  if (period === PERIOD.month) {
    const end = toDate(date);
    const first = new Date(end.getFullYear(), end.getMonth(), 1, 12);
    const last = new Date(end.getFullYear(), end.getMonth() + 1, 0, 12);
    return { from: isoDate(first), to: isoDate(last) };
  }
  return { from: date, to: date };
}

const inRange = (date, from, to) => Boolean(date) && date >= from && date <= to;
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const live = (records = []) => records.filter((record) => record && !record.deletedAt);

/** المكسب كأحداث: كل تسليم له ربح، وكل شحن مكنة له ربح. */
export function profitEvents({ transactions = [], cardTransactions = [], wallets = [], cards = [] }) {
  const walletName = (id) => wallets.find((wallet) => wallet.id === id)?.name || 'محفظة غير نشطة';
  const cardName = (id) => cards.find((card) => card.id === id)?.name || 'فوري';
  const deliveries = live(transactions)
    .filter((transaction) => isReceivedReceipt(transaction) && profitOf(transaction) > 0)
    .map((transaction) => ({
      id: `delivery-${transaction.id}`,
      kind: 'delivery',
      date: transaction.deliveredDate || transaction.date,
      time: transaction.deliveredTime || transaction.time || '',
      profitCents: profitOf(transaction),
      amountCents: amountOf(transaction),
      name: transaction.counterparty || 'عميل بدون اسم',
      walletId: transaction.walletId,
      walletName: walletName(transaction.walletId),
    }));
  const charges = live(cardTransactions)
    .filter((transaction) => isMachineCharge(transaction) && profitOf(transaction) !== 0)
    .map((transaction) => ({
      id: `machine-${transaction.id}`,
      kind: 'machine',
      date: transaction.date,
      time: transaction.time || '',
      profitCents: profitOf(transaction),
      amountCents: amountOf(transaction),
      name: cardName(transaction.cardId),
      walletId: null,
      walletName: '',
    }));
  return [...deliveries, ...charges]
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
}

export function profitEventsInRange(options, { from, to }) {
  return profitEvents(options).filter((event) => inRange(event.date, from, to));
}

/** أرقام الرئيسية لفترة واحدة. */
export function homeSummary({
  transactions = [], cardTransactions = [], wallets = [], date, period = PERIOD.day,
  walletsTotalCents = 0, machineCents = 0, drawerCents = 0,
}) {
  const { from, to } = periodRange(date, period);
  const liveTransactions = live(transactions);
  const inPeriod = liveTransactions.filter((transaction) => inRange(transaction.date, from, to));

  const incomingCents = inPeriod.filter((transaction) => transaction.type === 'in').reduce((sum, transaction) => sum + amountOf(transaction), 0);
  const outgoingCents = inPeriod.filter((transaction) => transaction.type === 'out').reduce((sum, transaction) => sum + amountOf(transaction), 0);

  const byWallet = new Map();
  inPeriod.filter((transaction) => transaction.type === 'in').forEach((transaction) => {
    byWallet.set(transaction.walletId, (byWallet.get(transaction.walletId) || 0) + amountOf(transaction));
  });

  const deliveries = liveTransactions.filter((transaction) => isReceivedReceipt(transaction) && inRange(transaction.deliveredDate, from, to));
  const deliveredCents = deliveries.reduce((sum, transaction) => sum + amountOf(transaction), 0);
  const deliveryProfitCents = deliveries.reduce((sum, transaction) => sum + profitOf(transaction), 0);

  const pending = pendingReceipts(liveTransactions);
  const pendingCents = pending.reduce((sum, transaction) => sum + amountOf(transaction), 0);

  const machineProfitCents = live(cardTransactions)
    .filter((transaction) => isMachineCharge(transaction) && inRange(transaction.date, from, to))
    .reduce((sum, transaction) => sum + profitOf(transaction), 0);

  return {
    from,
    to,
    wallets,
    incomingCents,
    outgoingCents,
    incomingByWallet: byWallet,
    deliveredCount: deliveries.length,
    deliveredCents,
    pendingCount: pending.length,
    pendingCents,
    deliveryProfitCents,
    machineProfitCents,
    profitCents: deliveryProfitCents + machineProfitCents,
    balances: { walletsCents: walletsTotalCents, machineCents, drawerCents },
    periodTransactions: inPeriod,
    deliveries,
    pending,
  };
}


/** سلسلة يوم بيوم لآخر نافذة أيام، بنفس مصادر أرقام الرئيسية. */
export function dailySeries({ transactions = [], cardTransactions = [], date, days = 14 }) {
  const end = toDate(date);
  const liveTransactions = live(transactions);
  const liveCardTransactions = live(cardTransactions);
  const dates = [];
  for (let index = days - 1; index >= 0; index -= 1) {
    dates.push(isoDate(new Date(end.getTime() - index * DAY_MS)));
  }
  return dates.map((day) => {
    const dayTransactions = liveTransactions.filter((transaction) => transaction.date === day);
    const deliveries = liveTransactions.filter((transaction) => isReceivedReceipt(transaction) && transaction.deliveredDate === day);
    const incomingCents = dayTransactions.filter((transaction) => transaction.type === 'in').reduce((sum, transaction) => sum + amountOf(transaction), 0);
    const outgoingCents = dayTransactions.filter((transaction) => transaction.type === 'out').reduce((sum, transaction) => sum + amountOf(transaction), 0);
    const deliveredCents = deliveries.reduce((sum, transaction) => sum + amountOf(transaction), 0);
    const deliveryProfitCents = deliveries.reduce((sum, transaction) => sum + profitOf(transaction), 0);
    const machineProfitCents = liveCardTransactions
      .filter((transaction) => isMachineCharge(transaction) && transaction.date === day)
      .reduce((sum, transaction) => sum + profitOf(transaction), 0);
    return {
      date: day,
      incomingCents,
      outgoingCents,
      deliveredCount: deliveries.length,
      deliveredCents,
      deliveryProfitCents,
      machineProfitCents,
      profitCents: deliveryProfitCents + machineProfitCents,
    };
  });
}

/** إجمالي الأيام المختارة من السلسلة. */
export function seriesTotals(series = [], selectedDates = []) {
  const picked = new Set(selectedDates);
  const rows = series.filter((row) => picked.has(row.date));
  const sum = (pick) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    days: rows.length,
    profitCents: sum((row) => row.profitCents),
    deliveryProfitCents: sum((row) => row.deliveryProfitCents),
    machineProfitCents: sum((row) => row.machineProfitCents),
    incomingCents: sum((row) => row.incomingCents),
    outgoingCents: sum((row) => row.outgoingCents),
    deliveredCents: sum((row) => row.deliveredCents),
    deliveredCount: sum((row) => row.deliveredCount),
  };
}

/** نص قصير لسطر المكسب: «كسبت ٢٠ من تسليم ٢٠٠ لمينا (فودافون كاش)». */
export function profitEventLabel(event, formatMoney) {
  const profit = formatMoney(event.profitCents);
  if (event.kind === 'delivery') {
    return `كسبت ${profit} من تسليم ${formatMoney(event.amountCents)} لـ${event.name} (${event.walletName})`;
  }
  return `كسبت ${profit} من شحن ${formatMoney(event.amountCents)} من فوري`;
}

export { RECEIPT_STATUS, isClientReceive };
