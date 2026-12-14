/**
 * مكنة فوري — كل كارت نقدي بقى مكنة لها رصيد.
 *
 * kind = 'feed'   : تغذية المكنة (المصدر: الدرج أو محفظة أو من برا). تزيد رصيد المكنة.
 * kind = 'charge' : شحن للعميل. ينقص رصيد المكنة بمقدار amountCents، والدرج يزيد amountCents + profitCents.
 * أي سحب قديم لا يحمل kind يُعامل كشحن بربح صفر ومن غير أثر على الدرج.
 *
 * كل المبالغ بالقروش كأعداد صحيحة، والربح قد يكون سالبًا.
 */
import { isValidCents } from './accounting.js';

export const MACHINE_KIND = { charge: 'charge', feed: 'feed' };
export const FEED_SOURCE = { drawer: 'drawer', wallet: 'wallet', outside: 'outside' };

export const FEED_SOURCE_LABELS = {
  [FEED_SOURCE.drawer]: 'من الدرج',
  [FEED_SOURCE.wallet]: 'من محفظة',
  [FEED_SOURCE.outside]: 'من برا',
};

export const machineKindOf = (transaction) => (transaction?.kind === MACHINE_KIND.feed ? MACHINE_KIND.feed : MACHINE_KIND.charge);
export const isMachineFeed = (transaction) => machineKindOf(transaction) === MACHINE_KIND.feed;
export const isMachineCharge = (transaction) => machineKindOf(transaction) === MACHINE_KIND.charge;

const live = (records = []) => records.filter((record) => record && !record.deletedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const inRange = (date, from, to) => Boolean(date) && (!from || date >= from) && (!to || date <= to);

/** أثر الشحن على الدرج: المبلغ المخصوم من المكنة + الربح. السحب القديم بلا أثر. */
export function chargeDrawerCents(transaction) {
  if (transaction?.kind !== MACHINE_KIND.charge) return 0;
  return amountOf(transaction) + profitOf(transaction);
}

/** حركات الكاش في الدرج الناتجة عن المكنة في تاريخ معيّن. */
export function drawerMachineMovements({ cardTransactions = [], date }) {
  const rows = [];
  live(cardTransactions).forEach((transaction) => {
    if (transaction.date !== date) return;
    if (transaction.kind === MACHINE_KIND.charge) {
      rows.push({
        id: `charge-${transaction.id}`,
        kind: 'charge',
        label: `شحن مكنة فوري — ${transaction.note || 'بدون ملاحظة'}`,
        amountCents: chargeDrawerCents(transaction),
      });
      return;
    }
    if (transaction.kind === MACHINE_KIND.feed && transaction.source === FEED_SOURCE.drawer) {
      rows.push({
        id: `feed-${transaction.id}`,
        kind: 'feed',
        label: 'تغذية مكنة فوري من الدرج',
        amountCents: -amountOf(transaction),
      });
    }
  });
  return rows;
}

export function machineTotals({ cardTransactions = [], cardId, from = null, to = null }) {
  const rows = live(cardTransactions).filter((transaction) => transaction.cardId === cardId && inRange(transaction.date, from, to));
  const feeds = rows.filter(isMachineFeed);
  const charges = rows.filter(isMachineCharge);
  const sum = (list, pick) => list.reduce((total, transaction) => total + pick(transaction), 0);
  return {
    fedInCents: sum(feeds, amountOf),
    paidOutCents: sum(charges, amountOf),
    profitCents: sum(charges, profitOf),
    feedCount: feeds.length,
    chargeCount: charges.length,
    feeds,
    charges,
  };
}

/** ربح المكنة في فترة، مع مقارنة يوم وأسبوع وشهر. */
export function machineProfitPeriods({ cardTransactions = [], cardId, date, addDays }) {
  const shift = typeof addDays === 'function' ? addDays : (value, amount) => {
    const parsed = new Date(`${value}T12:00:00`);
    parsed.setDate(parsed.getDate() + amount);
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`;
  };
  const month = date.slice(0, 7);
  return {
    dayCents: machineTotals({ cardTransactions, cardId, from: date, to: date }).profitCents,
    weekCents: machineTotals({ cardTransactions, cardId, from: shift(date, -6), to: date }).profitCents,
    monthCents: machineTotals({ cardTransactions, cardId, from: `${month}-01`, to: `${month}-31` }).profitCents,
  };
}

/** إجمالي أرباح كل المكنات في فترة. */
export function machineProfitTotal({ cardTransactions = [], from = null, to = null }) {
  return live(cardTransactions)
    .filter((transaction) => isMachineCharge(transaction) && inRange(transaction.date, from, to))
    .reduce((sum, transaction) => sum + profitOf(transaction), 0);
}
