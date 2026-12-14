import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence, browserSessionPersistence, connectAuthEmulator, getAuth,
  GoogleAuthProvider, inMemoryPersistence, setPersistence,
} from 'firebase/auth';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseConfigured = Object.values(config).every(Boolean);
let app;
let auth;
let googleProvider;
let persistenceReady = Promise.resolve('unknown');

if (firebaseConfigured) {
  app = initializeApp(config);
  auth = getAuth(app);
  if (import.meta.env.DEV && import.meta.env.VITE_USE_FIREBASE_EMULATORS === 'true') {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  }
  googleProvider = new GoogleAuthProvider();
  // الجلسة تُحفظ محليًا بشكل صريح. لو المتصفح مانع التخزين أو الـIndexedDB
  // ننزل بالتدريج للجلسة المؤقتة ثم للذاكرة بدل ما تسجيل الدخول يضيع بعد الرجوع.
  persistenceReady = setPersistence(auth, browserLocalPersistence)
    .then(() => 'local')
    .catch(() => setPersistence(auth, browserSessionPersistence)
      .then(() => 'session')
      .catch(() => setPersistence(auth, inMemoryPersistence)
        .then(() => 'memory')
        .catch(() => 'unknown')));
}

export { app, auth, googleProvider, persistenceReady };
