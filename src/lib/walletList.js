export function filterAndSortWallets(wallets, query, filter, pinnedIds) {
  const normalizedQuery = query.trim().toLocaleLowerCase('ar');
  return wallets.filter((wallet) => {
    const matchesText = !normalizedQuery
      || `${wallet.name || ''} ${wallet.number || ''} ${wallet.kind || ''}`.toLocaleLowerCase('ar').includes(normalizedQuery);
    const matchesFilter = filter === 'all'
      || (filter === 'active' && !wallet.archivedAt)
      || (filter === 'archived' && Boolean(wallet.archivedAt))
      || (filter === 'pinned' && pinnedIds.includes(wallet.id));
    return matchesText && matchesFilter;
  }).sort((left, right) => Number(pinnedIds.includes(right.id)) - Number(pinnedIds.includes(left.id))
    || String(left.name || '').localeCompare(String(right.name || ''), 'ar'));
}
