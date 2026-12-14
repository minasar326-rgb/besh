import { describe, expect, it } from 'vitest';
import {
  BACKUP_RECORD_DATE, BACKUP_RECORD_ID, BACKUP_STALE_DAYS, backupAgeLabel, backupRecord,
  backupRecordFields, backupStatus,
} from '../src/lib/backup.js';

const today = '2026-12-15';
const now = new Date(`${today}T12:00:00`).getTime();
const daysAgo = (days) => now - days * 86400000;

const settingsRecord = (overrides = {}) => ({
  id: BACKUP_RECORD_ID,
  walletId: BACKUP_RECORD_ID,
  date: BACKUP_RECORD_DATE,
  actualBalanceCents: 0,
  deletedAt: null,
  ...overrides,
});

const status = (record) => backupStatus({
  dailyClosings: record ? [record] : [],
  today,
  now,
});

describe('backup reminder', () => {
  it('asks for a backup when none was ever taken', () => {
    const result = status(null);
    expect(result.neverTaken).toBe(true);
    expect(result.due).toBe(true);
    expect(result.showReminder).toBe(true);
    expect(result.ageDays).toBeNull();
  });

  it('stays quiet before the stale window and speaks after it', () => {
    expect(status(settingsRecord({ lastBackupAtMillis: daysAgo(BACKUP_STALE_DAYS - 1) })).showReminder).toBe(false);
    expect(status(settingsRecord({ lastBackupAtMillis: daysAgo(BACKUP_STALE_DAYS) })).showReminder).toBe(true);
    const late = status(settingsRecord({ lastBackupAtMillis: daysAgo(9) }));
    expect(late.ageDays).toBe(9);
    expect(late.due).toBe(true);
  });

  it('hides the reminder for the rest of the day only', () => {
    const dismissed = status(settingsRecord({ lastBackupAtMillis: daysAgo(10), backupDismissedDate: today }));
    expect(dismissed.due).toBe(true);
    expect(dismissed.dismissedToday).toBe(true);
    expect(dismissed.showReminder).toBe(false);

    const nextDay = status(settingsRecord({ lastBackupAtMillis: daysAgo(11), backupDismissedDate: '2026-12-14' }));
    expect(nextDay.showReminder).toBe(true);
  });

  it('ignores a deleted settings record', () => {
    const result = backupStatus({
      dailyClosings: [settingsRecord({ lastBackupAtMillis: daysAgo(1), deletedAt: '2026-12-15T00:00:00.000Z' })],
      today,
      now,
    });
    expect(result.neverTaken).toBe(true);
    expect(backupRecord([settingsRecord({ deletedAt: 'x' })])).toBeNull();
  });

  it('writes only fields the existing Firestore rules accept', () => {
    const fields = backupRecordFields({ lastBackupAtMillis: now });
    expect(fields).toMatchObject({
      walletId: BACKUP_RECORD_ID,
      date: BACKUP_RECORD_DATE,
      actualBalanceCents: 0,
      deletedAt: null,
      lastBackupAtMillis: now,
    });
    expect(BACKUP_RECORD_DATE).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isSafeInteger(fields.actualBalanceCents) && fields.actualBalanceCents >= 0).toBe(true);
  });

  it('describes the age in plain words', () => {
    expect(backupAgeLabel({ neverTaken: true })).toContain('ما أخدتش');
    expect(backupAgeLabel({ ageDays: 0 })).toContain('النهاردة');
    expect(backupAgeLabel({ ageDays: 1 })).toContain('إمبارح');
    expect(backupAgeLabel({ ageDays: 5 })).toContain('5');
  });
});
