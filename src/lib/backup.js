/**
 * تذكير النسخة الاحتياطية.
 *
 * لا توجد مجموعة جديدة في Firestore: بيانات التذكير محفوظة في مجموعة تقفيل المحافظ
 * بسجل محفوظ walletId = '__settings__' وتاريخ ثابت، لأن القواعد تسمح بالكتابة
 * في مجموعات المستخدم المعروفة فقط.
 */
export const BACKUP_RECORD_ID = '__settings__';
export const BACKUP_RECORD_DATE = '1970-01-01';
export const BACKUP_STALE_DAYS = 7;

export function backupRecord(dailyClosings = []) {
  return dailyClosings.find(
    (item) => item && !item.deletedAt && item.walletId === BACKUP_RECORD_ID,
  ) || null;
}

export function backupStatus({ dailyClosings = [], today, now = Date.now() }) {
  const record = backupRecord(dailyClosings);
  const lastBackupAtMillis = Number.isSafeInteger(record?.lastBackupAtMillis) && record.lastBackupAtMillis > 0
    ? record.lastBackupAtMillis
    : null;
  const dismissedDate = typeof record?.backupDismissedDate === 'string' ? record.backupDismissedDate : null;
  const ageDays = lastBackupAtMillis == null ? null : Math.max(0, Math.floor((now - lastBackupAtMillis) / 86400000));
  const neverTaken = lastBackupAtMillis == null;
  const due = neverTaken || ageDays >= BACKUP_STALE_DAYS;
  const dismissedToday = dismissedDate === today;
  return {
    record,
    lastBackupAtMillis,
    ageDays,
    neverTaken,
    due,
    dismissedToday,
    showReminder: due && !dismissedToday,
  };
}

export function backupRecordFields(overrides = {}) {
  return {
    walletId: BACKUP_RECORD_ID,
    date: BACKUP_RECORD_DATE,
    actualBalanceCents: 0,
    deletedAt: null,
    ...overrides,
  };
}

export function backupAgeLabel({ ageDays, neverTaken }) {
  if (neverTaken) return 'لسه ما أخدتش نسخة احتياطية';
  if (ageDays === 0) return 'آخر نسخة النهاردة';
  if (ageDays === 1) return 'آخر نسخة إمبارح';
  if (ageDays === 2) return 'آخر نسخة من يومين';
  return `آخر نسخة من ${ageDays} يوم`;
}
