export const isValidCents = (value) => Number.isSafeInteger(value) && value >= 0;

export function parseMoneyToCents(value) {
  const text = String(value ?? '').trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
    .replace(/٬/g, '')
    .replace(/٫/g, '.')
    .replace(/,/g, '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw new Error('أدخل مبلغًا صحيحًا حتى منزلتين عشريتين.');
  const [whole, fraction = ''] = text.split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw new Error('المبلغ أكبر من الحد المسموح.');
  return cents;
}

export function formatMoney(cents, currency = 'ج.م') {
  if (!Number.isSafeInteger(cents)) throw new Error('قيمة الرصيد غير صحيحة.');
  return `${new Intl.NumberFormat('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100)} ${currency}`;
}

export function signedWalletDelta(transaction, walletId) {
  if (transaction.deletedAt) return 0;
  if (transaction.type === 'in' && transaction.walletId === walletId) return transaction.amountCents;
  if (transaction.type === 'out' && transaction.walletId === walletId) return -transaction.amountCents;
  if (transaction.type === 'transfer') {
    if (transaction.fromWalletId === walletId) return -transaction.amountCents;
    if (transaction.toWalletId === walletId) return transaction.amountCents;
  }
  return 0;
}

export function calculateWalletDay({ walletId, date, openingBalanceCents, transactions }) {
  if (!isValidCents(openingBalanceCents)) throw new Error('رصيد بداية اليوم غير صحيح.');
  const dayTransactions = transactions.filter(
    (tx) => !tx.deletedAt && tx.date === date && signedWalletDelta(tx, walletId) !== 0,
  );
  const incomingCents = dayTransactions.reduce((sum, tx) => {
    const delta = signedWalletDelta(tx, walletId);
    return delta > 0 ? sum + delta : sum;
  }, 0);
  const outgoingCents = dayTransactions.reduce((sum, tx) => {
    const delta = signedWalletDelta(tx, walletId);
    return delta < 0 ? sum - delta : sum;
  }, 0);
  if (!Number.isSafeInteger(incomingCents) || !Number.isSafeInteger(outgoingCents)) {
    throw new Error('إجمالي الحركات تجاوز الحد الحسابي الآمن.');
  }
  const expectedBalanceCents = openingBalanceCents + incomingCents - outgoingCents;
  if (!Number.isSafeInteger(expectedBalanceCents)) throw new Error('تجاوز الرصيد الحد الحسابي الآمن.');
  return { openingBalanceCents, incomingCents, outgoingCents, expectedBalanceCents, transactions: dayTransactions };
}

export function calculateCardDay({ openingBalanceCents, transactions, cardId, date }) {
  if (!isValidCents(openingBalanceCents)) throw new Error('رصيد بداية اليوم غير صحيح.');
  const dayTransactions = transactions.filter(
    (tx) => !tx.deletedAt && tx.cardId === cardId && tx.date === date,
  );
  const fedInCents = dayTransactions.reduce((sum, tx) => sum + (tx.kind === 'feed' ? tx.amountCents : 0), 0);
  const paidOutCents = dayTransactions.reduce((sum, tx) => sum + (tx.kind === 'feed' ? 0 : tx.amountCents), 0);
  if (!Number.isSafeInteger(fedInCents) || !Number.isSafeInteger(paidOutCents)) {
    throw new Error('إجمالي حركات المكنة تجاوز الحد الحسابي الآمن.');
  }
  const expectedBalanceCents = openingBalanceCents + fedInCents - paidOutCents;
  if (!Number.isSafeInteger(expectedBalanceCents)) throw new Error('تجاوز الرصيد الحد الحسابي الآمن.');
  return {
    openingBalanceCents,
    fedInCents,
    withdrawnCents: paidOutCents,
    paidOutCents,
    expectedBalanceCents,
    transactions: dayTransactions,
  };
}

export function summarizeExternalFlows(transactions, date) {
  const result = transactions.reduce(
    (summary, tx) => {
      if (tx.deletedAt || tx.date !== date) return summary;
      if (tx.type === 'in') summary.incomingCents += tx.amountCents;
      if (tx.type === 'out') summary.outgoingCents += tx.amountCents;
      return summary;
    },
    { incomingCents: 0, outgoingCents: 0 },
  );
  if (!Number.isSafeInteger(result.incomingCents) || !Number.isSafeInteger(result.outgoingCents)) {
    throw new Error('إجمالي الحركات تجاوز الحد الحسابي الآمن.');
  }
  return result;
}

export function validateTransaction(transaction, wallets) {
  if (!isValidCents(transaction.amountCents) || transaction.amountCents === 0) {
    throw new Error('المبلغ يجب أن يكون رقمًا صحيحًا موجبًا بالقروش.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transaction.date)) throw new Error('التاريخ غير صحيح.');
  if (transaction.type === 'transfer') {
    const fromWallet = wallets.find((wallet) => wallet.id === transaction.fromWalletId && !wallet.deletedAt);
    const toWallet = wallets.find((wallet) => wallet.id === transaction.toWalletId && !wallet.deletedAt);
    if (!fromWallet || !toWallet) {
      throw new Error('اختر محفظتين نشطتين للتحويل.');
    }
    if (transaction.fromWalletId === transaction.toWalletId) throw new Error('لا يمكن التحويل إلى نفس المحفظة.');
    if ([fromWallet, toWallet].some((wallet) => wallet.startDate && transaction.date < wallet.startDate)) {
      throw new Error('تاريخ التحويل يسبق تاريخ بداية رصيد إحدى المحافظ.');
    }
    return;
  }
  const wallet = wallets.find((item) => item.id === transaction.walletId && !item.deletedAt);
  if (!['in', 'out'].includes(transaction.type) || !wallet) {
    throw new Error('بيانات العملية أو المحفظة غير صحيحة.');
  }
  if (wallet.startDate && transaction.date < wallet.startDate) throw new Error('تاريخ العملية يسبق تاريخ بداية رصيد المحفظة.');
}

export function getWalletBalanceBeforeDate({ wallet, date, transactions, openings = [], closings = [] }) {
  const start = wallet.startDate || date;
  if (date < start) return null;
  let balance = wallet.initialBalanceCents || 0;
  const closingByDate = new Map(closings.filter((item) => item.walletId === wallet.id).map((item) => [item.date, item.actualBalanceCents]));
  const openingByDate = new Map();
  for (const item of openings.filter((entry) => entry.walletId === wallet.id && entry.date <= date)) {
    const previous = openingByDate.get(item.date);
    if (!previous || compareRecordOrder(item, previous) > 0) openingByDate.set(item.date, item);
  }
  for (let cursor = start; cursor <= date; cursor = addDays(cursor, 1)) {
    const opening = openingByDate.get(cursor);
    if (opening) balance = opening.balanceCents;
    if (cursor === date) return balance;
    const day = calculateWalletDay({
      walletId: wallet.id,
      date: cursor,
      openingBalanceCents: balance,
      transactions,
    });
    balance = closingByDate.has(cursor) ? closingByDate.get(cursor) : day.expectedBalanceCents;
  }
  return balance;
}

export function getCardBalanceBeforeDate({ card, date, transactions, closings = [], openings = [] }) {
  const start = card.startDate || date;
  if (date < start) return null;
  let balance = card.initialBalanceCents || 0;
  const closingByDate = new Map(closings.filter((item) => item.cardId === card.id).map((item) => [item.date, item.actualBalanceCents]));
  const openingByDate = new Map();
  for (const item of openings.filter((entry) => entry.cardId === card.id && entry.date <= date)) {
    const previous = openingByDate.get(item.date);
    if (!previous || compareRecordOrder(item, previous) > 0) openingByDate.set(item.date, item);
  }
  for (let cursor = start; cursor <= date; cursor = addDays(cursor, 1)) {
    const opening = openingByDate.get(cursor);
    if (opening) balance = opening.balanceCents;
    if (cursor === date) return balance;
    const day = calculateCardDay({ cardId: card.id, date: cursor, openingBalanceCents: balance, transactions });
    balance = closingByDate.has(cursor) ? closingByDate.get(cursor) : day.expectedBalanceCents;
  }
  return balance;
}

function compareRecordOrder(left, right) {
  const leftTime = left.createdAt?.toMillis?.() ?? left.createdAtMillis ?? 0;
  const rightTime = right.createdAt?.toMillis?.() ?? right.createdAtMillis ?? 0;
  if (leftTime !== rightTime) return leftTime - rightTime;
  return String(left.id || '').localeCompare(String(right.id || ''));
}

export function addDays(date, amount) {
  const parsed = new Date(`${date}T12:00:00`);
  parsed.setDate(parsed.getDate() + amount);
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
}

