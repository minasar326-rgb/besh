/**
 * الموردين والتوريد — كل المبالغ بالقروش كأعداد صحيحة.
 *
 * التوريد: العميل بيبعت فلوس من محفظته للمورد، والمورد بيجيب نفس المبلغ كاش للبيت.
 * يعني العملية بتخرج من المحافظ الأول، وبتفضل «في انتظار الكاش» لحد ما يتعلّم
 * إن الكاش وصل، وساعتها بس المبلغ بيدخل الدرج. الكاش الراجع = المبلغ بالظبط،
 * مفيش فرق ولا عمولة.
 *
 * كل عملية توريد بتتسجل كحركات «out» على المحافظ اللي اخصم منها، بتاريخ يوم العملية،
 * ومعلّمة بـ source = 'supplier' مع supplierName وsupplierId وsupplyGroupId.
 * الحركات دي مش حركات عميل (مالهاش clientKind)، فالتسليم والكاش إن/أوت
 * وأرقام ربح العملاء مش بتشوفها خالص.
 */
import { isValidCents } from './accounting.js';

export const SUPPLY_SOURCE = 'supplier';
export const SUPPLY_STATUS = { waiting: 'waiting', received: 'received' };
export const SUPPLY_STATUS_LABELS = { waiting: 'في انتظار الكاش', received: 'الكاش وصل' };

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const nameOf = (record) => String(record?.supplierName || record?.counterparty || '').trim();

/** معرّف المورد من اسمه، عشان الاسم الواحد يفضل مورد واحد. */
export function supplierIdOf(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ar');
}

export const isSupply = (transaction) => Boolean(transaction)
  && !transaction.deletedAt
  && !transaction.archivedAt
  && transaction.type === 'out'
  && !transaction.clientKind
  && transaction.source === SUPPLY_SOURCE
  && Boolean(nameOf(transaction));

export const isSupplyReceived = (transaction) => isSupply(transaction)
  && transaction.supplyStatus === SUPPLY_STATUS.received;

/** كل حركات التوريد، الأحدث الأول. */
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
      note: transaction.note || '',
      supplyGroupId: transaction.supplyGroupId || transaction.id,
      status: transaction.supplyStatus === SUPPLY_STATUS.received ? SUPPLY_STATUS.received : SUPPLY_STATUS.waiting,
      receivedDate: transaction.receivedDate || '',
      receivedTime: transaction.receivedTime || '',
    }))
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
}

/** عمليات مجمّعة بالمجموعة: كل توريد عملية واحدة حتى لو اتقسم على أكتر من محفظة. */
export function supplyOperations(transactions = []) {
  const groups = new Map();
  supplyRows(transactions).forEach((row) => {
    const current = groups.get(row.supplyGroupId) || {
      supplyGroupId: row.supplyGroupId,
      supplierId: row.supplierId,
      supplierName: row.supplierName,
      date: row.date,
      time: row.time,
      note: row.note,
      amountCents: 0,
      wallets: [],
      rowIds: [],
      status: SUPPLY_STATUS.received,
      receivedDate: row.receivedDate,
      receivedTime: row.receivedTime,
    };
    current.amountCents += row.amountCents;
    current.wallets.push({ walletId: row.walletId, amountCents: row.amountCents });
    current.rowIds.push(row.id);
    if (row.status === SUPPLY_STATUS.waiting) {
      current.status = SUPPLY_STATUS.waiting;
      current.receivedDate = '';
      current.receivedTime = '';
    }
    groups.set(row.supplyGroupId, current);
  });
  return Array.from(groups.values())
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
}

