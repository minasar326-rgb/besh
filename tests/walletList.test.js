import { describe, expect, it } from 'vitest';
import { filterAndSortWallets } from '../src/lib/walletList.js';

describe('wallet list filtering', () => {
  const wallets = Array.from({ length: 25 }, (_, index) => ({
    id: `wallet-${index}`,
    name: index === 23 ? 'محفظة الشغل' : `محفظة ${index}`,
    number: `01${index}`,
    kind: 'إلكترونية',
    archivedAt: index === 24 ? '2026-01-01' : null,
  }));

  it('searches and filters lists larger than twenty without mutating records', () => {
    const result = filterAndSortWallets(wallets, 'الشغل', 'active', ['wallet-23']);

    expect(result.map((wallet) => wallet.id)).toEqual(['wallet-23']);
    expect(wallets).toHaveLength(25);
    expect(wallets[23].archivedAt).toBeNull();
  });

  it('filters pinned and archived wallets and puts pinned records first', () => {
    const result = filterAndSortWallets(wallets, '', 'pinned', ['wallet-24', 'wallet-2']);

    expect(result.map((wallet) => wallet.id)).toEqual(expect.arrayContaining(['wallet-24', 'wallet-2']));
    expect(['wallet-24', 'wallet-2']).toContain(result[0].id);
    expect(result.every((wallet) => ['wallet-24', 'wallet-2'].includes(wallet.id))).toBe(true);
    expect(filterAndSortWallets(wallets, '', 'archived', []).map((wallet) => wallet.id)).toEqual(['wallet-24']);
  });
});
