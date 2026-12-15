import { describe, expect, it } from 'vitest';
import { BACKUP_RECORD_ID } from '../src/lib/backup.js';
import {
  ARCHIVE_ACCOUNT_ID, archiveRecordFields, archiveTargets, isHidden, resetPlan, snapshotBalances, visibleRecords,
} from '../src/lib/archive.js';

const data = {
  transactions: [{ id: 't1', deletedAt: null }, { id: 't2', deletedAt: '2026-12-01' }, { id: 't3', archivedAt: '2026-12-01' }],
  cardTransactions: [{ id: 'c1', deletedAt: null }],
  walletOpenings: [{ id: 'o1', deletedAt: null }],
  cardOpenings: [],
  cardClosings: [{ id: 'cc1', deletedAt: null }],
  dailyClosings: [
    { id: 'drawer-1', walletId: '__drawer__', deletedAt: null },
    { id: 'sale-1', walletId: '__sale__', deletedAt: null },
    { id: 'debt-1', walletId: '__debt__', deletedAt: null },
    { id: 'settings', walletId: BACKUP_RECORD_ID, deletedAt: null },
    { id: 'archive-marker', walletId: '__archive__', deletedAt: null },
    { id: 'gone', walletId: '__drawer__', deletedAt: '2026-12-01' },
  ],
  auditLogs: [{ id: 'a1' }],
};

describe('archive targets', () => {
  it('picks every live record and leaves the settings record and the audit log alone', () => {
    const ids = archiveTargets(data).map((item) => item.id);
    expect(ids).toEqual(['t1', 'c1', 'o1', 'cc1', 'drawer-1', 'sale-1', 'debt-1']);
    expect(ids).not.toContain('settings');
    expect(ids).not.toContain('archive-marker');
    expect(ids).not.toContain('a1');
  });

  it('never archives the same record twice', () => {
    expect(archiveTargets(data).some((item) => item.id === 't3')).toBe(false);
  });
});

describe('hidden records', () => {
  it('treats deleted and archived records as hidden', () => {
    expect(isHidden({ deletedAt: 'x' })).toBe(true);
    expect(isHidden({ archivedAt: 'x' })).toBe(true);
    expect(isHidden({})).toBe(false);
    expect(visibleRecords([{ id: 'a' }, { id: 'b', archivedAt: 'x' }, { id: 'c', deletedAt: 'x' }]).map((r) => r.id)).toEqual(['a']);
  });
});

describe('reset plan', () => {
  it('sets an opening balance and a fresh start date on every live wallet and card', () => {
    const plan = resetPlan({
      wallets: [{ id: 'w1' }, { id: 'w2', deletedAt: 'x' }],
      cards: [{ id: 'c1' }],
      date: '2026-12-15',
      openings: { wallets: { w1: 25000 }, cards: { c1: 5000 }, drawer: 7000 },
    });
    expect(plan.wallets).toEqual([{ id: 'w1', fields: { initialBalanceCents: 25000, startDate: '2026-12-15' } }]);
    expect(plan.cards).toEqual([{ id: 'c1', fields: { initialBalanceCents: 5000, startDate: '2026-12-15' } }]);
    expect(plan.drawer).toMatchObject({ walletId: '__drawer__', openingCents: 7000, actualBalanceCents: 0, date: '2026-12-15' });
  });

  it('defaults a missing opening balance to zero', () => {
    const plan = resetPlan({ wallets: [{ id: 'w1' }], cards: [], date: '2026-12-15', openings: {} });
    expect(plan.wallets[0].fields.initialBalanceCents).toBe(0);
    expect(plan.drawer.openingCents).toBe(0);
  });
});

describe('balance snapshot', () => {
  it('keeps the old balances so a full restore can put them back', () => {
    const snapshot = snapshotBalances({
      wallets: [{ id: 'w1', initialBalanceCents: 1000, startDate: '2026-01-01' }, { id: 'w2', deletedAt: 'x' }],
      cards: [{ id: 'c1', initialBalanceCents: 500, startDate: '2026-02-01' }],
      drawerOpeningCents: 3000,
    });
    expect(snapshot.wallets).toEqual([{ id: 'w1', initialBalanceCents: 1000, startDate: '2026-01-01' }]);
    expect(snapshot.cards).toEqual([{ id: 'c1', initialBalanceCents: 500, startDate: '2026-02-01' }]);
    expect(snapshot.drawerOpeningCents).toBe(3000);
  });

  it('writes an archive record with the snapshot and the reset date', () => {
    const fields = archiveRecordFields({
      date: '2026-12-15',
      snapshot: { wallets: [], cards: [], drawerOpeningCents: 0 },
      recordCount: 12,
      resetDrawerRecordId: 'drawer-2026-12-15',
    });
    expect(fields.walletId).toBe(ARCHIVE_ACCOUNT_ID);
    expect(fields.actualBalanceCents).toBe(0);
    expect(fields.recordCount).toBe(12);
    expect(fields.resetDate).toBe('2026-12-15');
  });
});
