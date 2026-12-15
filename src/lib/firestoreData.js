import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firestore';

export const DATA_COLLECTIONS = [
  'wallets',
  'transactions',
  'cards',
  'cardTransactions',
  'walletOpenings',
  'cardOpenings',
  'dailyClosings',
  'cardClosings',
  'auditLogs',
];

function stripMetadata(record) {
  const { createdAt, updatedAt, ...fields } = record || {};
  return fields;
}

export function listenUserData(uid, onChange, onError) {
  const records = Object.fromEntries(DATA_COLLECTIONS.map((name) => [name, []]));
  const ready = new Set();
  const cacheStatus = new Map();
  const pendingStatus = new Map();
  const listenerErrors = new Set();
  let closed = false;

  const emit = () => {
    if (closed) return;
    const pending = Array.from(pendingStatus.values()).some(Boolean);
    const fromCache = Array.from(cacheStatus.values()).some(Boolean);
    const syncState = listenerErrors.size > 0
      ? 'error'
      : pending ? 'pending' : ready.size < DATA_COLLECTIONS.length || fromCache ? 'syncing' : 'synced';
    onChange({ ...records }, syncState);
  };

  const unsubscribers = DATA_COLLECTIONS.map((name) =>
    onSnapshot(
      collection(db, 'users', uid, name),
      { includeMetadataChanges: true },
      (snapshot) => {
        records[name] = snapshot.docs.map((item) => ({ ...item.data(), id: item.id }));
        ready.add(name);
        cacheStatus.set(name, snapshot.metadata.fromCache);
        pendingStatus.set(name, snapshot.metadata.hasPendingWrites);
        emit();
      },
      (error) => {
        listenerErrors.add(name);
        emit();
        onError(error);
      },
    ),
  );

  return () => {
    closed = true;
    unsubscribers.forEach((unsubscribe) => unsubscribe());
  };
}

export async function saveRecord(uid, collectionName, id, fields, previous, deviceId, onError) {
  const recordRef = id
    ? doc(db, 'users', uid, collectionName, id)
    : doc(collection(db, 'users', uid, collectionName));
  const isUpdate = Boolean(previous);
  const batch = writeBatch(db);
  const now = serverTimestamp();
  const writeFields = { ...fields, updatedAt: now };
  if (!isUpdate) writeFields.createdAt = now;
  batch.set(recordRef, writeFields, { merge: true });

  const auditRef = doc(collection(db, 'users', uid, 'auditLogs'));
  batch.set(auditRef, {
    collectionName,
    recordId: recordRef.id,
    action: isUpdate ? 'update' : 'create',
    oldValue: isUpdate ? stripMetadata(previous) : null,
    newValue: stripMetadata({ ...previous, ...fields }),
    deviceId,
    changedAt: now,
    createdAt: now,
    updatedAt: now,
  });
  batch.commit().catch(onError);
  return recordRef.id;
}

export async function saveBatch(uid, items, deviceId) {
  if (items.length > 240) throw new Error('الملف كبير جدًا للاسترجاع دفعة واحدة. قسّمه إلى ملفات أصغر.');
  const batch = writeBatch(db);
  const now = serverTimestamp();
  items.forEach(({ collectionName, id, fields }) => {
    if (collectionName === 'auditLogs') {
      const importedAuditRef = doc(collection(db, 'users', uid, 'auditLogs'));
      batch.set(importedAuditRef, {
        collectionName: 'backupImport',
        recordId: id,
        action: 'restore',
        oldValue: null,
        newValue: { sourceAudit: fields, sourceAuditId: id },
        deviceId,
        changedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return;
    }
    const recordRef = doc(db, 'users', uid, collectionName, id);
    batch.set(recordRef, { ...fields, createdAt: now, updatedAt: now }, { merge: false });
    const auditRef = doc(collection(db, 'users', uid, 'auditLogs'));
    batch.set(auditRef, {
      collectionName,
      recordId: id,
      action: 'restore',
      oldValue: null,
      newValue: fields,
      deviceId,
      changedAt: now,
      createdAt: now,
      updatedAt: now,
    });
  });
  await batch.commit();
}

/**
 * تعديل حقل على مجموعة سجلات موجودة في دفعات (أرشفة/استرجاع التصفير).
 * بيحافظ على createdAt زي ما هو، وبيحدّث updatedAt لوقت السيرفر، ويسجّل سطر في سجل التعديلات لكل دفعة.
 */
export async function markRecords(uid, items, fields, deviceId, action = 'archive') {
  const chunkSize = 200;
  let written = 0;
  for (let index = 0; index < items.length; index += chunkSize) {
    const chunk = items.slice(index, index + chunkSize);
    const batch = writeBatch(db);
    const now = serverTimestamp();
    chunk.forEach(({ collectionName, id }) => {
      batch.set(doc(db, 'users', uid, collectionName, id), { ...fields, updatedAt: now }, { merge: true });
    });
    batch.set(doc(collection(db, 'users', uid, 'auditLogs')), {
      collectionName: action,
      recordId: `${action}-${Date.now()}-${index}`,
      action: action === 'restore' ? 'restore' : 'update',
      oldValue: null,
      newValue: { action, count: chunk.length },
      deviceId,
      changedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await batch.commit();
    written += chunk.length;
  }
  return written;
}

export function collectionIsAllowed(name) {
  return DATA_COLLECTIONS.includes(name) && name !== 'auditLogs';
}

