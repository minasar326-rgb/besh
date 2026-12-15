/**
 * تصفير بيانات التجربة — أرشفة مش حذف.
 *
 * مفيش مجموعة جديدة: كل سجل بياخد archivedAt (وقت الأرشفة) فيفضل في السلة
 * وقابل للاسترجاع، والأرقام بتتجاهله. الأرصدة بتترجع لرصيد بداية يدخله المستخدم،
 * وقيم الأرصدة القديمة بتتحفظ في سجل محفوظ walletId = '__archive__' عشان
 * «استرجاع الكل» يرجعها زي ما كانت.
 */
import { BACKUP_RECORD_ID } from './backup.js';

export const ARCHIVE_ACCOUNT_ID = '__archive__';
export const ARCHIVE_RECORD_DATE = '1970-01-01';

/** السجلات اللي بتتأرشف في التصفير: كل الحركات والديون والمبيعات والتقفيلات. */
export const ARCHIVE_COLLECTIONS = [
  'transactions',
  'cardTransactions',
  'walletOpenings',
  'cardOpenings',
  'cardClosings',
  'dailyClosings',
];

export const isArchived = (record) => Boolean(record && record.archivedAt);
export const isHidden = (record) => Boolean(record && (record.deletedAt || record.archivedAt));

/** السجلات الظاهرة في الأرقام: مش محذوفة ومش مؤرشفة. */
export function visibleRecords(records = []) {
  return records.filter((record) => record && !isHidden(record));
}

/** سجل الأرشفة المحفوظ (آخر تصفير). */
export function archiveRecord(dailyClosings = []) {
  return dailyClosings.find((item) => item && item.walletId === ARCHIVE_ACCOUNT_ID && !item.deletedAt) || null;
}

/**
 * السجلات اللي هتتأرشف: كل حاجة ظاهرة ما عدا سجل الإعدادات (تذكير النسخة الاحتياطية).
 * المبيعات والديون والسدادات ساكنة في تقفيل المحافظ، فهي داخلة معاها.
 */
export function archiveTargets(data = {}) {
  const items = [];
  ARCHIVE_COLLECTIONS.forEach((collectionName) => {
    const list = Array.isArray(data[collectionName]) ? data[collectionName] : [];
    list.forEach((record) => {
      if (!record || !record.id) return;
      if (isHidden(record)) return;
      if (collectionName === 'dailyClosings'
        && (record.walletId === BACKUP_RECORD_ID || record.walletId === ARCHIVE_ACCOUNT_ID)) return;
      items.push({ collectionName, id: record.id, walletId: record.walletId || null });
    });
  });
  return items;
}

/** أسماء مجموعات الأرشفة بالعربي للسلة. */
export const ARCHIVE_TITLES = {
  transactions: 'عملية',
  cardTransactions: 'حركة فوري',
  walletOpenings: 'رصيد بداية محفظة',
  cardOpenings: 'رصيد بداية مكنة',
  cardClosings: 'تقفيل مكنة',
  dailyClosings: 'تقفيل أو سجل محفوظ',
};

/** قيم الأرصدة الحالية اللي هتتحفظ قبل التصفير عشان الاسترجاع. */
export function snapshotBalances({ wallets = [], cards = [], drawerOpeningCents = 0 } = {}) {
  return {
    wallets: wallets.filter((wallet) => !wallet.deletedAt).map((wallet) => ({
      id: wallet.id,
      initialBalanceCents: Number.isSafeInteger(wallet.initialBalanceCents) ? wallet.initialBalanceCents : 0,
      startDate: wallet.startDate || '',
    })),
    cards: cards.filter((card) => !card.deletedAt).map((card) => ({
      id: card.id,
      initialBalanceCents: Number.isSafeInteger(card.initialBalanceCents) ? card.initialBalanceCents : 0,
      startDate: card.startDate || '',
    })),
    drawerOpeningCents: Number.isSafeInteger(drawerOpeningCents) && drawerOpeningCents >= 0 ? drawerOpeningCents : 0,
  };
}

/** حقول سجل الأرشفة: بيتكتب مرة في كل تصفير. */
export function archiveRecordFields({ date, snapshot, recordCount, resetDrawerRecordId }) {
  return {
    walletId: ARCHIVE_ACCOUNT_ID,
    date: ARCHIVE_RECORD_DATE,
    actualBalanceCents: 0,
    deletedAt: null,
    resetDate: date,
    resetAtMillis: Date.now(),
    recordCount: Number.isSafeInteger(recordCount) ? recordCount : 0,
    resetDrawerRecordId: resetDrawerRecordId || null,
    wallets: Array.isArray(snapshot?.wallets) ? snapshot.wallets : [],
    cards: Array.isArray(snapshot?.cards) ? snapshot.cards : [],
    drawerOpeningCents: Number.isSafeInteger(snapshot?.drawerOpeningCents) ? snapshot.drawerOpeningCents : 0,
  };
}

/**
 * خطة التصفير: رصيد بداية جديد لكل محفظة ومكنة، وتاريخ بداية جديد.
 * أي رصيد مش مدخل بيتحسب صفر.
 */
export function resetPlan({ wallets = [], cards = [], date, openings = {} }) {
  const pick = (map, id) => {
    const value = map?.[id];
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  };
  return {
    wallets: wallets.filter((wallet) => !wallet.deletedAt).map((wallet) => ({
      id: wallet.id,
      fields: { initialBalanceCents: pick(openings.wallets, wallet.id), startDate: date },
    })),
    cards: cards.filter((card) => !card.deletedAt).map((card) => ({
      id: card.id,
      fields: { initialBalanceCents: pick(openings.cards, card.id), startDate: date },
    })),
    drawer: {
      walletId: '__drawer__',
      date,
      actualBalanceCents: 0,
      deletedAt: null,
      openingCents: pick(openings, 'drawer'),
      instantCents: 0,
      actualCents: null,
    },
  };
}
