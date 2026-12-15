/**
 * حركات العملاء — كل المبالغ بالقروش كأعداد صحيحة.
 *
 * clientKind = 'receive': تحويل جاي من عميل دخل المحفظة، والعميل مستحق له كاش.
 *   receiptStatus = 'pending'  → لسه ما استلمش (المبلغ مستحق له).
 *   receiptStatus = 'received' → تم التسليم في deliveredDate، والمبلغ المسلَّم handedOverCents.
 * clientKind = 'send': تحويل رايح لعميل؛ الفلوس كاش في الدرج بمقدار المبلغ + الربح.
 *
 * أي حركة قديمة لا تحمل clientKind لا تُحسب ضمن حركات العملاء إطلاقًا.
 */
import { isValidCents } from './accounting.js';

export const CLIENT_KIND = { receive: 'receive', send: 'send' };
export const RECEIPT_STATUS = { pending: 'pending', received: 'received' };

/** معرّف محفوظ لسجل الدرج اليومي داخل مجموعة تقفيل المحافظ. */
export const DRAWER_ACCOUNT_ID = '__drawer__';

const live = (records = []) => records.filter((record) => record && !record.deletedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const orderKey = (record, dateField = 'date', timeField = 'time') => `${record?.[dateField] || ''}T${record?.[timeField] || ''}`;

export const isClientReceive = (transaction) => Boolean(transaction) && transaction.clientKind === CLIENT_KIND.receive;
export const isClientSend = (transaction) => Boolean(transaction) && transaction.clientKind === CLIENT_KIND.send;
export const isClientTransfer = (transaction) => isClientReceive(transaction) || isClientSend(transaction);
export const isReceivedReceipt = (transaction) => isClientReceive(transaction) && transaction.receiptStatus === RECEIPT_STATUS.received;
/** تحويل قديم اتعلّم إنه مش محتاج تسليم — بيتشال من قائمة المنتظرين ويرجع بزرار. */
export const isDeliverySkipped = (transaction) => Boolean(transaction) && Boolean(transaction.deliverySkippedAt);
export const isPendingReceipt = (transaction) => isClientReceive(transaction)
  && transaction.receiptStatus !== RECEIPT_STATUS.received
  && !isDeliverySkipped(transaction);

export const clientStatusLabel = (transaction) => {
  if (!isClientReceive(transaction)) return '';
  return isReceivedReceipt(transaction) ? 'تم التسليم' : 'لم يُستلم';
};

/** المبلغ المسلَّم للعميل: المحفوظ إن وُجد، وإلا المبلغ ناقص الربح. */
export function handedCentsOf(transaction) {
  if (Number.isSafeInteger(transaction?.handedOverCents) && transaction.handedOverCents >= 0) return transaction.handedOverCents;
  const handed = amountOf(transaction) - profitOf(transaction);
  return handed > 0 ? handed : 0;
}

/** يقسم مبلغ التحويل إلى ربح ومسلَّم، ويرفض أي قسمة غير صحيحة. */
export function deliverySplit(amountCents, profitCents) {
  if (!isValidCents(amountCents) || amountCents <= 0) throw new Error('مبلغ التحويل غير صحيح.');
  if (!Number.isSafeInteger(profitCents) || profitCents < 0) throw new Error('اكتب ربحًا صحيحًا أو صفرًا.');
  if (profitCents > amountCents) throw new Error('الربح أكبر من مبلغ التحويل.');
  return { amountCents, profitCents, handedOverCents: amountCents - profitCents };
}

export function pendingReceipts(transactions) {
  return live(transactions).filter(isPendingReceipt)
    .sort((left, right) => orderKey(left).localeCompare(orderKey(right)));
}

/** التحويلات اللي اتعلّمت «مش للتسليم» — بتظهر لوحدها عشان تقدر ترجّعها. */
export function skippedReceipts(transactions) {
  return live(transactions)
    .filter((transaction) => isClientReceive(transaction) && !isReceivedReceipt(transaction) && isDeliverySkipped(transaction))
    .sort((left, right) => orderKey(left).localeCompare(orderKey(right)));
}

/** إجمالي المبالغ اللي لسه ما اتسلمتش لكل محفظة على حدة. */
export function pendingByWallet(transactions) {
  return pendingReceipts(transactions).reduce((map, transaction) => {
    const current = map.get(transaction.walletId) || { count: 0, amountCents: 0 };
    map.set(transaction.walletId, { count: current.count + 1, amountCents: current.amountCents + amountOf(transaction) });
    return map;
  }, new Map());
}

export function receivedReceipts(transactions) {
  return live(transactions).filter(isReceivedReceipt)
    .sort((left, right) => orderKey(right, 'deliveredDate', 'deliveredTime').localeCompare(orderKey(left, 'deliveredDate', 'deliveredTime')));
}

export function clientReceipts(transactions) {
  return live(transactions).filter(isClientReceive);
}

/** إجمالي المبالغ المستحقة للعملاء الذين لم يستلموا بعد. */
export function owedToClientsCents(transactions) {
  return pendingReceipts(transactions).reduce((sum, transaction) => sum + amountOf(transaction), 0);
}

export function clientDaySummary(transactions, date) {
  const todays = clientReceipts(transactions).filter((transaction) => transaction.date === date);
  const received = todays.filter(isReceivedReceipt);
  const left = todays.filter(isPendingReceipt);
  const total = (list) => list.reduce((sum, transaction) => sum + amountOf(transaction), 0);
  return {
    count: todays.length,
    amountCents: total(todays),
    receivedCount: received.length,
    receivedAmountCents: total(received),
    leftCount: left.length,
    leftAmountCents: total(left),
  };
}

export function deliveriesOn(transactions, date) {
  return live(transactions)
    .filter((transaction) => isReceivedReceipt(transaction) && transaction.deliveredDate === date)
    .sort((left, right) => orderKey(left, 'deliveredDate', 'deliveredTime').localeCompare(orderKey(right, 'deliveredDate', 'deliveredTime')));
}

/** أرباح العملاء: ربح التسليمات في يوم التسليم، وربح التحويلات الرايحة في يومها. */
export function clientProfitCents(transactions, { from = null, to = null } = {}) {
  const inRange = (date) => Boolean(date) && (!from || date >= from) && (!to || date <= to);
  return live(transactions).reduce((sum, transaction) => {
    if (isReceivedReceipt(transaction) && inRange(transaction.deliveredDate)) return sum + profitOf(transaction);
    if (isClientSend(transaction) && inRange(transaction.date)) return sum + profitOf(transaction);
    return sum;
  }, 0);
}

/** حركات الكاش في الدرج الناتجة عن العملاء في تاريخ معيّن. */
export function drawerClientMovements({ transactions = [], date }) {
  const rows = [];
  live(transactions).forEach((transaction) => {
    if (isClientSend(transaction) && transaction.date === date) {
      rows.push({
        id: `send-${transaction.id}`,
        kind: 'send',
        label: `كاش من عميل — ${transaction.counterparty || 'بدون اسم'}`,
        amountCents: amountOf(transaction) + profitOf(transaction),
      });
    }
    if (isReceivedReceipt(transaction) && transaction.deliveredDate === date) {
      rows.push({
        id: `delivery-${transaction.id}`,
        kind: 'delivery',
        label: `تسليم لعميل — ${transaction.counterparty || 'بدون اسم'}`,
        amountCents: -handedCentsOf(transaction),
      });
    }
  });
  return rows;
}

/** ملخص العملاء لمحفظة واحدة، مع إمكانية حصر النتائج في فترة. */
export function walletClientSummary({ walletId, transactions = [], from = null, to = null }) {
  const inRange = (date) => Boolean(date) && (!from || date >= from) && (!to || date <= to);
  const rows = live(transactions).filter((transaction) => transaction.walletId === walletId && isClientTransfer(transaction));
  const received = rows.filter(isClientReceive);
  const sent = rows.filter(isClientSend);
  const delivered = rows.filter((transaction) => isReceivedReceipt(transaction) && inRange(transaction.deliveredDate));
  const total = (list, pick) => list.reduce((sum, transaction) => sum + pick(transaction), 0);
  return {
    transferredInCents: total(received.filter((transaction) => inRange(transaction.date)), amountOf),
    transferredOutCents: total(sent.filter((transaction) => inRange(transaction.date)), amountOf),
    deliveredCents: total(delivered, handedCentsOf),
    profitCents: total(delivered, profitOf) + total(sent.filter((transaction) => inRange(transaction.date)), profitOf),
    pendingCents: total(rows.filter(isPendingReceipt), amountOf),
    pending: rows.filter(isPendingReceipt).sort((left, right) => orderKey(left).localeCompare(orderKey(right))),
    received: rows.filter(isReceivedReceipt).slice().sort((left, right) => orderKey(right, 'deliveredDate', 'deliveredTime').localeCompare(orderKey(left, 'deliveredDate', 'deliveredTime'))),
    receipts: received.slice().sort((left, right) => orderKey(right).localeCompare(orderKey(left))),
  };
}
