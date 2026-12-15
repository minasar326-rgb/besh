/**
 * الكاش الداخل والخارج وأرصدة المحافظ.
 *
 * كاش إن: العميل إداله كاش وأنت حوّلت من محفظتك (تحويل رايح لعميل) — الدرج يزيد المبلغ + الربح.
 * كاش أوت: العميل حوّل لك على المحفظة وأنت سلّمته كاش (تسليم) — الدرج ينقص المبلغ المسلَّم.
 *
 * كل المبالغ بالقروش كأعداد صحيحة، والمصادر نفس مصادر الرئيسية
 * (التحويلات والتسليمات الحية، والتسليم الملغي ما بيتحسبش).
 */
import { isValidCents } from './accounting.js';
import { handedCentsOf, isClientSend, isReceivedReceipt, pendingReceipts } from './clientTransfers.js';
import { periodRange } from './home.js';

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const nameOf = (record) => String(record?.counterparty || '').trim() || 'عميل بدون اسم';
const inRange = (date, from, to) => Boolean(date) && (!from || date >= from) && (!to || date <= to);

/** كاش إن وكاش أوت في الفترة، مع اسم الشخص اللي استلم أو دفع. */
export function cashFlow({ transactions = [], date, period }) {
  const { from, to } = periodRange(date, period);
  const liveTransactions = live(transactions);
  const cashIn = liveTransactions
    .filter((transaction) => isClientSend(transaction) && inRange(transaction.date, from, to))
    .map((transaction) => ({
      id: transaction.id,
      date: transaction.date,
      time: transaction.time || '',
      name: nameOf(transaction),
      walletId: transaction.walletId,
      amountCents: amountOf(transaction) + profitOf(transaction),
      profitCents: profitOf(transaction),
      note: transaction.note || '',
    }))
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
  const cashOut = liveTransactions
    .filter((transaction) => isReceivedReceipt(transaction) && inRange(transaction.deliveredDate, from, to))
    .map((transaction) => ({
      id: transaction.id,
      date: transaction.deliveredDate,
      time: transaction.deliveredTime || '',
      name: nameOf(transaction),
      walletId: transaction.walletId,
      amountCents: handedCentsOf(transaction),
      profitCents: profitOf(transaction),
      note: transaction.note || '',
    }))
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
  const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    from,
    to,
    cashIn,
    cashOut,
    cashInCents: sum(cashIn, (row) => row.amountCents),
    cashOutCents: sum(cashOut, (row) => row.amountCents),
    cashInProfitCents: sum(cashIn, (row) => row.profitCents),
    cashOutProfitCents: sum(cashOut, (row) => row.profitCents),
  };
}

/** مكسب الفترة من الكاش: ربح التحويلات الرايحة + ربح التسليمات. */
export function cashFlowProfitCents(flow) {
  return (flow?.cashInProfitCents || 0) + (flow?.cashOutProfitCents || 0);
}

/**
 * لكل محفظة: اللي فيها دلوقتي، واللي لسه مستحق لعملاءها (منتظرين التسليم)،
 * واللي فاضل بعدهم. والمسلَّم منها في الفترة.
 */
export function walletCashPositions({ wallets = [], transactions = [], balanceOf, date, period }) {
  const { from, to } = periodRange(date, period);
  const liveTransactions = live(transactions);
  const pending = new Map();
  pendingReceipts(liveTransactions).forEach((transaction) => {
    const current = pending.get(transaction.walletId) || 0;
    pending.set(transaction.walletId, current + amountOf(transaction));
  });
  const delivered = new Map();
  liveTransactions.filter(isReceivedReceipt).forEach((transaction) => {
    if (!inRange(transaction.deliveredDate, from, to)) return;
    const current = delivered.get(transaction.walletId) || { count: 0, amountCents: 0 };
    delivered.set(transaction.walletId, {
      count: current.count + 1,
      amountCents: current.amountCents + handedCentsOf(transaction),
    });
  });
  return wallets.map((wallet) => {
    const heldCents = typeof balanceOf === 'function' ? balanceOf(wallet) : wallet.balanceCents;
    const balanceCents = Number.isSafeInteger(heldCents) ? heldCents : 0;
    const pendingCents = pending.get(wallet.id) || 0;
    const deliveredRow = delivered.get(wallet.id) || { count: 0, amountCents: 0 };
    return {
      id: wallet.id,
      name: wallet.name || 'محفظة بدون اسم',
      color: wallet.color,
      balanceCents,
      pendingCents,
      leftCents: balanceCents - pendingCents,
      deliveredCount: deliveredRow.count,
      deliveredCents: deliveredRow.amountCents,
    };
  });
}
