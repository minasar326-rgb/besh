import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  addDoc, collection, deleteDoc, disableNetwork, doc, enableNetwork, getDoc, getDocs,
  onSnapshot, serverTimestamp, setDoc, updateDoc, waitForPendingWrites,
} from 'firebase/firestore';

let environment;
const uid = 'ledger-owner';
const validTransaction = (overrides = {}) => ({
  type: 'in',
  amountCents: 1234,
  date: '2026-04-03',
  time: '10:30',
  walletId: 'wallet-a',
  fromWalletId: null,
  toWalletId: null,
  counterparty: 'عميل',
  note: '',
  deletedAt: null,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...overrides,
});
const validWallet = (overrides = {}) => ({
  name: 'محفظة اختبار',
  number: '',
  kind: 'محفظة إلكترونية',
  color: '#0f766e',
  initialBalanceCents: 0,
  startDate: '2026-04-03',
  dailyLimitCents: null,
  monthlyLimitCents: null,
  archivedAt: null,
  deletedAt: null,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...overrides,
});

beforeAll(async () => {
  environment = await initializeTestEnvironment({
    projectId: 'demo-masareef',
    firestore: {
      host: '127.0.0.1',
      port: 8180,
      rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'),
    },
  });
});

afterAll(async () => {
  await environment?.cleanup();
});

describe('Firestore access controls and offline/concurrent writes', () => {
  it('rejects invalid amounts and permanent deletion', async () => {
    const db = environment.authenticatedContext(uid).firestore();
    const transactions = collection(db, 'users', uid, 'transactions');
    await assertFails(addDoc(transactions, validTransaction({ amountCents: -1 })));

    const reference = await assertSucceeds(addDoc(transactions, validTransaction()));
    await assertFails(deleteDoc(reference));
  });

  it('keeps audit records append-only', async () => {
    const db = environment.authenticatedContext(uid).firestore();
    const reference = await assertSucceeds(addDoc(collection(db, 'users', uid, 'auditLogs'), {
      collectionName: 'transactions',
      recordId: 'ledger-entry',
      action: 'create',
      oldValue: null,
      newValue: { amountCents: 500 },
      deviceId: 'test-device',
      changedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }));
    await assertFails(updateDoc(reference, { newValue: { amountCents: 1 } }));
    await assertFails(deleteDoc(reference));
  });

  it('keeps an offline write pending locally and uploads it after reconnect', async () => {
    const db = environment.authenticatedContext('offline-owner').firestore();
    await disableNetwork(db);
    const reference = doc(collection(db, 'users', 'offline-owner', 'transactions'));
    const pendingWrite = setDoc(reference, validTransaction());
    const localRecord = await getDoc(reference);
    expect(localRecord.exists()).toBe(true);
    expect(localRecord.metadata.hasPendingWrites).toBe(true);

    await enableNetwork(db);
    await pendingWrite;
    await waitForPendingWrites(db);
    expect((await getDoc(reference)).metadata.hasPendingWrites).toBe(false);
  });

  it('stores two simultaneous device writes as separate records', async () => {
    const firstDevice = environment.authenticatedContext('shared-owner').firestore();
    const secondDevice = environment.authenticatedContext('shared-owner').firestore();
    const collectionPath = ['users', 'shared-owner', 'transactions'];
    const [first, second] = await Promise.all([
      addDoc(collection(firstDevice, ...collectionPath), validTransaction({ amountCents: 2100 })),
      addDoc(collection(secondDevice, ...collectionPath), validTransaction({ amountCents: 3400 })),
    ]);
    expect(first.id).not.toBe(second.id);
    const records = await getDocs(collection(firstDevice, ...collectionPath));
    expect(records.size).toBe(2);
    expect(records.docs.reduce((sum, item) => sum + item.data().amountCents, 0)).toBe(5500);
  });

  it('syncs an optional pinned flag between devices without changing legacy wallet fields', async () => {
    const firstDevice = environment.authenticatedContext('pinned-owner').firestore();
    const secondDevice = environment.authenticatedContext('pinned-owner').firestore();
    const walletPath = ['users', 'pinned-owner', 'wallets', 'pinned-wallet'];
    const firstWallet = doc(firstDevice, ...walletPath);
    const secondWallet = doc(secondDevice, ...walletPath);
    await assertSucceeds(setDoc(firstWallet, validWallet({ pinned: true })));
    expect((await getDoc(secondWallet)).data().pinned).toBe(true);

    let unsubscribe = () => {};
    const receivedUpdate = new Promise((resolve) => {
      unsubscribe = onSnapshot(secondWallet, (snapshot) => {
        if (snapshot.exists() && snapshot.data().pinned === false) {
          unsubscribe();
          resolve(true);
        }
      });
    });
    await assertSucceeds(updateDoc(firstWallet, {
      pinned: false,
      updatedAt: serverTimestamp(),
    }));

    await expect(receivedUpdate).resolves.toBe(true);
    expect((await getDoc(secondWallet)).data().name).toBe('محفظة اختبار');
  });

  it('does not allow reading another account', async () => {
    const owner = environment.authenticatedContext(uid).firestore();
    const other = environment.authenticatedContext('someone-else').firestore();
    await assertSucceeds(addDoc(collection(owner, 'users', uid, 'transactions'), validTransaction()));
    await assertFails(getDocs(collection(other, 'users', uid, 'transactions')));
  });
});


