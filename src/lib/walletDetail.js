/**
 * صفحة المحفظة: أرقام الفترة (النهارده / أسبوع / شهر) + قوايم التسليم.
 *
 * كل المبالغ بالقروش. الداخل والخارج من نفس دالة المحفظة في accounting،
 * والتسليم والمعلّق والربح من نفس دوال العملاء، فالملغي ما بيتحسبش.
 */
import { isValidCents, signedWalletDelta } from './accounting.js';
import { handedCentsOf, isClientReceive, isReceivedReceipt, walletClientSummary } from './clientTransfers.js';
import { periodRange } from './home.js';

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const inRange = (date, from, to) => Boolean(date) && date >= from && date <= to;
const orderKey = (record, dateField = 'date', timeField = 'time') => `${record?.[dateField] || ''}T${record?.[timeField] || ''}`;

/** حركات المحفظة كلها: داخل وخارج وتحويلات جاية أو رايحة. */
export function walletMovements({ walletId, transactions = [] }) {
  return live(transactions)
    .filter((transaction) => transaction.walletId === walletId
      || transaction.fromWalletId === walletId
      || transaction.toWalletId === walletId)
    .sort((left, right) => orderKey(right).localeCompare(orderKey(left)));
}

/** أرقام المحفظة في فترة واحدة. */
export function walletDetail({ walletId, transactions = [], date, period }) {
  const { from, to } = periodRange(date, period);
  const rows = walletMovements({ walletId, transactions });
  const inPeriod = rows.filter((transaction) => inRange(transaction.date, from, to));
  const incomingCents = inPeriod.reduce((sum, transaction) => {
    const delta = signedWalletDelta(transaction, walletId);
    return delta > 0 ? sum + delta : sum;
  }, 0);
  const outgoingCents = inPeriod.reduce((sum, transaction) => {
    const delta = signedWalletDelta(transaction, walletId);
    return delta < 0 ? sum - delta : sum;
  }, 0);
  const delivered = live(transactions).filter((transaction) => isReceivedReceipt(transaction)
    && transaction.walletId === walletId
    && inRange(transaction.deliveredDate, from, to));
  const sent = live(transactions).filter((transaction) => transaction.clientKind === 'send'
    && transaction.walletId === walletId
    && inRange(transaction.date, from, to));
  const pending = walletClientSummary({ walletId, transactions }).pending;
  return {
    from,
    to,
    incomingCents,
    outgoingCents,
    transfersInCount: inPeriod.filter((transaction) => signedWalletDelta(transaction, walletId) > 0).length,
    transfersOutCount: inPeriod.filter((transaction) => signedWalletDelta(transaction, walletId) < 0).length,
    deliveredCount: delivered.length,
    deliveredCents: delivered.reduce((sum, transaction) => sum + handedCentsOf(transaction), 0),
    profitCents: delivered.reduce((sum, transaction) => sum + (Number.isSafeInteger(transaction.profitCents) ? transaction.profitCents : 0), 0)
      + sent.reduce((sum, transaction) => sum + (Number.isSafeInteger(transaction.profitCents) ? transaction.profitCents : 0), 0),
    pendingCount: pending.length,
    pendingCents: pending.reduce((sum, transaction) => sum + (isValidCents(transaction.amountCents) ? transaction.amountCents : 0), 0),
    movements: rows,
  };
}

/** نص سطر الحركة: نوعها والمبلغ اللي أثر على المحفظة. */
export function movementLabel(transaction, walletId) {
  const delta = signedWalletDelta(transaction, walletId);
  if (transaction.type === 'transfer') {
    return delta > 0 ? 'تحويل جاي من محفظة' : 'تحويل رايح لمحفظة';
  }
  if (isReceivedReceipt(transaction) && transaction.walletId === walletId) return 'تحويل من عميل اتسلّم';
  if (isClientReceive(transaction) && transaction.walletId === walletId) return 'تحويل من عميل — لسه ما استلمش';
  if (transaction.type === 'in') return 'داخل';
  if (transaction.type === 'out') return 'خارج';
  return 'حركة';
}

export { handedCentsOf };