/** ملخص كل مورد: اللي اتبعتله، اللي وصل كاش، واللي لسه بره. */
export function supplierSummary({ transactions = [], wallets = [] } = {}) {
  const rows = supplyRows(transactions);
  const walletById = new Map(wallets.map((wallet) => [wallet.id, wallet]));
  const groups = new Map();
  rows.forEach((row) => {
    const key = row.supplierId;
    const current = groups.get(key) || {
      supplierId: key,
      supplierName: row.supplierName,
      sentCents: 0,
      receivedCents: 0,
      outstandingCents: 0,
      groups: new Set(),
      walletIds: new Map(),
      lastDate: '',
      lastTime: '',
    };
    current.sentCents += row.amountCents;
    if (row.status === SUPPLY_STATUS.received) current.receivedCents += row.amountCents;
    else current.outstandingCents += row.amountCents;
    current.groups.add(row.supplyGroupId);
    if (row.walletId) current.walletIds.set(row.walletId, (current.walletIds.get(row.walletId) || 0) + row.amountCents);
    if (`${row.date}T${row.time}` > `${current.lastDate}T${current.lastTime}`) {
      current.lastDate = row.date;
      current.lastTime = row.time;
    }
    groups.set(key, current);
  });
  return Array.from(groups.values())
    .map((group) => ({
      supplierId: group.supplierId,
      supplierName: group.supplierName,
      sentCents: group.sentCents,
      receivedCents: group.receivedCents,
      outstandingCents: group.outstandingCents,
      operations: group.groups.size,
      lastDate: group.lastDate,
      lastTime: group.lastTime,
      wallets: Array.from(group.walletIds.entries()).map(([id, suppliedCents]) => ({
        id,
        name: walletById.get(id)?.name || 'محفظة غير نشطة',
        // اللي اتورد من المورد ده على المحفظة دي (مجموع الحركات، مش رصيد منسوب)
        suppliedCents,
        balanceCents: Number.isSafeInteger(walletById.get(id)?.balanceCents) ? walletById.get(id).balanceCents : 0,
      })),
    }))
    .sort((left, right) => right.outstandingCents - left.outstandingCents || right.sentCents - left.sentCents);
}

/** حركات الدرج من التوريد: الكاش بيوصل في يوم الاستلام، وبالمبلغ بالظبط. */
export function drawerSupplierReceipts({ transactions = [], date }) {
  return supplyRows(transactions)
    .filter((row) => row.status === SUPPLY_STATUS.received && row.receivedDate === date)
    .map((row) => ({
      id: `supply-${row.id}`,
      label: `كاش توريد وصل — ${row.supplierName}`,
      amountCents: row.amountCents,
      date: row.receivedDate,
    }));
}

/**
 * توزيع مبلغ التوريد على المحافظ.
 * بيرفض أي توزيع مجموعه مش مساوي للمبلغ بالظبط، عشان الأرصدة ما تنحرفش.
 */
export function allocateSupply({ amountCents, allocations = [] }) {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error('اكتب مبلغ توريد أكبر من صفر.');
  }
  const clean = allocations
    .map((row) => ({ walletId: row.walletId, amountCents: row.amountCents }))
    .filter((row) => row.amountCents > 0);
  if (!clean.length) throw new Error('حدّد المحفظة اللي هيخرج منها التوريد.');
  if (clean.some((row) => !row.walletId)) throw new Error('اختر محفظة لكل جزء من التوريد.');
  if (clean.some((row) => !Number.isSafeInteger(row.amountCents) || row.amountCents <= 0)) {
    throw new Error('كل جزء لازم يكون مبلغ صحيح أكبر من صفر.');
  }
  const total = clean.reduce((sum, row) => sum + row.amountCents, 0);
  if (total !== amountCents) throw new Error('مجموع التوزيع لازم يساوي مبلغ التوريد بالظبط.');
  return clean;
}

/** حركات التوريد الجاهزة للحفظ: «out» من كل محفظة، وبتدأ «في انتظار الكاش». */
export function buildSupplyTransactions({ supplierName, amountCents, allocations, date, time, note = '', groupId }) {
  const name = String(supplierName || '').trim();
  if (!name) throw new Error('اكتب اسم المورد.');
  if (!date) throw new Error('تاريخ التوريد مطلوب.');
  const parts = allocateSupply({ amountCents, allocations });
  const id = supplierIdOf(name);
  const group = groupId || `sup-${date}-${time || '00:00'}-${id}`;
  return parts.map((part) => ({
    type: 'out',
    source: SUPPLY_SOURCE,
    supplierName: name,
    supplierId: id,
    supplyGroupId: group,
    supplyStatus: SUPPLY_STATUS.waiting,
    walletId: part.walletId,
    amountCents: part.amountCents,
    date,
    time: time || '00:00',
    note: String(note || '').trim(),
  }));
}

/** الحقول اللي بتتحفظ عند تعليم عملية إن الكاش وصل. */
export function receivedFields({ date, time }) {
  if (!date) throw new Error('تاريخ الاستلام مطلوب.');
  return {
    supplyStatus: SUPPLY_STATUS.received,
    receivedDate: date,
    receivedTime: time || '00:00',
  };
}
