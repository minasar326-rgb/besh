/**
 * الموردين والتوريد — كل المبالغ بالقروش كأعداد صحيحة.
 *
 * التوريد: العميل بيبعت فلوس من محفظته للمورد، والمورد بيجيب نفس المبلغ كاش للبيت.
 * يعني العملية بتخرج من المحافظ الأول، وبتفضل «في انتظار الكاش» لحد ما الكاش يوصل،
 * وساعتها بس المبلغ اللي وصل بيدخل الدرج. الكاش الراجع = المبلغ بالظبط،
 * مفيش فرق ولا عمولة.
 *
 * الكاش ممكن يوصل على دفعات: كل استلام بيتسجل في supplyReceipts على حركات العملية،
 * والدرج بيزيد بالمبلغ اللي وصل بس في يوم وصوله، والباقي بيفضل مستحق على المورد.
 *
 * كل عملية توريد بتتسجل كحركات «out» على المحافظ اللي اخصم منها، بتاريخ يوم العملية،
 * ومعلّمة بـ source = 'supplier' مع supplierName وsupplierId وsupplyGroupId.
 * الحركات دي مش حركات عميل (مالهاش clientKind)، فالتسليم والكاش إن/أوت
 * وأرقام ربح العملاء مش بيشوفوها خالص.
 */
import { isValidCents } from './accounting.js';

export const SUPPLY_SOURCE = 'supplier';
export const SUPPLY_STATUS = { waiting: 'waiting', partial: 'partial', received: 'received' };
export const SUPPLY_STATUS_LABELS = {
  waiting: 'في انتظار الكاش',
  partial: 'استلام جزئي',
  received: 'تم الاستلام',
};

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

/** حالة العملية من المبلغ اللي وصل: ولا حاجة، جزء، ولا كله. */
export function supplyState(amountCents, receivedCents) {
  if (!receivedCents || receivedCents <= 0) return SUPPLY_STATUS.waiting;
  return receivedCents >= amountCents ? SUPPLY_STATUS.received : SUPPLY_STATUS.partial;
}

/**
 * استلامات الحركة. الاستلامات بتتخزن على كل حركات العملية بنفس الشكل،
 * فبنجمعها بالمعرّف عشان ما تتعدش مرتين.
 */
function receiptsOf(transaction) {
  const raw = Array.isArray(transaction?.supplyReceipts) ? transaction.supplyReceipts : [];
  const receipts = raw
    .map((receipt, index) => ({
      id: receipt?.id || `${transaction?.id || 'row'}-r${index}`,
      amountCents: amountOf(receipt),
      date: receipt?.date || '',
      time: receipt?.time || '',
    }))
    .filter((receipt) => receipt.amountCents > 0);
  if (receipts.length) return receipts;
  // توافق مع العمليات القديمة اللي اتعلّمت «الكاش وصل» قبل الاستلام الجزئي.
  if (transaction?.supplyStatus === SUPPLY_STATUS.received && transaction?.receivedDate) {
    return [{
      id: `legacy-${transaction.id || 'row'}`,
      amountCents: amountOf(transaction),
      date: transaction.receivedDate,
      time: transaction.receivedTime || '',
    }];
  }
  return [];
}

const sumReceipts = (receipts = []) => receipts.reduce((sum, receipt) => sum + receipt.amountCents, 0);

export const isSupplyReceived = (transaction) => isSupply(transaction)
  && supplyState(amountOf(transaction), sumReceipts(receiptsOf(transaction))) === SUPPLY_STATUS.received;

/** كل حركات التوريد، الأحدث الأول. */
export function supplyRows(transactions = []) {
  return live(transactions)
    .filter(isSupply)
    .map((transaction) => {
      const amountCents = amountOf(transaction);
      const receipts = receiptsOf(transaction);
      const receivedCents = sumReceipts(receipts);
      const last = receipts[receipts.length - 1];
      return {
        id: transaction.id,
        date: transaction.date || '',
        time: transaction.time || '',
        supplierId: transaction.supplierId || supplierIdOf(nameOf(transaction)),
        supplierName: nameOf(transaction),
        walletId: transaction.walletId,
        amountCents,
        note: transaction.note || '',
        supplyGroupId: transaction.supplyGroupId || transaction.id,
        status: supplyState(amountCents, receivedCents),
        receipts,
        receivedCents,
        remainingCents: amountCents - receivedCents,
        receivedDate: last?.date || '',
        receivedTime: last?.time || '',
      };
    })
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
      receiptsById: new Map(),
    };
    current.amountCents += row.amountCents;
    current.wallets.push({ walletId: row.walletId, amountCents: row.amountCents });
    current.rowIds.push(row.id);
    row.receipts.forEach((receipt) => current.receiptsById.set(receipt.id, receipt));
    groups.set(row.supplyGroupId, current);
  });
  return Array.from(groups.values())
    .map((group) => {
      const receipts = Array.from(group.receiptsById.values())
        .sort((left, right) => `${left.date}T${left.time}`.localeCompare(`${right.date}T${right.time}`));
      const receivedCents = sumReceipts(receipts);
      const last = receipts[receipts.length - 1];
      return {
        supplyGroupId: group.supplyGroupId,
        supplierId: group.supplierId,
        supplierName: group.supplierName,
        date: group.date,
        time: group.time,
        note: group.note,
        amountCents: group.amountCents,
        wallets: group.wallets,
        rowIds: group.rowIds,
        receipts,
        receivedCents,
        remainingCents: group.amountCents - receivedCents,
        status: supplyState(group.amountCents, receivedCents),
        receivedDate: last?.date || '',
        receivedTime: last?.time || '',
      };
    })
    .sort((left, right) => `${right.date}T${right.time}`.localeCompare(`${left.date}T${left.time}`));
}

