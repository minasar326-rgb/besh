/**
 * الموردين والتوريد — كل المبالغ بالقروش كأعداد صحيحة.
 *
 * التوريد: المورد بيدّي العميل كاش يشغّله، والكاش ده بيتوزّع على محفظة واحدة
 * أو أكتر. كل توزيعة بتتسجل حركة «in» على المحفظة بتاريخ اليوم نفسه،
 * فمفيش أي طريقة رصيد المحفظة يتغير غير بالمبلغ اللي اتخصّص لها فعلًا.
 *
 * كل حركة توريد بتحمل: source = 'supplier'، وsupplierName وsupplierId،
 * وsupplyGroupId اللي بيربط توزيعات نفس العملية ببعض.
 * حركة التوريد مش حركة عميل، فمالهاش clientKind ومش بتظهر في الكاش إن/أوت.
 */
import { isValidCents } from './accounting.js';

export const SUPPLY_SOURCE = 'supplier';

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const nameOf = (record) => String(record?.supplierName || record?.counterparty || '').trim();

/** معرّف المورد من اسمه، عشان الاسم الواحد يفضل مورد واحد. */
export function supplierIdOf(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ar');
}

/** هل الحركة دي عملية توريد من مورد؟ */
export const isSupply = (transaction) => Boolean(transaction)
  && !transaction.deletedAt
  && !transaction.archivedAt
  && transaction.type === 'in'
  && !transaction.clientKind
  && transaction.source === SUPPLY_SOURCE
  && Boolean(nameOf(transaction));

/** كل عمليات التوريد، الأحدث الأول. */
export function supplyRows(transactions = []) {
  return live(transactions)
    .filter(isSupply)
    .map((transaction) => ({
      id: transaction.id,
      date: transaction.date || '',
      time: transaction.time || '',
      supplierId: transaction.supplierId || supplierIdOf(nameOf(transaction)),
      supplierName: nameOf(transaction),
      walletId: transaction.walletId,
      amountCents: amountOf(transaction),
      profitCents: profitOf(transaction),
      note: transaction.note || '',
      supplyGroupId: transaction.supplyGroupId || '',
    }))
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
}

/**
 * ملخص كل مورد: إجمالي اللي سلّمه، الربح المسجّل على توريداته،
 * والفلوس اللي لسه في المحافظ اللي موّلها.
 *
 * «اللي لسه في المحافظ» = أرصدة المحافظ اللي دخلها توريد منه دلوقتي،
 * وده بيتحسب من نفس دفتر الحركات اللي الأرصدة بتتحسب منه، فمفيش انحراف.
 */
export function supplierSummary({ transactions = [], wallets = [], balanceOf } = {}) {
  const rows = supplyRows(transactions);
  const groups = new Map();
  rows.forEach((row) => {
    const key = row.supplierId;
    const current = groups.get(key) || {
      supplierId: key,
      supplierName: row.supplierName,
      suppliedCents: 0,
      profitCents: 0,
      operations: 0,
      groups: new Set(),
      walletIds: new Set(),
      lastDate: '',
      lastTime: '',
    };
    current.suppliedCents += row.amountCents;
    current.profitCents += row.profitCents;
    current.operations += 1;
    if (row.supplyGroupId) current.groups.add(row.supplyGroupId);
    if (row.walletId) current.walletIds.add(row.walletId);
    if (`${row.date}T${row.time}` > `${current.lastDate}T${current.lastTime}`) {
      current.lastDate = row.date;
      current.lastTime = row.time;
    }
    groups.set(key, current);
  });

  const balanceFor = (wallet) => {
    if (typeof balanceOf === 'function') {
      const value = balanceOf(wallet);
      return Number.isSafeInteger(value) ? value : 0;
    }
    return Number.isSafeInteger(wallet?.balanceCents) ? wallet.balanceCents : 0;
  };
  const walletById = new Map(wallets.map((wallet) => [wallet.id, wallet]));

  return Array.from(groups.values())
    .map((group) => {
      const funded = Array.from(group.walletIds).map((id) => {
        const wallet = walletById.get(id);
        return {
          id,
          name: wallet?.name || 'محفظة غير نشطة',
          balanceCents: wallet ? balanceFor(wallet) : 0,
        };
      });
      const heldCents = funded.reduce((total, wallet) => total + wallet.balanceCents, 0);
      return {
        supplierId: group.supplierId,
        supplierName: group.supplierName,
        suppliedCents: group.suppliedCents,
        profitCents: group.profitCents,
        operations: group.operations,
        groupsCount: group.groups.size || group.operations,
        wallets: funded,
        heldCents,
        lastDate: group.lastDate,
        lastTime: group.lastTime,
      };
    })
    .sort((left, right) => right.suppliedCents - left.suppliedCents);
}

/**
 * توزيع مبلغ التوريد على المحافظ.
 * بيرفض أي توزيع مجموعه مش مساوي للمبلغ بالظبط، عشان الأرقام ما تنحرفش.
 */
export function allocateSupply({ amountCents, allocations = [] }) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error('اكتب مبلغ توريد أكبر من صفر.');
  }
  const clean = allocations
    .map((row) => ({ walletId: row.walletId, amountCents: row.amountCents }))
    .filter((row) => row.amountCents > 0);
  if (!clean.length) throw new Error('حدّد المحفظة اللي هيدخلها التوريد.');
  if (clean.some((row) => !row.walletId)) throw new Error('اختر محفظة لكل جزء من التوريد.');
  if (clean.some((row) => !Number.isSafeInteger(row.amountCents) || row.amountCents <= 0)) {
    throw new Error('كل جزء لازم يكون مبلغ صحيح أكبر من صفر.');
  }
  const total = clean.reduce((sum, row) => sum + row.amountCents, 0);
  if (total !== amountCents) {
    throw new Error('مجموع التوزيع لازم يساوي مبلغ التوريد بالظبط.');
  }
  return clean;
}

/** حركات التوريد الجاهزة للحفظ: واحدة لكل محفظة، وبتاريخ اليوم. */
export function buildSupplyTransactions({ supplierName, amountCents, allocations, date, time, profitCents = 0, note = '', groupId }) {
  const name = String(supplierName || '').trim();
  if (!name) throw new Error('اكتب اسم المورد.');
  if (!date) throw new Error('تاريخ التوريد مطلوب.');
  const parts = allocateSupply({ amountCents, allocations });
  const profit = Number.isSafeInteger(profitCents) && profitCents > 0 ? profitCents : 0;
  if (profit >= amountCents) throw new Error('الربح لازم يكون أقل من مبلغ التوريد.');
  const id = supplierIdOf(name);
  const group = groupId || `sup-${date}-${time || '00:00'}-${id}`;
  return parts.map((part, index) => ({
    type: 'in',
    source: SUPPLY_SOURCE,
    supplierName: name,
    supplierId: id,
    supplyGroupId: group,
    walletId: part.walletId,
    amountCents: part.amountCents,
    profitCents: index === 0 ? profit : 0,
    date,
    time: time || '00:00',
    note: String(note || '').trim(),
  }));
}
