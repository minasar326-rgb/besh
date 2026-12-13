import { describe, expect, it } from 'vitest';
import {
  calculateCardDay, calculateWalletDay, formatMoney, getWalletBalanceBeforeDate,
  parseMoneyToCents, summarizeExternalFlows, validateTransaction,
} from '../src/lib/accounting.js';

describe('money parsing and formatting', () => {
  it('stores decimal input as exact integer piastres', () => {
    expect(parseMoneyToCents('450')).toBe(45000);
    expect(parseMoneyToCents('12.3')).toBe(1230);
    expect(parseMoneyToCents('12.34')).toBe(1234);
    expect(parseMoneyToCents('١٢٫٣٤')).toBe(1234);
    expect(parseMoneyToCents('۱۲٫۳۴')).toBe(1234);
    expect(formatMoney(1234)).toContain('ج.م');
  });

  it.each(['', '-1', '1.234', 'abc', '1..2'])('rejects invalid amount %j', (value) => {
    expect(() => parseMoneyToCents(value)).toThrow();
  });
});

describe('wallet ledger calculations', () => {
  it('includes transfers in each wallet balance but excludes them from total external flows', () => {
    const transactions = [
      { type: 'in', walletId: 'a', amountCents: 5000, date: '2026-04-03' },
      { type: 'transfer', fromWalletId: 'a', toWalletId: 'b', amountCents: 1200, date: '2026-04-03' },
      { type: 'out', walletId: 'b', amountCents: 300, date: '2026-04-03' },
    ];
    expect(calculateWalletDay({ walletId: 'a', date: '2026-04-03', openingBalanceCents: 2000, transactions }))
      .toMatchObject({ incomingCents: 5000, outgoingCents: 1200, expectedBalanceCents: 5800 });
    expect(calculateWalletDay({ walletId: 'b', date: '2026-04-03', openingBalanceCents: 0, transactions }))
      .toMatchObject({ incomingCents: 1200, outgoingCents: 300, expectedBalanceCents: 900 });
    expect(summarizeExternalFlows(transactions, '2026-04-03')).toEqual({ incomingCents: 5000, outgoingCents: 300 });
  });

  it('ignores hidden transactions and rolls yesterday actual closing into today', () => {
    const wallet = { id: 'a', startDate: '2026-04-02', initialBalanceCents: 1000 };
    const transactions = [
      { type: 'out', walletId: 'a', amountCents: 200, date: '2026-04-02' },
      { type: 'in', walletId: 'a', amountCents: 9999, date: '2026-04-02', deletedAt: '2026-04-03T00:00:00Z' },
    ];
    const opening = getWalletBalanceBeforeDate({
      wallet, date: '2026-04-03', transactions,
      closings: [{ walletId: 'a', date: '2026-04-02', actualBalanceCents: 2500 }],
    });
    expect(opening).toBe(2500);
  });

  it('rejects invalid or same-wallet transfers', () => {
    const wallets = [{ id: 'a' }, { id: 'b' }];
    expect(() => validateTransaction({
      type: 'transfer', amountCents: 10, date: '2026-04-03', fromWalletId: 'a', toWalletId: 'a',
    }, wallets)).toThrow(/نفس المحفظة/);
    expect(() => validateTransaction({ type: 'in', amountCents: 0, date: '2026-04-03', walletId: 'a' }, wallets)).toThrow();
  });

  it('does not present a starting balance as available before its opening date', () => {
    const wallet = { id: 'a', startDate: '2026-04-04', initialBalanceCents: 5000 };
    expect(getWalletBalanceBeforeDate({ wallet, date: '2026-04-03', transactions: [] })).toBeNull();
    expect(() => validateTransaction({
      type: 'in', amountCents: 100, date: '2026-04-03', walletId: 'a',
    }, [wallet])).toThrow(/يَسبق|يسبق/);
  });
});

describe('card day calculation', () => {
  it('keeps card withdrawals separate and calculates remaining cash', () => {
    const result = calculateCardDay({
      cardId: 'cash-card',
      date: '2026-04-03',
      openingBalanceCents: 45000,
      transactions: [{ cardId: 'cash-card', date: '2026-04-03', amountCents: 2750 }],
    });
    expect(result).toMatchObject({ withdrawnCents: 2750, expectedBalanceCents: 42250 });
  });
});
