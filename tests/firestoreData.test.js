import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ onSnapshot: vi.fn() }));

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((db, ...segments) => segments.join('/')),
  doc: vi.fn(),
  onSnapshot: mocks.onSnapshot,
  serverTimestamp: vi.fn(),
  writeBatch: vi.fn(),
}));
vi.mock('../src/firestore.js', () => ({ db: {} }));

import { DATA_COLLECTIONS, listenUserData } from '../src/lib/firestoreData.js';

describe('Firestore listener status', () => {
  let listeners;

  beforeEach(() => {
    listeners = [];
    mocks.onSnapshot.mockReset();
    mocks.onSnapshot.mockImplementation((_reference, _options, onNext, onError) => {
      listeners.push({ onNext, onError });
      return vi.fn();
    });
  });

  it('reports a listener failure instead of leaving synchronization pending', () => {
    const changes = [];
    const errors = [];
    listenUserData('test-user', (_data, status) => changes.push(status), (error) => errors.push(error));

    listeners.forEach(({ onNext }) => onNext({
      docs: [],
      metadata: { fromCache: false, hasPendingWrites: false },
    }));
    expect(changes.at(-1)).toBe('synced');

    const failure = new Error('permission-denied');
    listeners[0].onError(failure);
    listeners[1].onNext({
      docs: [],
      metadata: { fromCache: false, hasPendingWrites: false },
    });

    expect(changes.at(-1)).toBe('error');
    expect(errors).toEqual([failure]);
    expect(listeners).toHaveLength(DATA_COLLECTIONS.length);
  });
});