/** ملخص كل مورد: اللي اتبعتله، اللي وصل كاش، واللي لسه بره. */
export function supplierSummary({ transactions = [], wallets = [] } = {}) {
  const rows = supplyRows(transactions);
  const walletById = new Map(wallets.map((wallet) => [wallet.id, wallet]));
  const groups = new Map();
  const seenReceipts = new Set();
  rows.forEach((row) => {
    const key = row.supplierId;
    const current = groups.get(key) || {
      supplierId: key,
      supplierName: row.supplierName,
      sentCents: 0,
      receivedCents: 0,
      groups: new Set(),
      walletIds: new Map(),
      lastDate: '',
      lastTime: '',
    };
    current.sentCents += row.amountCents;
    row.receipts.forEach((receipt) => {
      if (seenReceipts.has(receipt.id)) return;
      seenReceipts.add(receipt.id);
      current.receivedCents += receipt.amountCents;
    });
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
      outstandingCents: group.sentCents - group.receivedCents,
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

/** حركات الدرج من التوريد: كل استلام بيوصل في يومه، وبالمبلغ اللي وصل بالظبط. */
export function drawerSupplierReceipts({ transactions = [], date }) {
  const seen = new Set();
  const rows = [];
  supplyRows(transactions).forEach((row) => {
    row.receipts.forEach((receipt) => {
      if (seen.has(receipt.id)) return;
      seen.add(receipt.id);
      if (receipt.date !== date) return;
      rows.push({
        id: `supply-${receipt.id}`,
        label: `كاش توريد وصل — ${row.supplierName}`,
        amountCents: receipt.amountCents,
        date: receipt.date,
      });
    });
  });
  return rows;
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
    supplyReceipts: [],
    walletId: part.walletId,
    amountCents: part.amountCents,
    date,
    time: time || '00:00',
    note: String(note || '').trim(),
  }));
}

/**
 * استلام كاش على عملية توريد — كامل أو جزئي.
 * بيرجع الاستلامات الجديدة والحقول اللي تتكتب على حركات العملية،
 * وبيرفض أي استلام يعدّي إجمالي العملية.
 */
export function addSupplyReceipt({ operation, amountCents, date, time, receiptId }) {
  if (!operation || !Number.isSafeInteger(operation.amountCents) || operation.amountCents <= 0) {
    throw new Error('العملية مش معروفة.');
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error('اكتب المبلغ اللي وصل أكبر من صفر.');
  }
  if (!date) throw new Error('تاريخ الاستلام مطلوب.');
  const receivedCents = Number.isSafeInteger(operation.receivedCents) ? operation.receivedCents : 0;
  const remainingCents = operation.amountCents - receivedCents;
  if (remainingCents <= 0) throw new Error('العملية دي اتقفلت بالكامل.');
  if (amountCents > remainingCents) throw new Error('المبلغ أكبر من الباقي على المورد.');
  const stamp = time || '00:00';
  const receipt = {
    id: receiptId || `${operation.supplyGroupId || 'sup'}-${date}-${stamp}-${receivedCents + amountCents}`,
    amountCents,
    date,
    time: stamp,
  };
  const receipts = [...(operation.receipts || []), receipt];
  const totalReceived = receivedCents + amountCents;
  const status = supplyState(operation.amountCents, totalReceived);
  return {
    receipt,
    receipts,
    receivedCents: totalReceived,
    remainingCents: operation.amountCents - totalReceived,
    status,
    fields: {
      supplyReceipts: receipts,
      supplyStatus: status,
      receivedDate: date,
      receivedTime: stamp,
    },
  };
}

/** الحقول اللي بتتحفظ عند تعليم العملية كلها إن الكاش وصل. */
export function receivedFields({ date, time }) {
  if (!date) throw new Error('تاريخ الاستلام مطلوب.');
  return {
    supplyStatus: SUPPLY_STATUS.received,
    receivedDate: date,
    receivedTime: time || '00:00',
  };
}
