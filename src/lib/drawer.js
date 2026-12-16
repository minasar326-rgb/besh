/**
 * الدرج والجرد اليومي — كل المبالغ بالقروش كأعداد صحيحة.
 *
 * رصيد الدرج المفروض = رصيد أول اليوم + حركات النهاردة:
 *   + كاش من عميل (تحويل رايح لعميل = المبلغ + الربح)
 *   − تسليم لعميل (المبلغ المسلَّم)
 *   + شحن مكنة فوري (المبلغ + الربح)
 *   − تغذية مكنة فوري من الدرج
 *   + سداد كاش من عميل (الشكك) — بيتحسب في يوم السداد
 *
 * سجل اليوم محفوظ في مجموعة تقفيل المحافظ بمعرّف محفوظ DRAWER_ACCOUNT_ID،
 * حتى لا نغيّر قواعد Firestore: actualBalanceCents = الجرد الفعلي (أو صفر لو لم يُدخل).
 */
import { DRAWER_ACCOUNT_ID, drawerClientMovements, owedToClientsCents } from './clientTransfers.js';
import { drawerMachineMovements } from './machine.js';
import { drawerDebtPayments } from './debts.js';
import { drawerSupplierReceipts } from './suppliers.js';

export function drawerMovements({ transactions = [], cardTransactions = [], debtPayments = [], date }) {
  return [
    ...drawerClientMovements({ transactions, date }),
    ...drawerMachineMovements({ cardTransactions, date }),
    ...drawerDebtPayments({ payments: debtPayments, date }),
    ...drawerSupplierReceipts({ transactions, date }),
  ];
}

export function expectedDrawerCents({ openingCents = 0, transactions = [], cardTransactions = [], debtPayments = [], date }) {
  const rows = drawerMovements({ transactions, cardTransactions, debtPayments, date });
  const movementsCents = rows.reduce((sum, row) => sum + row.amountCents, 0);
  return { rows, movementsCents, expectedCents: openingCents + movementsCents };
}

export function drawerDayRecord(dailyClosings = [], date) {
  return dailyClosings.find(
    (item) => item && !item.deletedAt && item.walletId === DRAWER_ACCOUNT_ID && item.date === date,
  ) || null;
}

/** قيم اليوم: المحفوظة إن وُجدت، وإلا ناقلة من آخر يوم سابق حتى لا يعيد الإدخال. */
export function drawerDayValues(dailyClosings = [], date) {
  const record = drawerDayRecord(dailyClosings, date);
  const previous = dailyClosings
    .filter((item) => item && !item.deletedAt && item.walletId === DRAWER_ACCOUNT_ID && item.date < date)
    .sort((left, right) => right.date.localeCompare(left.date))[0];
  const pick = (field, fallback) => {
    if (record && Number.isSafeInteger(record[field]) && record[field] >= 0) return record[field];
    if (previous && Number.isSafeInteger(previous[field]) && previous[field] >= 0) return previous[field];
    return fallback;
  };
  return {
    record,
    openingCents: pick('openingCents', 0),
    instantCents: pick('instantCents', 0),
    actualCents: record && Number.isSafeInteger(record.actualCents) ? record.actualCents : null,
  };
}

export function inventorySummary({
  dailyClosings = [], transactions = [], cardTransactions = [], debtPayments = [], walletsTotalCents = 0, date,
}) {
  const { openingCents, instantCents, actualCents } = drawerDayValues(dailyClosings, date);
  const { rows, movementsCents, expectedCents } = expectedDrawerCents({
    openingCents, transactions, cardTransactions, debtPayments, date,
  });
  const owedCents = owedToClientsCents(transactions);
  const netCents = expectedCents + walletsTotalCents + instantCents - owedCents;
  return {
    openingCents,
    instantCents,
    actualCents,
    rows,
    movementsCents,
    expectedDrawerCents: expectedCents,
    walletsTotalCents,
    owedCents,
    netCents,
    varianceCents: Number.isSafeInteger(actualCents) ? actualCents - expectedCents : null,
  };
}