describe('new money flows stay inside the existing Firestore rules', () => {
  const drawerDay = (overrides = {}) => ({
    walletId: '__drawer__',
    date: '2026-04-03',
    openingCents: 100000,
    instantCents: 5000,
    actualCents: 100000,
    actualBalanceCents: 100000,
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  });
  const machineEntry = (overrides = {}) => ({
    cardId: 'machine-a',
    amountCents: 2250,
    date: '2026-04-03',
    time: '10:30',
    note: 'حركة مكنة',
    deletedAt: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  });

  it('accepts a client receipt and the delivery update on the same record', async () => {
    const db = environment.authenticatedContext(uid).firestore();
    const ref = doc(collection(db, 'users', uid, 'transactions'));
    await assertSucceeds(setDoc(ref, validTransaction({
      clientKind: 'receive',
      receiptStatus: 'pending',
      profitCents: 0,
      handedOverCents: 0,
      deliveredDate: null,
      deliveredTime: null,
    })));
    await assertSucceeds(updateDoc(ref, {
      receiptStatus: 'received',
      profitCents: 200,
      handedOverCents: 1034,
      deliveredDate: '2026-04-03',
      deliveredTime: '12:00',
      updatedAt: serverTimestamp(),
    }));
  });

  it('accepts the drawer day record and later edits to it', async () => {
    const db = environment.authenticatedContext(uid).firestore();
    const ref = doc(db, 'users', uid, 'dailyClosings', '__drawer___2026-04-03');
    await assertSucceeds(setDoc(ref, drawerDay()));
    await assertSucceeds(updateDoc(ref, {
      openingCents: 120000,
      actualCents: 121000,
      actualBalanceCents: 121000,
      updatedAt: serverTimestamp(),
    }));
  });

  it('accepts machine feeds and charges, including a negative profit', async () => {
    const db = environment.authenticatedContext(uid).firestore();
    await assertSucceeds(addDoc(collection(db, 'users', uid, 'cardTransactions'), machineEntry({
      kind: 'feed',
      source: 'wallet',
      walletId: 'wallet-a',
      linkedTransactionId: 'feed-1',
    })));
    await assertSucceeds(addDoc(collection(db, 'users', uid, 'cardTransactions'), machineEntry({
      kind: 'charge',
      profitCents: -100,
    })));
  });

  it('still refuses hard deletes on the new records', async () => {
    const db = environment.authenticatedContext(uid).firestore();
    const ref = await addDoc(collection(db, 'users', uid, 'transactions'), validTransaction({ clientKind: 'receive', receiptStatus: 'pending' }));
    await assertFails(deleteDoc(ref));
  });
});
