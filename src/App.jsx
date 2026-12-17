import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, Archive, ArrowDownLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, BadgeDollarSign,
  Banknote, Boxes, CalendarDays, Check, CircleAlert, ClipboardList, Coins, Download,
  FileSpreadsheet, Filter, HandCoins, Home, LockKeyhole, LogOut, Menu, Moon, PiggyBank,
  Plus, RefreshCw, Search, Send, Settings, ShieldCheck, Star, Sun, Trash2, TrendingUp, Undo2, Wallet, X,
} from 'lucide-react';
import { getRedirectResult, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut } from 'firebase/auth';
import { auth, firebaseConfigured, googleProvider, persistenceReady } from './firebase';
import { buildTransactionsXlsx, buildYearlyReportXlsx } from './lib/excelExport';
import { filterAndSortWallets } from './lib/walletList';
import { BACK_EVENT, createBackStack, hasUnsavedInput, navViewSignature } from './lib/backStack';
import {
  calculateCardDay, calculateWalletDay, formatMoney, getCardBalanceBeforeDate,
  getWalletBalanceBeforeDate, parseMoneyToCents, signedWalletDelta, summarizeExternalFlows,
  validateTransaction,
} from './lib/accounting';
import {
  CLIENT_KIND, DRAWER_ACCOUNT_ID, RECEIPT_STATUS, clientDaySummary, clientProfitCents,
  clientStatusLabel, deliveriesOn, deliverySplit, handedCentsOf, isClientReceive, isClientSend,
  isDeliverySkipped, pendingByWallet, pendingReceipts, skippedReceipts, walletClientSummary,
} from './lib/clientTransfers';
import {
  FEED_SOURCE, FEED_SOURCE_LABELS, MACHINE_KIND, isMachineCharge, isMachineFeed,
  machineProfitPeriods, machineTotals,
} from './lib/machine';
import { PERIOD, dailySeries, homeSummary, periodRange, profitEvents, profitEventLabel, seriesTotals } from './lib/home';
import { inventorySummary } from './lib/drawer';
import { BACKUP_RECORD_ID, backupAgeLabel, backupRecordFields, backupStatus } from './lib/backup';
import {
  ARCHIVE_ACCOUNT_ID, archiveRecord, archiveRecordFields, archiveTargets, resetPlan, snapshotBalances, visibleRecords,
} from './lib/archive';
import {
  DEBT_ACCOUNT_ID, DEBT_METHOD, DEBT_METHOD_LABELS, DEBT_PAYMENT_ACCOUNT_ID, DEBT_SOURCE, DEBT_SOURCE_LABELS,
  customerNameOf, customerNames, customerStatement, customerSummary, debtPaymentRecords, debtRecords, debtState,
  openDebts, totalOwedCents,
} from './lib/debts';
import {
  SALE_ACCOUNT_ID, SALE_PAYMENT, SALE_PAYMENT_LABELS, isCreditSale, saleRecords, salesSummary,
} from './lib/sales';
import { cashFlow, walletCashPositions } from './lib/cashFlow';
import { SUPPLY_STATUS, SUPPLY_STATUS_LABELS, addSupplyReceipt, buildSupplyTransactions, supplyOperations, supplierSummary } from './lib/suppliers';
import { movementLabel, walletDetail } from './lib/walletDetail';
import { REPORT_COLUMNS, dailyReport, indexLine } from './lib/dailyReport';
import { AR_MONTHS, yearlyReport } from './lib/yearlyReport';
import { DEMO_STORAGE_KEY, DEMO_USER, buildDemoData } from './lib/demoData';

const today = () => {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const localDateTime = () => {
  const date = new Date();
  return `${today()}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};
const deviceId = () => {
  let id = localStorage.getItem('masareef-device-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('masareef-device-id', id);
  }
  return id;
};
const visibleRecord = (record) => !record.deletedAt;
const dateMonth = (date) => date.slice(0, 7);

const isIosDevice = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandaloneApp = () => window.matchMedia?.('(display-mode: standalone)')?.matches === true
  || navigator.standalone === true;
const isInAppBrowser = () => /(FBAN|FBAV|FB_IAB|Instagram|Line\/|Twitter|Telegram|WhatsApp|Snapchat|MicroMessenger|; wv\))/i.test(navigator.userAgent);
// في التطبيق المثبّت وعلى iOS النوافذ المنبثقة بتفشل أو بتضيع النتيجة، فنسجّل بالتحويل.
const preferRedirectSignIn = () => isStandaloneApp() || isIosDevice();
const REDIRECT_FALLBACK_CODES = [
  'auth/popup-blocked',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
  'auth/internal-error',
];
const shouldFallbackToRedirect = (error) => REDIRECT_FALLBACK_CODES.includes(error?.code);
const signInFailureKey = 'masareef-signin-failures';
const signInFailureCount = () => {
  try {
    return Number(sessionStorage.getItem(signInFailureKey) || 0) || 0;
  } catch (error) {
    return 0;
  }
};
const noteSignInFailure = () => {
  try {
    sessionStorage.setItem(signInFailureKey, String(signInFailureCount() + 1));
  } catch (error) {
    /* المتصفح مانع التخزين؛ نكمل من غير عدّاد */
  }
};
const clearSignInFailures = () => {
  try {
    sessionStorage.removeItem(signInFailureKey);
  } catch (error) {
    /* تجاهل */
  }
};
const signInErrorMessage = (error) => {
  const code = error?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return 'اتقفلت نافذة تسجيل الدخول قبل ما تخلص. اضغط «الدخول باستخدام Google» تاني وكمّل لآخر خطوة.';
  if (code === 'auth/popup-blocked') return 'المتصفح منع نافذة تسجيل الدخول. اسمح بالنوافذ المنبثقة للموقع أو افتحه في كروم أو سفاري.';
  if (code === 'auth/operation-not-supported-in-this-environment' || code === 'auth/web-storage-unsupported') return 'المتصفح ده مش بيدعم تسجيل الدخول بجوجل من هنا. افتح الموقع في كروم أو سفاري.';
  if (code === 'auth/unauthorized-domain') return 'النطاق الحالي مش مضاف في Authorized domains بمشروع Firebase.';
  if (code === 'auth/network-request-failed') return 'تعذر الاتصال بالسيرفر. اتأكد من الإنترنت وجرّب تاني.';
  if (code === 'auth/account-exists-with-different-credential') return 'فيه حساب بنفس البريد بطريقة دخول تانية. جرّب بحساب جوجل تاني.';
  if (code === 'auth/too-many-requests') return 'محاولات كتير في وقت قصير. استنى شوية وجرّب تاني.';
  return `تعذر تسجيل الدخول بجوجل: ${error?.message || 'خطأ غير معروف'}`;
};
const parseSignedMoney = (value) => {
  const text = String(value ?? '').trim();
  const negative = text.startsWith('-') || text.startsWith('−');
  const cents = parseMoneyToCents(negative ? text.slice(1) : text);
  return negative ? -cents : cents;
};
const parseSignedMoneySafe = (value) => {
  try {
    return parseSignedMoney(value);
  } catch (error) {
    return null;
  }
};
const centsToInput = (cents) => (Number.isSafeInteger(cents) ? (cents / 100).toFixed(2) : '');
/** نفس أرقام باقي الشاشات (عربية-هندية) في الأرقام المعروضة واللي بتتكتب في نافذة التسليم. */
const arabicDigits = (value) => String(value ?? '').replace(/[0-9]/g, (digit) => String.fromCharCode(0x660 + Number(digit)));
// تاريخ واحد في التطبيق كله: ١٧/١٢/٢٠٢٦ (يوم/شهر/سنة) بأرقام عربية.
const formatTime = (time) => (typeof time === 'string' && /^\d{2}:\d{2}$/.test(time) ? arabicDigits(time) : (time || ''));
const formatDay = (iso) => {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso || '';
  const [year, month, day] = iso.split('-');
  return `${arabicDigits(day)}/${arabicDigits(month)}/${arabicDigits(year)}`;
};
const inputToCents = (value) => {
  if (!String(value ?? '').trim()) return null;
  try {
    return parseMoneyToCents(value);
  } catch (error) {
    return null;
  }
};
// كل شاشات التطبيق في القائمة: مفيش شاشة مدفونة.
const NAV_ITEMS = [
  { id: 'home', title: 'الرئيسية', icon: Home },
  { id: 'wallets', title: 'المحافظ', icon: Wallet },
  { id: 'machine', title: 'فوري', icon: Banknote },
  { id: 'deliver', title: 'التسليم', icon: HandCoins },
  { id: 'sales', title: 'المبيعات', icon: BadgeDollarSign },
  { id: 'debts', title: 'الشكك', icon: ClipboardList },
  { id: 'suppliers', title: 'المورد', icon: HandCoins },
  { id: 'reports', title: 'التقارير', icon: FileSpreadsheet },
  { id: 'settings', title: 'الإعدادات', icon: Settings },
];
// شريط الموبايل: أربع شاشات أساسية + «المزيد» بتفتح باقي الشاشات كلها.
const MOBILE_NAV_ITEMS = [NAV_ITEMS[0], NAV_ITEMS[1], NAV_ITEMS[2], NAV_ITEMS[4]];
// خريطة الشاشات اللي بتظهر في الرئيسية عشان أي حد يشوف التطبيق كله من أول نظرة.
const SCREEN_INDEX = [
  { id: 'wallets', title: 'المحافظ', icon: Wallet },
  { id: 'transactions', title: 'العمليات', icon: ArrowLeftRight },
  { id: 'closing', title: 'التقفيل', icon: Check },
  { id: 'trash', title: 'السلة والسجل', icon: Trash2 },
  { id: 'machine', title: 'فوري', icon: Banknote },
  { id: 'deliver', title: 'التسليم', icon: HandCoins },
  { id: 'sales', title: 'المبيعات', icon: BadgeDollarSign },
  { id: 'debts', title: 'الشكك', icon: ClipboardList },
  { id: 'suppliers', title: 'المورد', icon: HandCoins },
  { id: 'reports', title: 'التقارير', icon: FileSpreadsheet },
  { id: 'settings', title: 'الإعدادات', icon: Settings },
];
const PAGE_TITLES = { wallet: 'تفاصيل المحفظة', deliver: 'تسليم', settings: 'الإعدادات', homeDetail: 'التفاصيل', suppliers: 'المورد' };

/**
 * طبقة فوق الشاشة (نافذة أو فورم) بتقفل نفسها لما ييجي حدث الرجوع،
 * قبل ما المكدس يرجّع الصفحة اللي قبلها.
 */
function useCloseOnBack(active, onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!active) return undefined;
    const handler = (event) => {
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener(BACK_EVENT, handler);
    return () => window.removeEventListener(BACK_EVENT, handler);
  }, [active]);
}

/** علامة العرض التجريبي: بتفضل مع إعادة تحميل الصفحة، وبتنتهي مع الجلسة. */
const readDemoFlag = () => {
  try {
    return sessionStorage.getItem(DEMO_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

const EMPTY_DATA = {
  wallets: [], transactions: [], cards: [], cardTransactions: [], walletOpenings: [],
  cardOpenings: [], dailyClosings: [], cardClosings: [], auditLogs: [],
};

function App() {
  const [user, setUser] = useState(null);
  // وضع العرض التجريبي: بيانات وهمية في الذاكرة فقط، من غير أي اتصال بـ Firestore.
  const [demoMode, setDemoMode] = useState(readDemoFlag);
  const [authReady, setAuthReady] = useState(!firebaseConfigured);
  const [rawData, setRawData] = useState(() => (readDemoFlag() ? buildDemoData(today()) : EMPTY_DATA));
  // الأرقام بتتحسب من السجلات الظاهرة بس: المحذوف والمؤرشف (تصفير بيانات التجربة) مش داخلين.
  const data = useMemo(() => ({
    wallets: visibleRecords(rawData.wallets),
    transactions: visibleRecords(rawData.transactions),
    cards: visibleRecords(rawData.cards),
    cardTransactions: visibleRecords(rawData.cardTransactions),
    walletOpenings: visibleRecords(rawData.walletOpenings),
    cardOpenings: visibleRecords(rawData.cardOpenings),
    dailyClosings: visibleRecords(rawData.dailyClosings),
    cardClosings: visibleRecords(rawData.cardClosings),
    auditLogs: rawData.auditLogs,
  }), [rawData]);
  const [syncState, setSyncState] = useState('offline');
  const [page, setPage] = useState('home');
  const [walletDetailId, setWalletDetailId] = useState(null);
  const [walletTab, setWalletTab] = useState('list');
  const [selectedDate, setSelectedDate] = useState(today());
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [walletFilter, setWalletFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [pinLocked, setPinLocked] = useState(Boolean(localStorage.getItem('masareef-pin-hash')));
  const [pinInput, setPinInput] = useState('');
  const [darkMode, setDarkMode] = useState(localStorage.getItem('masareef-dark') === 'true');
  const [menuOpen, setMenuOpen] = useState(false);
  const [homePeriod, setHomePeriod] = useState(PERIOD.day);
  // كل زيادة هنا بتفتح فورم التوريد لما نروح لصفحة المورد (كارت التوريد من الرئيسية)
  const [supplyFormSignal, setSupplyFormSignal] = useState(0);
  const [homeDetail, setHomeDetail] = useState('in');
  const [salesPeriod, setSalesPeriod] = useState(PERIOD.day);
  const [salesFrom, setSalesFrom] = useState('');
  const [salesTo, setSalesTo] = useState('');
  const [debtCustomer, setDebtCustomer] = useState('');
  const [salesTab, setSalesTab] = useState('sales');
  const [deliverTargetId, setDeliverTargetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [lastBackupFile, setLastBackupFile] = useState('');
  const signingInRef = useRef(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [updateRegistration, setUpdateRegistration] = useState(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [installed, setInstalled] = useState(false);
  const applyingUpdate = useRef(false);
  const inspectedRegistration = useRef(null);

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

  useEffect(() => {
    const standalone = window.matchMedia('(display-mode: standalone)');
    const updateInstalledState = () => setInstalled(standalone.matches || navigator.standalone === true);
    const installable = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const appInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    const inspectRegistration = (registration) => {
      if (inspectedRegistration.current === registration) return;
      inspectedRegistration.current = registration;
      setUpdateRegistration(registration);
      if (registration.waiting && navigator.serviceWorker.controller) setUpdateAvailable(true);
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) setUpdateAvailable(true);
        });
      });
      registration.update().catch((error) => setNotice(`تعذر التحقق من تحديث التطبيق: ${error.message}`));
    };
    const workerReady = (event) => inspectRegistration(event.detail);
    const workerError = (event) => setNotice(`تعذر تسجيل العمل دون اتصال: ${event.detail.message}`);
    const controllerChanged = () => {
      if (applyingUpdate.current) window.location.reload();
    };

    updateInstalledState();
    standalone.addEventListener('change', updateInstalledState);
    window.addEventListener('beforeinstallprompt', installable);
    window.addEventListener('appinstalled', appInstalled);
    window.addEventListener('masareef-sw-ready', workerReady);
    window.addEventListener('masareef-sw-error', workerError);
    navigator.serviceWorker?.addEventListener('controllerchange', controllerChanged);
    navigator.serviceWorker?.ready.then(inspectRegistration).catch((error) => console.error('تعذر فحص تحديث التطبيق:', error));
    return () => {
      standalone.removeEventListener('change', updateInstalledState);
      window.removeEventListener('beforeinstallprompt', installable);
      window.removeEventListener('appinstalled', appInstalled);
      window.removeEventListener('masareef-sw-ready', workerReady);
      window.removeEventListener('masareef-sw-error', workerError);
      navigator.serviceWorker?.removeEventListener('controllerchange', controllerChanged);
    };
  }, []);

  const promptInstall = async () => {
    if (installPrompt) {
      try {
        await installPrompt.prompt();
        await installPrompt.userChoice;
        setInstallPrompt(null);
      } catch (error) {
        setNotice(`تعذر فتح تثبيت التطبيق: ${error.message}`);
      }
      return;
    }
    if (isIos || !installed) setShowInstallHelp(true);
  };
  const applyUpdate = () => {
    if (!updateRegistration?.waiting) return;
    applyingUpdate.current = true;
    updateRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
  };

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('masareef-dark', String(darkMode));
  }, [darkMode]);

  // ===== الرجوع الداخلي =====
  const navView = useMemo(() => ({ page, walletDetailId, homeDetail, deliverTargetId, modal, menuOpen, showInstallHelp }),
    [page, walletDetailId, homeDetail, deliverTargetId, modal, menuOpen, showInstallHelp]);
  const navSignature = navViewSignature(navView);
  const navViewRef = useRef(navView);
  const navSignatureRef = useRef(navSignature);
  const navRestoreRef = useRef(null);
  const navArmedRef = useRef(false);
  const goBack = useCallback(() => { window.history.back(); }, []);

  const applyView = useCallback((view) => {
    setPage(view.page);
    setWalletDetailId(view.walletDetailId);
    setHomeDetail(view.homeDetail);
    setDeliverTargetId(view.deliverTargetId);
    setModal(view.modal);
    setMenuOpen(false);
    setShowInstallHelp(view.showInstallHelp);
  }, []);

  const backStackRef = useRef(null);
  if (!backStackRef.current) {
    backStackRef.current = createBackStack({
      history: window.history,
      hasUnsavedInput: () => hasUnsavedInput(document),
      confirmLeave: () => window.confirm('فيه بيانات لسه ما اتحفظتش. تحب تسيبها وترجع؟'),
      dispatchBack: () => {
        const backEvent = new CustomEvent(BACK_EVENT, { cancelable: true });
        window.dispatchEvent(backEvent);
        return backEvent.defaultPrevented;
      },
      onRestore: (view) => {
        navRestoreRef.current = navViewSignature(view);
        applyView(view);
      },
      onRoot: () => setNotice('دوس رجوع تاني للخروج من التطبيق'),
    });
  }

  // مدخل احتياطي في تاريخ المتصفح، عشان أول رجوع على الرئيسية ميلاقيش نفسه بيقفل التطبيق
  useEffect(() => {
    if ((!user && !demoMode) || navArmedRef.current) return;
    navArmedRef.current = true;
    window.history.pushState({ masareefNav: 'root' }, '');
  }, [user, demoMode]);

  // كل انتقال جوه التطبيق: بنحفظ الشاشة اللي كنا فيها ونضيف خطوة في التاريخ
  useEffect(() => {
    const previousView = navViewRef.current;
    const previousSignature = navSignatureRef.current;
    navViewRef.current = navView;
    navSignatureRef.current = navSignature;
    if (navSignature === previousSignature) return;
    const pendingRestore = navRestoreRef.current;
    navRestoreRef.current = null;
    if (pendingRestore === navSignature) return;
    if (!navArmedRef.current) return;
    backStackRef.current.record(previousView, navView);
  }, [navView, navSignature]);

  // الرجوع: الطبقات الأول، وبعدين خطوة لورا، وعلى الرئيسية رسالة قصيرة
  useEffect(() => {
    const handleBack = () => { backStackRef.current.handlePop(); };
    window.addEventListener('popstate', handleBack);
    return () => window.removeEventListener('popstate', handleBack);
  }, []);

  useEffect(() => {
    if (!firebaseConfigured) return undefined;
    return onAuthStateChanged(auth, (nextUser) => {
      if (nextUser) clearSignInFailures();
      setUser(nextUser);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!firebaseConfigured) return undefined;
    let cancelled = false;
    getRedirectResult(auth).catch((error) => {
      if (!cancelled) setNotice(signInErrorMessage(error));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (demoMode) {
      setSyncState('demo');
      return undefined;
    }
    if (!user) {
      setSyncState('offline');
      return undefined;
    }
    setSyncState(navigator.onLine ? 'syncing' : 'offline');
    let cancelled = false;
    let unsubscribe;
    import('./lib/firestoreData').then(({ listenUserData }) => {
      if (cancelled) return;
      unsubscribe = listenUserData(user.uid, (nextData, nextSyncState) => {
        setRawData(nextData);
        setSyncState(nextSyncState === 'pending'
          ? navigator.onLine ? 'pending' : 'pending-offline'
          : navigator.onLine ? nextSyncState : 'offline');
      }, (error) => {
        setSyncState('error');
        setNotice(`تعذرت مزامنة البيانات: ${error.message}`);
      });
    }).catch((error) => {
      if (!cancelled) {
        setSyncState('error');
        setNotice(`تعذر تشغيل مزامنة Firestore: ${error.message}`);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [user, demoMode]);

  useEffect(() => {
    if (demoMode) return undefined;
    const online = () => setSyncState((current) => current === 'pending-offline' ? 'pending' : current === 'offline' ? 'syncing' : current);
    const offline = () => setSyncState((current) => current === 'pending' || current === 'pending-offline' ? 'pending-offline' : 'offline');
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, []);

  const wallets = useMemo(() => data.wallets.filter(visibleRecord), [data.wallets]);
  const activeWallets = useMemo(() => wallets.filter((item) => !item.archivedAt), [wallets]);
  const cards = useMemo(() => data.cards.filter(visibleRecord), [data.cards]);
  const activeCardsForBalance = useMemo(() => cards.filter((item) => !item.archivedAt), [cards]);
  const todayFlows = useMemo(() => summarizeExternalFlows(data.transactions, selectedDate), [data.transactions, selectedDate]);
  const activeTransactions = useMemo(
    () => data.transactions.filter(visibleRecord).sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`)),
    [data.transactions],
  );
  const activeCardTransactions = useMemo(
    () => data.cardTransactions.filter(visibleRecord).sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`)),
    [data.cardTransactions],
  );

  const balanceForWallet = (wallet, date = selectedDate) => getWalletBalanceBeforeDate({
    wallet,
    date,
    transactions: data.transactions,
    openings: data.walletOpenings,
    closings: data.dailyClosings,
  });
  const walletDay = (wallet, date = selectedDate) => {
    const openingBalanceCents = balanceForWallet(wallet, date);
    return openingBalanceCents == null ? null : calculateWalletDay({
      walletId: wallet.id,
      date,
      openingBalanceCents,
      transactions: data.transactions,
    });
  };
  const balanceForCard = (card, date = selectedDate) => getCardBalanceBeforeDate({
    card,
    date,
    transactions: data.cardTransactions,
    openings: data.cardOpenings,
    closings: data.cardClosings,
  });
  const cardDay = (card, date = selectedDate) => {
    const openingBalanceCents = balanceForCard(card, date);
    return openingBalanceCents == null ? null : calculateCardDay({
      cardId: card.id,
      date,
      openingBalanceCents,
      transactions: data.cardTransactions,
    });
  };

  const openWallet = (walletId) => {
    setWalletDetailId(walletId);
    setPage('wallet');
    setMenuOpen(false);
  };

  const walletsTotalCents = activeWallets.reduce((sum, wallet) => {
    const day = walletDay(wallet);
    return day ? sum + day.expectedBalanceCents : sum;
  }, 0);

  // المبيعات والشكك: سجلات محفوظة في تقفيل المحافظ بمعرّفات محفوظة، مش في المحافظ ولا الدرج.
  const debtPayments = useMemo(() => debtPaymentRecords(data.dailyClosings), [data.dailyClosings]);
  const debts = useMemo(() => debtRecords(data.dailyClosings), [data.dailyClosings]);
  const sales = useMemo(() => saleRecords(data.dailyClosings), [data.dailyClosings]);
  const debtSummary = useMemo(() => customerSummary({ debts, payments: debtPayments }), [debts, debtPayments]);
  const owedTotalCents = useMemo(() => totalOwedCents({ debts, payments: debtPayments }), [debts, debtPayments]);
  const debtStatement = debtCustomer ? customerStatement({ customer: debtCustomer, debts, payments: debtPayments }) : null;
  const knownCustomers = useMemo(() => customerNames({ debts, sales }), [debts, sales]);
  const salesRange = salesPeriod === 'custom'
    ? { from: salesFrom || selectedDate, to: salesTo || salesFrom || selectedDate }
    : periodRange(selectedDate, salesPeriod);
  const salesStats = salesSummary({ sales, payments: debtPayments, from: salesRange.from, to: salesRange.to });

  const inventory = inventorySummary({
    dailyClosings: data.dailyClosings,
    transactions: data.transactions,
    cardTransactions: data.cardTransactions,
    debtPayments,
    walletsTotalCents,
    date: selectedDate,
  });

  const machineBalanceCents = activeCardsForBalance.reduce((sum, card) => {
    const balance = balanceForCard(card);
    return Number.isSafeInteger(balance) ? sum + balance : sum;
  }, 0);
  const homeStats = homeSummary({
    transactions: activeTransactions,
    cardTransactions: activeCardTransactions,
    wallets: activeWallets,
    date: selectedDate,
    period: homePeriod,
    walletsTotalCents,
    machineCents: machineBalanceCents,
    drawerCents: inventory.expectedDrawerCents,
  });
  const homeSeries = dailySeries({
    transactions: activeTransactions,
    cardTransactions: activeCardTransactions,
    date: selectedDate,
    days: 14,
  });
  const homeCash = cashFlow({ transactions: activeTransactions, date: selectedDate, period: homePeriod });
  // كل صف في الرئيسية بيوري رصيد آخر اليوم — نفس الرقم اللي بيتجمّع في «المحافظ» فوق،
  // فرصيد المحافظ في الكارت بيساوي مجموع الصفوف بالظبط. رصيد بداية اليوم بيفضل سطر صغير.
  const walletPositions = walletCashPositions({
    wallets: activeWallets,
    transactions: activeTransactions,
    balanceOf: (wallet) => balanceForWallet(wallet),
    date: selectedDate,
    period: homePeriod,
  }).map((row) => {
    const wallet = activeWallets.find((item) => item.id === row.id);
    const day = wallet ? walletDay(wallet) : null;
    const closingCents = day ? day.expectedBalanceCents : row.balanceCents;
    return { ...row, closingCents, leftCents: closingCents - row.pendingCents };
  });
  const homeProfitEvents = profitEvents({
    transactions: activeTransactions,
    cardTransactions: activeCardTransactions,
    wallets: activeWallets,
    cards,
  });

  const backup = backupStatus({ dailyClosings: data.dailyClosings, today: today() });
  const backupDue = syncState === 'synced' && backup.showReminder;

  const saveBackupState = (fields) => withBusy(() => save(
    'dailyClosings',
    BACKUP_RECORD_ID,
    backupRecordFields(fields),
    backup.record,
  ));

  const dismissBackupReminder = () => saveBackupState({ backupDismissedDate: today() });

  const saveDrawerDay = (values) => withBusy(async () => {
    const record = data.dailyClosings.find((item) => item.walletId === DRAWER_ACCOUNT_ID && item.date === selectedDate);
    const cleanCents = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
    const actualCents = cleanCents(values.actualCents);
    const fields = {
      walletId: DRAWER_ACCOUNT_ID,
      date: selectedDate,
      openingCents: cleanCents(values.openingCents) ?? 0,
      instantCents: cleanCents(values.instantCents) ?? 0,
      actualCents,
      actualBalanceCents: actualCents ?? 0,
      deletedAt: null,
    };
    if (record) await save('dailyClosings', record.id, fields, record);
    else await save('dailyClosings', `${DRAWER_ACCOUNT_ID}_${selectedDate}`, fields, null);
    setNotice('تم حفظ جرد الدرج.');
  });

  // التسليم من أي باب (زرار الصف أو «تسليم لعميل») بيسجّل نفس الحقول بنفس الحساب.
  // deliveredFromWalletId بيتسجل كمصدر الكاش بس؛ الأرصدة زي أي تسليم: الدرج ينقص والمحافظ ثابتة.
  const applyDelivery = async (transaction, delivery) => {
    const split = deliverySplit(transaction.amountCents, delivery.profitCents);
    const handedOverCents = Number.isSafeInteger(delivery.handedOverCents) && delivery.handedOverCents >= 0
      ? delivery.handedOverCents
      : split.handedOverCents;
    const fields = {
      receiptStatus: RECEIPT_STATUS.received,
      profitCents: split.profitCents,
      handedOverCents,
      deliveredDate: delivery.date,
      deliveredTime: delivery.time,
    };
    if (delivery.fromWalletId) fields.deliveredFromWalletId = delivery.fromWalletId;
    if (typeof delivery.counterparty === 'string' && delivery.counterparty !== (transaction.counterparty || '')) {
      fields.counterparty = delivery.counterparty;
    }
    await save('transactions', transaction.id, fields, transaction);
    return { split: { ...split, handedOverCents }, fromWalletId: delivery.fromWalletId || null };
  };

  const deliverNow = (transaction, delivery) => withBusy(async () => {
    const { split } = await applyDelivery(transaction, delivery);
    setNotice(split.profitCents > 0
      ? `كسبت ${formatMoney(split.profitCents)} — سلّمت ${formatMoney(split.handedOverCents)} لـ${transaction.counterparty || 'العميل'}.`
      : `تم تسليم ${formatMoney(split.handedOverCents)} لـ${transaction.counterparty || 'العميل'}.`);
  });

  const addSupply = (payload) => withBusy(async () => {
    const rows = buildSupplyTransactions({ ...payload, date: payload.date || selectedDate });
    for (const fields of rows) {
      // eslint-disable-next-line no-await-in-loop
      await save('transactions', undefined, fields, null);
    }
    setNotice(`تم تسجيل توريد ${formatMoney(payload.amountCents)} لـ${payload.supplierName} — في انتظار الكاش.`);
  });

  // استلام كاش على عملية توريد: كامل أو جزئي. الدرج بيزيد بالمبلغ اللي وصل بس،
  // في يوم وصوله، والباقي بيفضل مستحق على المورد.
  const receiveSupply = (operation, amountCents) => withBusy(async () => {
    const result = addSupplyReceipt({
      operation,
      amountCents,
      date: today(),
      time: new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }),
    });
    for (const rowId of operation.rowIds) {
      const previous = activeTransactions.find((transaction) => transaction.id === rowId);
      if (!previous) continue;
      // eslint-disable-next-line no-await-in-loop
      await save('transactions', rowId, result.fields, previous);
    }
    setNotice(result.remainingCents === 0
      ? `تم استلام ${formatMoney(amountCents)} من ${operation.supplierName} — العملية اتقفلت.`
      : `تم استلام ${formatMoney(amountCents)} من ${operation.supplierName} — فاضل ${formatMoney(result.remainingCents)}.`);
  });

  const undoDelivery = (transaction) => {
    if (!window.confirm('سيتم إلغاء التسليم ورجوع الحركة إلى «لم يُستلم» وإرجاع المبلغ المسلَّم إلى الدرج. متابعة؟')) return undefined;
    return withBusy(async () => {
      await save('transactions', transaction.id, {
        receiptStatus: RECEIPT_STATUS.pending,
        profitCents: 0,
        handedOverCents: 0,
        deliveredDate: null,
        deliveredTime: null,
        deliveredFromWalletId: null,
      }, transaction);
      setNotice('تم إلغاء التسليم وإرجاع الدرج والحركة كما كانا.');
    });
  };

  // «مش للتسليم»: تحويل قديم مش محتاج تسليم — بيتعلّم وبيتشال من المنتظرين، ويرجع بنفس الزرار.
  const skipDelivery = (transaction) => withBusy(async () => {
    await save('transactions', transaction.id, { deliverySkippedAt: today() }, transaction);
    setNotice(`«${transaction.counterparty || 'التحويل'}» اتشال من قايمة التسليم. تقدر ترجّعه من «مش للتسليم».`);
  });

  const restoreDelivery = (transaction) => withBusy(async () => {
    await save('transactions', transaction.id, { deliverySkippedAt: null }, transaction);
    setNotice(`«${transaction.counterparty || 'التحويل'}» رجع لقايمة التسليم.`);
  });

  // كتابة في وضع العرض: بتعدّل الحالة المحلية بس — مفيش Firestore ولا حساب حقيقي.
  const demoWrite = (collectionName, id, fields, previous) => {
    const recordId = id || `demo-new-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setRawData((current) => {
      const list = current[collectionName] || [];
      const exists = list.some((record) => record.id === recordId) || Boolean(previous);
      return {
        ...current,
        [collectionName]: exists
          ? list.map((record) => (record.id === recordId ? { ...record, ...fields } : record))
          : [...list, { ...fields, id: recordId }],
      };
    });
    return recordId;
  };

  // أرشفة/استرجاع جماعي: نفس السلوك محليًا في وضع العرض.
  const markRecords = async (targets, fields, action) => {
    if (demoMode) {
      const keys = new Set(targets.map((target) => `${target.collectionName}:${target.id}`));
      setRawData((current) => Object.fromEntries(Object.entries(current).map(([name, list]) => [
        name,
        Array.isArray(list)
          ? list.map((record) => (keys.has(`${name}:${record.id}`) ? { ...record, ...fields } : record))
          : list,
      ])));
      return targets.length;
    }
    const { markRecords: mark } = await import('./lib/firestoreData');
    return mark(user.uid, targets, fields, deviceId(), action);
  };

  const save = async (collectionName, id, fields, previous) => {
    if (demoMode) return demoWrite(collectionName, id, fields, previous);
    if (!user) throw new Error('يجب تسجيل الدخول أولاً.');
    const { saveRecord } = await import('./lib/firestoreData');
    await saveRecord(user.uid, collectionName, id, fields, previous, deviceId(), (error) => {
      setNotice(`تعذر رفع التغيير إلى Firestore: ${error.message}`);
    });
  };
  const withBusy = async (action) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setNotice(error?.message || 'تعذر حفظ التغييرات. حاول مرة أخرى.');
    } finally {
      setBusy(false);
    }
  };
  // التنقل: الشكك والمبيعات شاشتين جوه صفحة واحدة، فالتبويب بيتحدد مع الصفحة.
  const goNav = (id) => {
    if (id === 'debts' || id === 'sales') {
      setSalesTab(id === 'debts' ? 'debts' : 'sales');
      setDebtCustomer('');
      setPage('sales');
    } else {
      // المحافظ من القائمة تفتح قائمة المحافظ دايمًا، مش آخر تبويب كان مفتوح.
      if (id === 'wallets') setWalletTab('list');
      setPage(id);
    }
    setMenuOpen(false);
  };
  const navActive = (id) => {
    if (id === 'debts') return page === 'sales' && salesTab === 'debts';
    if (id === 'sales') return page === 'sales' && salesTab !== 'debts';
    if (id === 'wallets') return page === 'wallets' || page === 'wallet';
    return page === id;
  };
  // فتح شاشة من خريطة الرئيسية (بما فيها تبويبات المحافظ).
  const openScreen = (id) => {
    if (id === 'transactions' || id === 'closing' || id === 'trash') {
      setWalletTab(id);
      setPage('wallets');
      setMenuOpen(false);
      return;
    }
    goNav(id);
  };

  const showModal = (type, record = null, extra = {}) => {
    setModal({ type, record, ...extra });
    setNotice('');
  };
  const closeModal = () => setModal(null);

  // دخول وخروج العرض التجريبي — مالوش علاقة بتسجيل الدخول الحقيقي.
  const startDemo = () => {
    try {
      sessionStorage.setItem(DEMO_STORAGE_KEY, '1');
    } catch { /* التخزين مقفول: العرض بيفضل شغال في الذاكرة */ }
    setRawData(buildDemoData(today()));
    setDemoMode(true);
    setPage('home');
    setWalletDetailId(null);
    setModal(null);
    setNotice('');
  };
  const exitDemo = () => {
    try {
      sessionStorage.removeItem(DEMO_STORAGE_KEY);
    } catch { /* تجاهل */ }
    setDemoMode(false);
    setRawData(EMPTY_DATA);
    setPage('home');
    setWalletDetailId(null);
    setModal(null);
    setNotice('');
  };

  const handleModalSave = async (form) => {
    if (!user && !demoMode) return;
    await withBusy(async () => {
      const { type, record, date = selectedDate } = modal;
      if (type === 'wallet') {
        const fields = {
          name: form.name.trim(),
          number: form.number.trim(),
          kind: form.kind,
          color: form.color,
          dailyLimitCents: form.dailyLimit ? parseMoneyToCents(form.dailyLimit) : null,
          monthlyLimitCents: form.monthlyLimit ? parseMoneyToCents(form.monthlyLimit) : null,
        };
        if (!fields.name) throw new Error('اكتب اسم المحفظة.');
        if (record) await save('wallets', record.id, fields, record);
        else {
          fields.initialBalanceCents = form.initialBalance ? parseMoneyToCents(form.initialBalance) : 0;
          fields.startDate = form.startDate;
          fields.archivedAt = null;
          fields.deletedAt = null;
          await save('wallets', null, fields, null);
        }
      } else if (type === 'card') {
        const fields = { name: form.name.trim(), number: form.number.trim(), color: form.color };
        if (!fields.name) throw new Error('اكتب اسم الكارت.');
        if (record) await save('cards', record.id, fields, record);
        else {
          fields.initialBalanceCents = form.initialBalance ? parseMoneyToCents(form.initialBalance) : 0;
          fields.startDate = form.startDate;
          fields.archivedAt = null;
          fields.deletedAt = null;
          await save('cards', null, fields, null);
        }
      } else if (type === 'transaction') {
        const [txDate, txTime] = form.dateTime.split('T');
        const fields = {
          type: form.type,
          amountCents: parseMoneyToCents(form.amount),
          date: txDate,
          time: txTime,
          walletId: form.type === 'transfer' ? null : form.walletId,
          fromWalletId: form.type === 'transfer' ? form.fromWalletId : null,
          toWalletId: form.type === 'transfer' ? form.toWalletId : null,
          counterparty: form.counterparty.trim(),
          note: form.note.trim(),
        };
        if (!record && form.type === 'in' && form.clientMode === CLIENT_KIND.receive) {
          fields.clientKind = CLIENT_KIND.receive;
          fields.receiptStatus = RECEIPT_STATUS.pending;
          fields.profitCents = 0;
          fields.handedOverCents = 0;
          fields.deliveredDate = null;
          fields.deliveredTime = null;
        }
        if (!record && form.type === 'out' && form.clientMode === CLIENT_KIND.send) {
          const profitCents = form.clientProfit ? parseMoneyToCents(form.clientProfit) : 0;
          fields.clientKind = CLIENT_KIND.send;
          fields.profitCents = profitCents;
        }
        validateTransaction(fields, activeWallets);
        const withoutPrevious = data.transactions.filter((item) => item.id !== record?.id);
        const candidateTransactions = [...withoutPrevious, fields];
        const affectedWalletIds = fields.type === 'transfer'
          ? [fields.fromWalletId, fields.toWalletId]
          : [fields.walletId];
        const willBeNegative = affectedWalletIds.some((walletId) => {
          const wallet = activeWallets.find((item) => item.id === walletId);
          if (!wallet) return false;
          const openingBalanceCents = getWalletBalanceBeforeDate({
            wallet, date: txDate, transactions: withoutPrevious,
            openings: data.walletOpenings, closings: data.dailyClosings,
          });
          return calculateWalletDay({ walletId, date: txDate, openingBalanceCents, transactions: candidateTransactions }).expectedBalanceCents < 0;
        });
        if (willBeNegative && !window.confirm('الرصيد المتوقع سيصبح بالسالب. هل تريد تسجيل العملية على أي حال؟')) return;
        const exceedsLimit = affectedWalletIds.some((walletId) => {
          const wallet = activeWallets.find((item) => item.id === walletId);
          if (!wallet) return false;
          const dailyIn = candidateTransactions.filter((tx) => tx.date === txDate)
            .reduce((sum, tx) => sum + Math.max(0, signedWalletDelta(tx, walletId)), 0);
          const monthlyOut = candidateTransactions.filter((tx) => tx.date.startsWith(txDate.slice(0, 7)))
            .reduce((sum, tx) => sum + Math.max(0, -signedWalletDelta(tx, walletId)), 0);
          return (wallet.dailyLimitCents != null && dailyIn > wallet.dailyLimitCents)
            || (wallet.monthlyLimitCents != null && monthlyOut > wallet.monthlyLimitCents);
        });
        if (exceedsLimit && !window.confirm('تنبيه: الحركة ستتجاوز حدًا يوميًا أو شهريًا لهذه المحفظة. هل تريد تسجيلها؟')) return;
        if (record) await save('transactions', record.id, fields, record);
        else await save('transactions', null, { ...fields, deletedAt: null }, null);
        const isOld = txDate < today();
        setNotice(isOld ? 'تم الحفظ. العملية بتاريخ قديم؛ أُعيد احتساب الأرصدة المتأثرة.' : 'تم حفظ العملية.');
      } else if (type === 'cardWithdrawal') {
        const [txDate, txTime] = form.dateTime.split('T');
        const amountCents = parseMoneyToCents(form.amount);
        if (amountCents <= 0) throw new Error('مبلغ السحب يجب أن يكون أكبر من صفر.');
        const fields = {
          cardId: form.cardId,
          amountCents,
          date: txDate,
          time: txTime,
          note: form.note.trim(),
        };
        if (!fields.note) throw new Error('أضف ملاحظة توضح سبب السحب.');
        if (!cards.some((item) => item.id === fields.cardId && !item.archivedAt)) throw new Error('اختر كارتًا نشطًا.');
        const card = cards.find((item) => item.id === fields.cardId);
        if (card.startDate && txDate < card.startDate) throw new Error('تاريخ السحب يسبق تاريخ بداية رصيد الكارت.');
        const candidate = [...data.cardTransactions.filter((item) => item.id !== record?.id), fields];
        const openingBalanceCents = getCardBalanceBeforeDate({
          card, date: txDate, transactions: candidate.filter((item) => item !== fields),
          openings: data.cardOpenings, closings: data.cardClosings,
        });
        if (calculateCardDay({ cardId: card.id, date: txDate, openingBalanceCents, transactions: candidate }).expectedBalanceCents < 0
          && !window.confirm('السحب سيجعل رصيد الكارت بالسالب. هل تريد المتابعة؟')) return;
        if (record) await save('cardTransactions', record.id, fields, record);
        else await save('cardTransactions', null, {
          ...fields, deletedAt: null, kind: MACHINE_KIND.charge, profitCents: 0,
        }, null);
      } else if (type === 'machineFeed') {
        const [txDate, txTime] = form.dateTime.split('T');
        const amountCents = parseMoneyToCents(form.amount);
        if (amountCents <= 0) throw new Error('مبلغ التغذية يجب أن يكون أكبر من صفر.');
        const card = cards.find((item) => item.id === record?.id);
        if (!card) throw new Error('المكنة غير موجودة.');
        const source = [FEED_SOURCE.drawer, FEED_SOURCE.wallet, FEED_SOURCE.outside].includes(form.source)
          ? form.source : FEED_SOURCE.drawer;
        let linkedTransactionId = null;
        if (source === FEED_SOURCE.wallet) {
          const wallet = activeWallets.find((item) => item.id === form.walletId);
          if (!wallet) throw new Error('اختر محفظة نشطة للتغذية منها.');
          const walletFields = {
            type: 'out',
            amountCents,
            date: txDate,
            time: txTime,
            walletId: wallet.id,
            fromWalletId: null,
            toWalletId: null,
            counterparty: 'مكنة فوري',
            note: 'تغذية مكنة فوري',
          };
          validateTransaction(walletFields, activeWallets);
          const openingBalanceCents = getWalletBalanceBeforeDate({
            wallet, date: txDate, transactions: data.transactions,
            openings: data.walletOpenings, closings: data.dailyClosings,
          });
          const candidate = [...data.transactions, { ...walletFields, id: 'feed-candidate' }];
          const willBeNegative = calculateWalletDay({
            walletId: wallet.id, date: txDate, openingBalanceCents, transactions: candidate,
          }).expectedBalanceCents < 0;
          if (willBeNegative && !window.confirm('رصيد المحفظة سيصبح بالسالب بعد التغذية. هل تريد المتابعة؟')) return;
          linkedTransactionId = `feed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
          await save('transactions', linkedTransactionId, { ...walletFields, deletedAt: null }, null);
        }
        await save('cardTransactions', null, {
          cardId: card.id,
          amountCents,
          date: txDate,
          time: txTime,
          note: form.note.trim() || 'تغذية مكنة فوري',
          deletedAt: null,
          kind: MACHINE_KIND.feed,
          source,
          walletId: source === FEED_SOURCE.wallet ? form.walletId : null,
          linkedTransactionId,
        }, null);
        setNotice(`تمت تغذية المكنة بـ ${formatMoney(amountCents)} ${FEED_SOURCE_LABELS[source]}.`);
      } else if (type === 'machineCharge') {
        const [txDate, txTime] = form.dateTime.split('T');
        const amountCents = parseMoneyToCents(form.amount);
        if (amountCents <= 0) throw new Error('مبلغ الشحن يجب أن يكون أكبر من صفر.');
        const profitCents = form.profit ? parseSignedMoney(form.profit) : 0;
        const card = cards.find((item) => item.id === record?.id);
        if (!card) throw new Error('المكنة غير موجودة.');
        if (card.startDate && txDate < card.startDate) throw new Error('تاريخ الشحن يسبق تاريخ بداية رصيد المكنة.');
        const openingBalanceCents = getCardBalanceBeforeDate({
          card, date: txDate, transactions: data.cardTransactions,
          openings: data.cardOpenings, closings: data.cardClosings,
        });
        const candidate = [...data.cardTransactions, {
          cardId: card.id, amountCents, date: txDate, time: txTime, kind: MACHINE_KIND.charge, profitCents, id: 'charge-candidate',
        }];
        const willBeNegative = calculateCardDay({
          cardId: card.id, date: txDate, openingBalanceCents, transactions: candidate,
        }).expectedBalanceCents < 0;
        if (willBeNegative && !window.confirm('رصيد المكنة سيصبح بالسالب. هل تريد المتابعة؟')) return;
        await save('cardTransactions', null, {
          cardId: card.id,
          amountCents,
          date: txDate,
          time: txTime,
          note: form.note.trim() || 'شحن مكنة فوري',
          deletedAt: null,
          kind: MACHINE_KIND.charge,
          profitCents,
        }, null);
        setNotice(profitCents !== 0
          ? `كسبت ${formatMoney(profitCents)} — شحنت ${formatMoney(amountCents)} من فوري.`
          : `تم الشحن: خرج ${formatMoney(amountCents)} من المكنة، والدرج زاد ${formatMoney(amountCents + profitCents)}.`);
      } else if (type === 'delivery' || type === 'deliverClient') {
        const isQuickDelivery = type === 'deliverClient';
        const target = isQuickDelivery
          ? data.transactions.find((item) => item.id === form.transactionId && !item.deletedAt)
          : record;
        if (!target) throw new Error('اختر عميلًا من قائمة المستنيين.');
        if (!isClientReceive(target) || target.receiptStatus === RECEIPT_STATUS.received) throw new Error('التحويل ده اتسلّم بالفعل.');
        if (form.profit && inputToCents(form.profit) == null) throw new Error('اكتب ربحًا صحيحًا أو اتركه فاضي.');
        const profitCents = form.profit ? (inputToCents(form.profit) ?? 0) : 0;
        if (profitCents > target.amountCents) throw new Error('الربح أكبر من مبلغ التحويل.');
        const [txDate, txTime] = form.dateTime.split('T');
        const fromWalletId = isQuickDelivery ? (form.walletId || target.walletId) : null;
        const { split } = await applyDelivery(target, { profitCents, date: txDate, time: txTime, fromWalletId });
        const sourceName = fromWalletId ? activeWallets.find((wallet) => wallet.id === fromWalletId)?.name : '';
        setNotice(`تم تسليم ${formatMoney(split.handedOverCents)} لـ${target.counterparty || 'العميل'} وربحك ${formatMoney(split.profitCents)}${sourceName ? ` — الكاش من ${sourceName}` : ''}.`);
      } else if (type === 'sale') {
        await saveSale(form, record);
      } else if (type === 'debt') {
        await saveDebt(form);
      } else if (type === 'debtPayment') {
        await saveDebtPayment(form);
      } else if (type === 'resetTest') {
        await runTestReset(form);
      } else if (type === 'opening') {
        const isCard = modal.recordType === 'card';
        if (record.startDate && date < record.startDate) throw new Error('تاريخ الرصيد يسبق تاريخ بداية الحساب.');
        const collectionName = isCard ? 'cardOpenings' : 'walletOpenings';
        const key = isCard ? 'cardId' : 'walletId';
        await save(collectionName, null, {
          [key]: record.id,
          date,
          balanceCents: parseMoneyToCents(form.balance),
          createdAtMillis: Date.now(),
          deletedAt: null,
        }, null);
      } else if (type === 'closing') {
        const isCard = modal.recordType === 'card';
        if (record.startDate && date < record.startDate) throw new Error('لا يمكن تقفيل يوم يسبق تاريخ بداية الحساب.');
        const collectionName = isCard ? 'cardClosings' : 'dailyClosings';
        const key = isCard ? 'cardId' : 'walletId';
        const previous = (isCard ? data.cardClosings : data.dailyClosings)
          .find((item) => item[key] === record.id && item.date === date);
        const actualBalanceCents = parseMoneyToCents(form.actualBalance);
        const fields = { [key]: record.id, date, actualBalanceCents, deletedAt: null };
        if (previous) await save(collectionName, previous.id, fields, previous);
        else await save(collectionName, `${record.id}_${date}`, fields, null);
      }
      setModal(null);
    });
  };

  // المبيعات: بيع كاش أو على الحساب. البيع على الحساب بيعمل دين مربوط بيه.
  const saveSale = async (form, record) => {
    const [saleDate, saleTime] = (form.dateTime || `${selectedDate}T${localDateTime().slice(11)}`).split('T');
    const amountCents = parseMoneyToCents(form.amount);
    if (amountCents <= 0) throw new Error('اكتب سعر بيع أكبر من صفر.');
    const profitCents = form.profit ? parseSignedMoney(form.profit) : 0;
    const paymentKind = form.paymentKind === SALE_PAYMENT.credit ? SALE_PAYMENT.credit : SALE_PAYMENT.cash;
    const customer = String(form.customer || '').trim();
    if (paymentKind === SALE_PAYMENT.credit && !customer) throw new Error('اكتب اسم العميل عشان البيع على الحساب يتسجل في الشكك.');
    const base = {
      walletId: SALE_ACCOUNT_ID,
      date: saleDate,
      time: saleTime || '00:00',
      actualBalanceCents: 0,
      deletedAt: null,
      item: String(form.item || '').trim(),
      amountCents,
      profitCents,
      paymentKind,
      customer: paymentKind === SALE_PAYMENT.credit ? customer : '',
      note: String(form.note || '').trim(),
    };
    if (!record) {
      const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const saleId = `sale-${stamp}`;
      let debtId = null;
      if (paymentKind === SALE_PAYMENT.credit) {
        debtId = `debt-${stamp}`;
        await save('dailyClosings', debtId, {
          walletId: DEBT_ACCOUNT_ID, date: saleDate, time: base.time, actualBalanceCents: 0, deletedAt: null,
          customer, amountCents, source: DEBT_SOURCE.sale, saleId, note: base.item,
        }, null);
      }
      await save('dailyClosings', saleId, { ...base, debtId }, null);
      setNotice(paymentKind === SALE_PAYMENT.credit
        ? `تم تسجيل بيع ${formatMoney(amountCents)} على حساب ${customer}.`
        : `تم تسجيل بيع ${formatMoney(amountCents)} كاش.`);
      return;
    }
    const linkedDebt = record.debtId ? debts.find((debt) => debt.id === record.debtId) : null;
    let debtId = record.debtId || null;
    if (paymentKind === SALE_PAYMENT.credit) {
      if (linkedDebt) {
        await save('dailyClosings', linkedDebt.id, {
          customer, amountCents, date: saleDate, time: base.time, note: base.item,
        }, linkedDebt);
      } else {
        debtId = `debt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        await save('dailyClosings', debtId, {
          walletId: DEBT_ACCOUNT_ID, date: saleDate, time: base.time, actualBalanceCents: 0, deletedAt: null,
          customer, amountCents, source: DEBT_SOURCE.sale, saleId: record.id, note: base.item,
        }, null);
      }
    } else if (linkedDebt) {
      if (debtState(linkedDebt, debtPayments).paidCents > 0) {
        throw new Error('العميل دفع جزء من الدين؛ مش ممكن تحوّل البيع لكاش. الغِ البيع وسجّل واحد جديد.');
      }
      await save('dailyClosings', linkedDebt.id, { deletedAt: new Date().toISOString() }, linkedDebt);
      debtId = null;
    }
    await save('dailyClosings', record.id, { ...base, debtId }, record);
    setNotice('تم تعديل البيع.');
  };

  const saveDebt = async (form) => {
    const [debtDate, debtTime] = (form.dateTime || `${selectedDate}T${localDateTime().slice(11)}`).split('T');
    const amountCents = parseMoneyToCents(form.amount);
    if (amountCents <= 0) throw new Error('اكتب مبلغ الدين.');
    const customer = String(form.customer || '').trim();
    if (!customer) throw new Error('اكتب اسم العميل.');
    const source = Object.values(DEBT_SOURCE).includes(form.source) ? form.source : DEBT_SOURCE.other;
    await save('dailyClosings', `debt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, {
      walletId: DEBT_ACCOUNT_ID, date: debtDate, time: debtTime || '00:00', actualBalanceCents: 0, deletedAt: null,
      customer, amountCents, source, note: String(form.note || '').trim(),
    }, null);
    setNotice(`تم تسجيل ${formatMoney(amountCents)} على ${customer}.`);
  };

  // السداد: بيقلل الباقي، والكاش بيزيد الدرج في يوم السداد، واللي من محفظة بيتسجل حركة دخل عليها.
  const saveDebtPayment = async (form) => {
    const target = debts.find((debt) => debt.id === form.debtId);
    if (!target) throw new Error('اختار الدين اللي بيتسدد.');
    const state = debtState(target, debtPayments);
    if (state.closed) throw new Error('الدين ده اتقفل خلاص.');
    const amountCents = parseMoneyToCents(form.amount);
    if (amountCents <= 0) throw new Error('اكتب مبلغ السداد.');
    if (amountCents > state.openCents) throw new Error(`الباقي على العميل ${formatMoney(state.openCents)} بس.`);
    const [payDate, payTime] = (form.dateTime || `${selectedDate}T${localDateTime().slice(11)}`).split('T');
    const method = form.method === DEBT_METHOD.wallet ? DEBT_METHOD.wallet : DEBT_METHOD.cash;
    let transactionId = null;
    if (method === DEBT_METHOD.wallet) {
      const wallet = activeWallets.find((item) => item.id === form.walletId);
      if (!wallet) throw new Error('اختار محفظة للسداد.');
      transactionId = `debtpay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await save('transactions', transactionId, {
        type: 'in', amountCents, date: payDate, time: payTime || '00:00', walletId: wallet.id,
        fromWalletId: null, toWalletId: null, counterparty: customerNameOf(target),
        note: 'سداد شكك', deletedAt: null,
      }, null);
    }
    await save('dailyClosings', `pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, {
      walletId: DEBT_PAYMENT_ACCOUNT_ID, date: payDate, time: payTime || '00:00', actualBalanceCents: 0, deletedAt: null,
      debtId: target.id, customer: customerNameOf(target), amountCents, method,
      paidFromWalletId: method === DEBT_METHOD.wallet ? form.walletId : null,
      transactionId, note: String(form.note || '').trim(),
    }, null);
    const left = state.openCents - amountCents;
    setNotice(left === 0
      ? `تم سداد ${formatMoney(amountCents)} — حساب ${customerNameOf(target)} اتقفل.`
      : `تم سداد ${formatMoney(amountCents)} — باقي ${formatMoney(left)} على ${customerNameOf(target)}.`);
  };

  const cancelSale = (sale) => {
    if (!window.confirm('هيتلغى البيع ويختفي من الأرقام، ويفضل في السلة لو حبيت ترجعه. متابعة؟')) return undefined;
    return withBusy(async () => {
      await save('dailyClosings', sale.id, { deletedAt: new Date().toISOString() }, sale);
      const linked = sale.debtId ? debts.find((debt) => debt.id === sale.debtId) : null;
      if (linked && debtState(linked, debtPayments).paidCents === 0) {
        await save('dailyClosings', linked.id, { deletedAt: new Date().toISOString() }, linked);
      }
      setNotice(linked && debtState(linked, debtPayments).paidCents > 0
        ? 'اتلغى البيع. فيه سداد مسجل على الدين، راجع صفحة الشكك.'
        : 'اتلغى البيع. تقدر ترجعه من السلة.');
    });
  };

  const cancelDebt = (debt) => {
    if (!window.confirm('هيتلغى الدين ويختفي من الشكك، ويفضل في السلة لو حبيت ترجعه. متابعة؟')) return undefined;
    return withBusy(async () => {
      await save('dailyClosings', debt.id, { deletedAt: new Date().toISOString() }, debt);
      setNotice('اتلغى الدين. تقدر ترجعه من السلة.');
    });
  };

  const cancelDebtPayment = (payment) => {
    if (!window.confirm('هيتلغى السداد ويرجع الباقي على العميل زي ما كان. متابعة؟')) return undefined;
    return withBusy(async () => {
      await save('dailyClosings', payment.id, { deletedAt: new Date().toISOString() }, payment);
      if (payment.transactionId) {
        const linked = data.transactions.find((item) => item.id === payment.transactionId);
        if (linked) await save('transactions', linked.id, { deletedAt: new Date().toISOString() }, linked);
      }
      setNotice('اتلغى السداد ورجع الباقي على العميل.');
    });
  };

  // تصفير بيانات التجربة: نسخة احتياطية، أرشفة كل الحركات، ورصيد بداية جديد لكل محفظة.
  const runTestReset = async (form) => {
    if (String(form.confirm || '').trim() !== 'تصفير') throw new Error('اكتب كلمة «تصفير» بالظبط للتأكيد.');
    downloadBackup({ silent: true });
    const openings = { wallets: {}, cards: {}, drawer: inputToCents(form.drawer) ?? 0 };
    data.wallets.forEach((wallet) => { openings.wallets[wallet.id] = inputToCents(form.wallets?.[wallet.id]) ?? 0; });
    data.cards.forEach((card) => { openings.cards[card.id] = inputToCents(form.cards?.[card.id]) ?? 0; });
    const targets = archiveTargets(rawData);
    const snapshot = snapshotBalances({
      wallets: rawData.wallets,
      cards: rawData.cards,
      drawerOpeningCents: inventory.openingCents,
    });
    const plan = resetPlan({
      wallets: rawData.wallets.filter((wallet) => !wallet.archivedAt),
      cards: rawData.cards.filter((card) => !card.archivedAt),
      date: today(),
      openings,
    });
    const existingDrawer = rawData.dailyClosings.find(
      (item) => item.walletId === DRAWER_ACCOUNT_ID && item.date === today() && !item.deletedAt,
    );
    const drawerId = existingDrawer?.id || `${DRAWER_ACCOUNT_ID}_${today()}`;
    await save('dailyClosings', ARCHIVE_ACCOUNT_ID, archiveRecordFields({
      date: today(), snapshot, recordCount: targets.length, resetDrawerRecordId: drawerId,
    }), archiveRecord(rawData.dailyClosings));
    const archivedCount = await markRecords(
      targets, { archivedAt: new Date().toISOString() }, 'archive',
    );
    for (const row of plan.wallets) {
      const wallet = rawData.wallets.find((item) => item.id === row.id);
      if (wallet) await save('wallets', row.id, row.fields, wallet);
    }
    for (const row of plan.cards) {
      const card = rawData.cards.find((item) => item.id === row.id);
      if (card) await save('cards', row.id, row.fields, card);
    }
    await save('dailyClosings', drawerId, { ...plan.drawer, archivedAt: null }, existingDrawer || null);
    setNotice(`تم تصفير بيانات التجربة: نزلت نسخة احتياطية، واتأرشف ${arabicDigits(archivedCount)} سجل. تقدر ترجعهم من السلة.`);
  };

  const restoreAllArchived = () => {
    if (!window.confirm('هيرجع كل اللي اتأرشف في التصفير الأخير، مع أرصدة البداية القديمة. متابعة؟')) return undefined;
    return withBusy(async () => {
      const marker = archiveRecord(rawData.dailyClosings);
      const targets = [];
      ['transactions', 'cardTransactions', 'walletOpenings', 'cardOpenings', 'cardClosings', 'dailyClosings']
        .forEach((collectionName) => {
          rawData[collectionName].filter((record) => record.archivedAt).forEach((record) => {
            targets.push({ collectionName, id: record.id });
          });
        });
      if (!targets.length) throw new Error('مفيش سجلات مؤرشفة ترجع.');
      await markRecords(targets, { archivedAt: null }, 'restore');
      if (marker) {
        for (const saved of marker.wallets || []) {
          const wallet = rawData.wallets.find((item) => item.id === saved.id);
          if (wallet) await save('wallets', saved.id, {
            initialBalanceCents: saved.initialBalanceCents, startDate: saved.startDate,
          }, wallet);
        }
        for (const saved of marker.cards || []) {
          const card = rawData.cards.find((item) => item.id === saved.id);
          if (card) await save('cards', saved.id, {
            initialBalanceCents: saved.initialBalanceCents, startDate: saved.startDate,
          }, card);
        }
        if (marker.resetDrawerRecordId) {
          const drawerRecord = rawData.dailyClosings.find((item) => item.id === marker.resetDrawerRecordId);
          if (drawerRecord && !drawerRecord.archivedAt) {
            await save('dailyClosings', drawerRecord.id, { deletedAt: new Date().toISOString() }, drawerRecord);
          }
        }
      }
      setNotice(`رجعت ${arabicDigits(targets.length)} سجل من الأرشيف.`);
    });
  };

  const archiveOrRestore = (collectionName, record, archived) => withBusy(() => save(
    collectionName,
    record.id,
    { archivedAt: archived ? null : new Date().toISOString() },
    record,
  ));
  const softDelete = (collectionName, record) => withBusy(() => save(
    collectionName, record.id, { deletedAt: new Date().toISOString() }, record,
  ));
  const restore = (collectionName, record) => withBusy(() => save(
    collectionName, record.id, { deletedAt: null }, record,
  ));
  // استرجاع سجل واحد من الأرشيف (تصفير بيانات التجربة) — بيمسح archivedAt بس.
  const restoreArchived = (collectionName, record) => withBusy(() => save(
    collectionName, record.id, { archivedAt: null }, record,
  ));
  const deleteMachineEntry = (transaction) => {
    if (!window.confirm('سيتم إخفاء الحركة وإعادة احتساب الأرصدة. متابعة؟')) return undefined;
    return withBusy(async () => {
      await save('cardTransactions', transaction.id, { deletedAt: new Date().toISOString() }, transaction);
      if (transaction.linkedTransactionId) {
        const linked = data.transactions.find((item) => item.id === transaction.linkedTransactionId && !item.deletedAt);
        if (linked) await save('transactions', linked.id, { deletedAt: new Date().toISOString() }, linked);
      }
      setNotice('تم إخفاء الحركة وإعادة احتساب الأرصدة.');
    });
  };

  const signIn = async () => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    setSigningIn(true);
    setNotice('');
    try {
      await persistenceReady;
      if (preferRedirectSignIn() || signInFailureCount() >= 2) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (error) {
        if (!shouldFallbackToRedirect(error)) throw error;
        setNotice('المتصفح مش قادر يفتح نافذة تسجيل الدخول؛ جارٍ تحويلك لتسجيل الدخول في نفس الصفحة…');
        await signInWithRedirect(auth, googleProvider);
      }
    } catch (error) {
      noteSignInFailure();
      setNotice(signInErrorMessage(error));
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  };
  const unlock = async (event) => {
    event.preventDefault();
    try {
      const saved = JSON.parse(localStorage.getItem('masareef-pin-hash'));
      const salt = Uint8Array.from(saved.salt.match(/.{2}/g), (byte) => parseInt(byte, 16));
      const value = await derivePinHash(pinInput, salt);
      if (value === saved.hash) {
        setPinLocked(false);
        setPinInput('');
        setNotice('');
      } else {
        setNotice('الرقم السري غير صحيح.');
      }
    } catch (error) {
      setNotice(`تعذر التحقق من الرقم السري المحفوظ: ${error.message}`);
    }
  };
  const setPin = async (pin) => {
    if (!/^\d{4,6}$/.test(pin)) throw new Error('اختر رقمًا سريًا من 4 إلى 6 أرقام.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const saltHex = Array.from(salt, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const value = await derivePinHash(pin, salt);
    localStorage.setItem('masareef-pin-hash', JSON.stringify({ salt: saltHex, hash: value }));
    setPinLocked(false);
  };

  const downloadBackup = ({ silent = false } = {}) => {
    if (!silent && syncState !== 'synced' && !window.confirm('البيانات لم تتأكد مزامنتها بالكامل؛ قد تكون النسخة غير مكتملة. هل تريد تصدير البيانات المتاحة على هذا الجهاز؟')) return '';
    const fileName = `masareef-backup-${today()}.json`;
    const blob = new Blob([JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), syncStateAtExport: syncState, data: rawData }, null, 2)], { type: 'application/json' });
    downloadBlob(blob, fileName);
    setLastBackupFile(fileName);
    if (!silent) setNotice(`نزلت النسخة الاحتياطية: ${fileName} في مجلد التنزيلات على الجهاز.`);
    saveBackupState({ lastBackupAtMillis: Date.now() });
    return fileName;
  };
  const exportBackup = () => downloadBackup();
  const restoreBackup = async (file) => {
    if (!file) return;
    await withBusy(async () => {
      if (!demoMode && syncState !== 'synced') throw new Error('انتظر اكتمال المزامنة قبل الاسترجاع.');
      const hasData = Object.values(rawData).some((list) => Array.isArray(list) && list.length > 0);
      if (!demoMode && hasData) throw new Error('الاسترجاع متاح لحساب فارغ فقط؛ صدّر بيانات الحساب أولًا لتفادي استبدال أو تكرار السجلات.');
      const backup = JSON.parse(await file.text());
      if (backup.version !== 1 || !backup.data || typeof backup.data !== 'object') throw new Error('ملف النسخة الاحتياطية غير صالح.');
      const allowed = ['wallets', 'transactions', 'cards', 'cardTransactions', 'walletOpenings', 'cardOpenings', 'dailyClosings', 'cardClosings', 'auditLogs'];
      const items = [];
      for (const collectionName of allowed) {
        const list = backup.data[collectionName] || [];
        if (!Array.isArray(list)) throw new Error(`بيانات ${collectionName} غير صالحة.`);
        for (const record of list) {
          if (!record.id || typeof record.id !== 'string') throw new Error('أحد السجلات لا يحتوي على معرّف.');
          const { id, createdAt, updatedAt, ...fields } = record;
          items.push({ collectionName, id, fields });
        }
      }
      const { saveBatch } = await import('./lib/firestoreData');
      if (demoMode) {
        setRawData((current) => {
          const next = { ...current };
          items.forEach(({ collectionName, id, fields }) => {
            const list = next[collectionName] || [];
            next[collectionName] = list.some((record) => record.id === id)
              ? list.map((record) => (record.id === id ? { ...record, ...fields } : record))
              : [...list, { ...fields, id }];
          });
          return next;
        });
        setNotice(`تم استرجاع ${items.length} سجلًا في العرض التجريبي.`);
        return;
      }
      await saveBatch(user.uid, items, deviceId());
      setNotice(`تم استرجاع ${items.length} سجلًا إلى الحساب.`);
    });
  };
  const exportExcel = async (transactionsToExport = activeTransactions, cardTransactionsToExport = []) => {
    const rows = [
      ...transactionsToExport.map((tx) => ({
        date: tx.date,
        time: tx.time,
        type: tx.type === 'in' ? 'داخل' : tx.type === 'out' ? 'خارج' : 'تحويل داخلي',
        wallet: tx.type === 'transfer'
          ? `${wallets.find((wallet) => wallet.id === tx.fromWalletId)?.name || '؟'} ← ${wallets.find((wallet) => wallet.id === tx.toWalletId)?.name || '؟'}`
          : wallets.find((wallet) => wallet.id === tx.walletId)?.name || 'محفظة مؤرشفة',
        amountCents: tx.amountCents,
        amount: tx.amountCents / 100,
        counterparty: tx.counterparty || '',
        note: tx.note || '',
      })),
      ...cardTransactionsToExport.map((tx) => ({
        date: tx.date,
        time: tx.time,
        type: isMachineFeed(tx) ? 'تغذية مكنة' : 'شحن مكنة',
        wallet: cards.find((card) => card.id === tx.cardId)?.name || 'كارت مؤرشف',
        amountCents: tx.amountCents,
        amount: tx.amountCents / 100,
        counterparty: '',
        note: tx.note || '',
      })),
    ];
    try {
      const buffer = buildTransactionsXlsx(rows);
      downloadBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `masareef-${today()}.xlsx`);
    } catch (error) {
      setNotice(`تعذر تصدير Excel: ${error.message}`);
    }
  };

  const exportYearlyExcel = (report) => {
    try {
      const buffer = buildYearlyReportXlsx(report);
      downloadBlob(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `masareef-year-${report.year}.xlsx`);
    } catch (error) {
      setNotice(`تعذر تصدير Excel: ${error.message}`);
    }
  };

  if (!firebaseConfigured && !demoMode) {
    return <SetupRequired installAction={<PwaAction isIos={isIos} installed={installed} onInstall={promptInstall} />} />;
  }
  if (!authReady && !demoMode) return <div className="loading-screen">جارٍ تحميل الحساب…</div>;
  if (!user && !demoMode) return <>
    <SignIn onSignIn={signIn} onDemo={startDemo} notice={notice} signingIn={signingIn} inAppBrowser={isInAppBrowser()} installAction={<PwaAction isIos={isIos} installed={installed} onInstall={promptInstall} />} />
    {updateAvailable && <UpdatePrompt onApply={applyUpdate} />}
    {showInstallHelp && <InstallHelpModal onClose={() => setShowInstallHelp(false)} />}
  </>;
  if (pinLocked && !demoMode) return (
    <div className="lock-screen">
      <form className="lock-card" onSubmit={unlock}>
        <div className="brand-mark"><LockKeyhole size={27} /></div>
        <h1>التطبيق مقفول</h1>
        <p>أدخل الرقم السري المحفوظ على هذا الجهاز.</p>
        <input autoFocus type="password" inputMode="numeric" maxLength="6" value={pinInput} onChange={(event) => setPinInput(event.target.value)} />
        {notice && <p className="error-text">{notice}</p>}
        <button className="button button-primary full-width">فتح التطبيق</button>
        <button type="button" className="text-button" onClick={() => signOut(auth)}>تسجيل الخروج</button>
      </form>
    </div>
  );

  // الحساب المعروض: بيانات وهمية في العرض التجريبي، وحساب Google الحقيقي بره.
  const activeUser = demoMode ? DEMO_USER : user;
  // رسالة النجاح تبدأ بـ«تم/كسبت/رجعت»… والخطأ بـ«تعذر/اكتب/أدخل». اللون بيتبع المعنى مش الشكل.
  const noticeIsSuccess = /^(تم|كسبت|رجعت|نزلت|اتلغى|اتشال|رجّعت|حفظت)/.test(notice.trim());

  const renderContent = () => {
    switch (page) {
      case 'deliver': return <DeliverPage
        wallets={activeWallets} transactions={activeTransactions} selectedDate={selectedDate} busy={busy}
        onBack={goBack}
        onDeliver={deliverNow}
        onUndoDelivery={undoDelivery}
        onSkipDelivery={skipDelivery}
        onRestoreDelivery={restoreDelivery}
        onOpenWallet={openWallet}
        initialTransactionId={deliverTargetId}
        onAfterDeliver={() => { if (deliverTargetId) { setDeliverTargetId(''); setPage('wallet'); } }}
      />;
      case 'wallets':
      case 'wallet': {
        const wallet = page === 'wallet' ? wallets.find((item) => item.id === walletDetailId) : null;
        if (wallet) {
          return <WalletDetailPage
            wallet={wallet} transactions={activeTransactions} selectedDate={selectedDate}
            balance={balanceForWallet(wallet)} day={walletDay(wallet)}
            onBack={goBack}
            onDeliver={(transaction) => { setDeliverTargetId(transaction.id); setPage('deliver'); }}
            onUndoDelivery={undoDelivery}
          />;
        }
        return <WalletsSection
          tab={walletTab} setTab={setWalletTab}
          wallets={wallets} activeWallets={activeWallets} data={data} selectedDate={selectedDate} setSelectedDate={setSelectedDate}
          transactions={activeTransactions} busy={busy} drawerBusy={busy} inventory={inventory}
          cards={cards.filter((item) => !item.archivedAt)} cardTransactions={activeCardTransactions}
          search={search} setSearch={setSearch} walletFilter={walletFilter} setWalletFilter={setWalletFilter}
          dateFilter={dateFilter} setDateFilter={setDateFilter}
          balanceForWallet={balanceForWallet} walletDay={walletDay} cardDay={cardDay}
          onAddWallet={() => showModal('wallet')} onOpenWallet={openWallet}
          onEditWallet={(item) => showModal('wallet', item)}
          onTogglePinWallet={(item) => withBusy(() => save('wallets', item.id, { pinned: item.pinned !== true }, item))}
          onArchiveWallet={(item) => archiveOrRestore('wallets', item, Boolean(item.archivedAt))}
          onDeleteWallet={(item) => softDelete('wallets', item)}
          onAddTransaction={(type) => showModal('transaction', null, { initialType: type })}
          onOpenWalletWallet={openWallet}
          onEditTransaction={(tx) => showModal('transaction', tx)}
          onDeleteTransaction={(tx) => softDelete('transactions', tx)}
          onSaveDrawer={saveDrawerDay} onRestore={restore} rawData={rawData}
          onRestoreArchived={restoreArchived} onRestoreAllArchived={restoreAllArchived}
          onOpening={(record, recordType) => showModal('opening', record, {
            recordType, date: selectedDate,
            initialBalanceCents: recordType === 'card' ? balanceForCard(record) : balanceForWallet(record),
          })}
          onClose={(record, recordType) => {
            const isCard = recordType === 'card';
            const closing = (isCard ? data.cardClosings : data.dailyClosings)
              .find((item) => item[isCard ? 'cardId' : 'walletId'] === record.id && item.date === selectedDate);
            const expected = isCard ? cardDay(record).expectedBalanceCents : walletDay(record).expectedBalanceCents;
            showModal('closing', record, { recordType, date: selectedDate, actualBalanceCents: closing?.actualBalanceCents ?? expected });
          }}
        />;
      }
      case 'machine': return <CardsPage
        cards={cards} cardTransactions={activeCardTransactions} balanceForCard={balanceForCard} cardDay={cardDay}
        selectedDate={selectedDate}
        onAdd={() => showModal('card')} onEdit={(card) => showModal('card', card)}
        onFeed={(card) => showModal('machineFeed', card, { date: selectedDate })}
        onCharge={(card) => showModal('machineCharge', card, { date: selectedDate })}
        onWithdraw={(card) => showModal('cardWithdrawal', null, { cardId: card.id })}
        onEditWithdrawal={(tx) => showModal('cardWithdrawal', tx)}
        onDeleteWithdrawal={(tx) => deleteMachineEntry(tx)}
        onOpening={(card) => showModal('opening', card, { recordType: 'card', date: selectedDate, initialBalanceCents: balanceForCard(card) })}
        onArchive={(card) => archiveOrRestore('cards', card, Boolean(card.archivedAt))}
        onDelete={(card) => softDelete('cards', card)}
      />;
      case 'reports': return <ReportsPage
        transactions={activeTransactions} wallets={wallets} cards={cards} cardTransactions={activeCardTransactions}
        search={search} setSearch={setSearch} walletFilter={walletFilter} setWalletFilter={setWalletFilter}
        dateFilter={dateFilter} setDateFilter={setDateFilter} onExcel={exportExcel}
        onYearlyExcel={exportYearlyExcel} onOpenWallet={openWallet}
        debts={debts} debtPayments={debtPayments} sales={sales}
        drawerCents={inventory.expectedDrawerCents}
      />;
      case 'sales': {
        const debtsTab = salesTab === 'debts';
        return <div className="stack-lg">
          <div className="section-heading">
            <div><span className="section-kicker">المبيعات والشكك</span><h2>{debtsTab ? 'الشكك' : 'المبيعات'}</h2></div>
          </div>
          <div className="segmented period-filter period-filter-two" role="tablist" aria-label="المبيعات والشكك">
            <button type="button" role="tab" aria-selected={!debtsTab} className={!debtsTab ? 'segmented-active' : ''} onClick={() => { setSalesTab('sales'); setDebtCustomer(''); }}>المبيعات</button>
            <button type="button" role="tab" aria-selected={debtsTab} className={debtsTab ? 'segmented-active' : ''} onClick={() => setSalesTab('debts')}>الشكك</button>
          </div>
          {debtsTab ? <DebtsPage
            summary={debtSummary} owedCents={owedTotalCents} statement={debtStatement}
            customer={debtCustomer} setCustomer={setDebtCustomer}
            onNewDebt={() => showModal('debt', null, { date: selectedDate, customers: knownCustomers })}
            onPay={(nextStatement) => showModal('debtPayment', null, {
              date: selectedDate,
              customer: nextStatement.customer,
              openDebts: nextStatement.debts
                .map((debt) => ({ debt, state: debtState(debt, debtPayments) }))
                .filter((row) => !row.state.closed),
            })}
            onCancelDebt={cancelDebt}
            onCancelPayment={(row) => cancelDebtPayment(debtPayments.find((payment) => payment.id === row.id) || row)}
          /> : <SalesPage
            summary={salesStats} period={salesPeriod} setPeriod={setSalesPeriod}
            from={salesRange.from} to={salesRange.to} setFrom={setSalesFrom} setTo={setSalesTo}
            onNew={() => showModal('sale', null, { date: selectedDate })}
            onEdit={(sale) => showModal('sale', sale, { date: sale.date })}
            onCancel={cancelSale}
          />}
        </div>;
      }
      case 'suppliers': {
        // رصيد كل محفظة النهاردة، عشان «رصيد المحفظة» يبقى لحظة العرض.
        const supplierWallets = activeWallets.map((wallet) => ({
          ...wallet,
          balanceCents: balanceForWallet(wallet, today()),
          // مكسب المحفظة زي ما هو، للعرض فقط — التوريد مش بيلمسه
          profitCents: walletClientSummary({ walletId: wallet.id, transactions: activeTransactions }).profitCents,
        }));
        return <SuppliersPage
          suppliers={supplierSummary({ transactions: activeTransactions, wallets: supplierWallets })}
          operations={supplyOperations(activeTransactions)}
          wallets={supplierWallets}
          selectedDate={selectedDate}
          busy={busy}
          onSupply={addSupply}
          onReceive={receiveSupply}
          openSignal={supplyFormSignal}
        />;
      }
      case 'settings': return <SettingsPage
        backup={backup} lastBackupFile={lastBackupFile}
        darkMode={darkMode} setDarkMode={setDarkMode} onExport={exportBackup}
        onRestoreFile={restoreBackup} user={activeUser} demo={demoMode}
        onSignOut={demoMode ? exitDemo : () => signOut(auth)} onSetPin={setPin}
        hasPin={!demoMode && Boolean(localStorage.getItem('masareef-pin-hash'))} onLock={() => setPinLocked(true)}
        onOpenReset={() => showModal('resetTest', null, { date: selectedDate })}
      />;
      case 'homeDetail': return <HomeDetailPage
        kind={homeDetail} summary={homeStats} profitEvents={homeProfitEvents} cash={homeCash}
        onBack={goBack}
      />;
      default: return <HomePage
        selectedDate={selectedDate} setSelectedDate={setSelectedDate}
        period={homePeriod} setPeriod={setHomePeriod} summary={homeStats} profitEvents={homeProfitEvents}
        series={homeSeries}
        cash={homeCash} walletPositions={walletPositions}
        backup={backupDue ? backup : { ...backup, showReminder: false }}
        onOpenSettings={() => setPage('settings')}
        onDeliver={() => setPage('deliver')}
        onReceipt={() => showModal('transaction', null, { initialType: 'in', clientMode: CLIENT_KIND.receive, simpleReceipt: true })}
        onCharge={() => setPage('machine')}
        onOpenWallets={() => { setWalletTab('list'); setPage('wallets'); }}
        onOpenMachine={() => setPage('machine')}
        onOpenDrawer={() => { setWalletTab('closing'); setPage('wallets'); }}
        onOpenDetail={(kind) => { setHomeDetail(kind); setPage('homeDetail'); }}
        onOpenSales={() => { setSalesTab('sales'); setDebtCustomer(''); setPage('sales'); }}
        onOpenSupply={() => { setSupplyFormSignal((value) => value + 1); setPage('suppliers'); }}
        onOpenWalletRow={(id) => openWallet(id)}
        onOpenScreen={openScreen}
      />;
    }
  };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${menuOpen ? 'sidebar-open' : ''}`}>
        <div className="sidebar-brand">
          <div className="brand-mark"><Wallet size={23} /></div>
          <div><strong>مصروفي</strong><small>إدارة فلوسك بوضوح</small></div>
          <button className="icon-button mobile-only" aria-label="إغلاق القائمة" onClick={() => setMenuOpen(false)}><X size={20} /></button>
        </div>
        <nav className="side-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={`nav-item ${navActive(item.id) ? 'nav-active' : ''}`} onClick={() => goNav(item.id)}>
              <Icon size={19} /><span>{item.title}</span>
            </button>;
          })}
        </nav>
        <div className="sidebar-bottom">
          <button type="button" className={`profile-mini profile-button ${page === 'settings' ? 'profile-button-active' : ''}`} onClick={() => { setPage('settings'); setMenuOpen(false); }}>
            <div className="avatar">{(activeUser.displayName || 'م').slice(0, 1)}</div>
            <div className="profile-copy"><strong>{activeUser.displayName || 'حسابي'}</strong><small>{activeUser.email}</small></div>
            <Settings size={17} />{backupDue && <span className="nav-dot" aria-label="نسخة احتياطية مطلوبة" />}
          </button>
        </div>
      </aside>
      <div className="main-column">
        <header className="topbar">
          <button className="icon-button mobile-only" aria-label="فتح القائمة" onClick={() => setMenuOpen(true)}><Menu size={21} /></button>
          <div><p className="eyebrow">{new Intl.DateTimeFormat('ar-EG', { dateStyle: 'full' }).format(new Date(`${selectedDate}T12:00:00`))}</p><h1>{page === 'sales' ? (salesTab === 'debts' ? 'الشكك' : 'المبيعات') : (PAGE_TITLES[page] || NAV_ITEMS.find((item) => item.id === page)?.title || 'مصروفي')}</h1></div>
          <div className="topbar-actions">
            <SyncBadge state={demoMode ? 'demo' : syncState} />
            {!installed && <PwaAction isIos={isIos} installed={installed} onInstall={promptInstall} compact />}
            {updateAvailable && <button className="button button-update" onClick={applyUpdate}><Download size={15} /> تحديث جاهز</button>}
            <button className="icon-button" aria-label={darkMode ? 'الوضع الفاتح' : 'الوضع الليلي'} onClick={() => setDarkMode(!darkMode)}>{darkMode ? <Sun size={19} /> : <Moon size={19} />}</button>
            <button className="avatar top-avatar" title={activeUser.displayName || ''} onClick={() => setPage('settings')}>{(activeUser.displayName || 'م').slice(0, 1)}</button>
          </div>
        </header>
        {demoMode && <div className="demo-banner" role="status">
          <span className="demo-badge">عرض تجريبي</span>
          <p>كل الأرقام هنا <b>بيانات وهمية</b> للتجربة — مفيش أي حساب أو بيانات حقيقية.</p>
          <button type="button" className="button button-outline demo-banner-exit" onClick={exitDemo}><LogOut size={15} /> تسجيل الدخول</button>
        </div>}
        {notice && <div className={`notice ${noticeIsSuccess ? 'notice-ok' : 'notice-warn'}`} role="status">{noticeIsSuccess ? <Check size={18} /> : <CircleAlert size={18} />}<span>{notice}</span><button aria-label="إغلاق التنبيه" onClick={() => setNotice('')}><X size={17} /></button></div>}
        {updateAvailable && <UpdatePrompt onApply={applyUpdate} />}
        <main className="page-content">{renderContent()}</main>
      </div>
      <nav className="mobile-nav" aria-label="التنقل الرئيسي">
        {MOBILE_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          return <button key={item.id} className={navActive(item.id) ? 'mobile-nav-active' : ''} onClick={() => goNav(item.id)}><Icon size={19} /><span>{item.title}</span></button>;
        })}
        <button className={menuOpen ? 'mobile-nav-active' : ''} onClick={() => setMenuOpen(true)}><Menu size={19} /><span>المزيد</span></button>
      </nav>
      {menuOpen && <button className="scrim" aria-label="إغلاق القائمة" onClick={() => setMenuOpen(false)} />}
      {modal &&       <Modal
      modal={modal}       wallets={activeWallets} cards={cards.filter((item) => !item.archivedAt)} transactions={activeTransactions} busy={busy} onClose={closeModal} onSave={handleModalSave}
      />}
      {showInstallHelp && <InstallHelpModal onClose={() => setShowInstallHelp(false)} />}
    </div>
  );
}

function SetupRequired({ installAction }) {
  return <div className="auth-page"><div className="auth-card">
    <div className="brand-mark"><Wallet size={26} /></div><h1>إعداد Firebase مطلوب</h1>
    <p>أضف بيانات مشروع Firebase إلى ملف <code>.env</code> ثم أعد تشغيل التطبيق. لن نخزن بيانات مالية في وضع تجريبي غير متزامن.</p>
    <ol><li>انسخ <code>.env.example</code> إلى <code>.env</code>.</li><li>املأ مفاتيح مشروع Firebase ثم فعّل تسجيل Google وCloud Firestore.</li><li>راجع ملف README لإعداد القواعد والنسخ الاحتياطي.</li></ol>
    {installAction}
  </div></div>;
}

function SignIn({ onSignIn, notice, installAction, signingIn = false, inAppBrowser = false, onDemo }) {
  return <div className="auth-page"><div className="auth-card">
    <div className="brand-mark"><Wallet size={27} /></div><h1>أهلاً بك في مصروفي</h1>
    <p>تابع محافظك وعملياتك اليومية بأمان، مع مزامنة بين أجهزتك.</p>
    {notice && <p className="error-text">{notice}</p>}
    {inAppBrowser && <p className="warning-text">إنت فاتح اللينك جوه تطبيق (تيليجرام أو واتساب). افتحه في كروم أو سفاري الأول عشان تسجيل الدخول بجوجل يكمّل.</p>}
    <button className="button button-primary full-width" disabled={signingIn} onClick={onSignIn}><GoogleMark /> {signingIn ? 'جارٍ تسجيل الدخول…' : 'الدخول باستخدام Google'}</button>
    <small className="privacy-note"><ShieldCheck size={15} /> بياناتك خاصة بحسابك ولا يطلع عليها غيرك.</small>
    {onDemo && <>
      <div className="auth-divider"><span>أو</span></div>
      <button type="button" className="button button-outline full-width demo-entry" onClick={onDemo}><Boxes size={17} /> استكشاف العرض التجريبي</button>
      <small className="privacy-note demo-note"><CircleAlert size={14} /> عرض ببيانات وهمية — من غير تسجيل دخول.</small>
    </>}
    {installAction}
  </div></div>;
}

function PwaAction({ isIos, installed, onInstall, compact = false }) {
  if (installed) return null;
  return <button className={`button button-install ${compact ? 'button-install-compact' : ''}`} aria-label={isIos ? 'تعليمات تثبيت التطبيق على آيفون' : 'تثبيت تطبيق مصروفي'} title={isIos ? 'تعليمات التثبيت على آيفون' : 'تثبيت التطبيق'} onClick={onInstall}>
    <Download size={compact ? 15 : 17} />{isIos ? 'طريقة التثبيت' : 'ثبّت التطبيق'}
  </button>;
}

function InstallHelpModal({ onClose }) {
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="install-help-card" role="dialog" aria-modal="true" aria-labelledby="install-help-title">
      <div className="modal-header"><h2 id="install-help-title">تثبيت مصروفي</h2><button className="icon-button" aria-label="إغلاق" onClick={onClose}><X size={20} /></button></div>
      <div className="install-help-content">
        <div className="install-platform"><strong>على iPhone أو iPad</strong><ol><li>افتح الموقع في متصفح Safari.</li><li>اضغط زر المشاركة <b>⤴</b>.</li><li>اختر «إضافة إلى الشاشة الرئيسية»، ثم «إضافة».</li></ol></div>
        <div className="install-platform"><strong>على Chrome أو Edge</strong><p>اضغط «ثبّت التطبيق» إذا ظهر في شريط العنوان، أو افتح قائمة المتصفح واختر «تثبيت مصروفي» / «Apps → Install this site as an app».</p></div>
        
      </div>
      <div className="modal-footer"><button className="button button-primary" onClick={onClose}>حسنًا</button></div>
    </section>
  </div>;
}

function UpdatePrompt({ onApply }) {
  return <div className="update-prompt" role="status"><div><strong>في نسخة جديدة من مصروفي</strong><small>حدّث الآن لفتح النسخة الأحدث.</small></div><button className="button button-primary" onClick={onApply}>تحديث الآن</button></div>;
}

function SyncBadge({ state }) {
  const text = state === 'demo' ? 'عرض تجريبي'
    : state === 'synced' ? 'متزامن'
    : state === 'pending-offline' ? 'أوفلاين · لسه مترفعش'
      : state === 'pending' ? 'لسه مترفعش'
        : state === 'syncing' ? 'جارٍ المزامنة'
          : state === 'error' ? 'تعذرت المزامنة' : 'أوفلاين';
  return <span className={`sync-badge sync-${state}`} title={state === 'demo' ? 'وضع العرض: بيانات وهمية محلية، مفيش أي مزامنة' : state === 'offline' ? 'البيانات المعروضة من التخزين المحلي وقد تحتاج اتصالًا للمزامنة' : ''}><i />{text}</span>;
}

function SuppliersPage({ suppliers, operations, wallets, selectedDate, busy, onSupply, onReceive, openSignal = 0 }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('all');
  const [singleWalletId, setSingleWalletId] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(selectedDate);
  const [parts, setParts] = useState({});
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  // المبلغ اللي وصل، لكل عملية على حدة
  const [receipts, setReceipts] = useState({});

  // كارت «توريد» من الرئيسية بيفتح الفورم على طول
  useEffect(() => {
    if (openSignal) { setOpen(true); setError(''); }
  }, [openSignal]);
  useCloseOnBack(open, () => { setOpen(false); setError(''); });

  const safeCents = (value) => {
    try { return parseMoneyToCents(value); } catch { return null; }
  };
  const amountCents = safeCents(amount) ?? 0;
  const singleWallet = wallets.find((wallet) => wallet.id === singleWalletId) || null;
  const allocations = mode === 'one'
    ? (singleWallet && amountCents > 0 ? [{ walletId: singleWallet.id, amountCents }] : [])
    : wallets
      .map((wallet) => ({ walletId: wallet.id, amountCents: safeCents(parts[wallet.id] || '') ?? 0 }))
      .filter((row) => row.amountCents > 0);
  const allocatedCents = allocations.reduce((sum, row) => sum + row.amountCents, 0);
  const remainingCents = amountCents - allocatedCents;
  const overdrawn = mode === 'one'
    ? Boolean(singleWallet) && amountCents > (singleWallet.balanceCents ?? 0)
    : wallets.some((wallet) => (safeCents(parts[wallet.id] || '') ?? 0) > (wallet.balanceCents ?? 0));
  const canSave = Boolean(name.trim()) && amountCents > 0 && !overdrawn
    && (mode === 'one' ? Boolean(singleWallet) : remainingCents === 0 && allocations.length > 0);
  const normalized = query.trim().toLocaleLowerCase('ar');
  const visible = suppliers.filter((supplier) => !normalized
    || supplier.supplierName.toLocaleLowerCase('ar').includes(normalized));
  const walletName = (id) => wallets.find((wallet) => wallet.id === id)?.name || 'محفظة غير نشطة';
  const nowTime = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  const reset = () => {
    setName(''); setAmount(''); setNote(''); setParts({}); setSingleWalletId(''); setError('');
  };

  const submit = async () => {
    setError('');
    try {
      await onSupply({ supplierName: name, amountCents, allocations, date: date || selectedDate, time: nowTime(), note });
      reset();
      setOpen(false);
    } catch (submitError) {
      setError(submitError.message || 'تعذر تسجيل التوريد.');
    }
  };

  const figures = ({ balanceCents = 0, profitCents = 0, outCents = 0, leftCents = 0, over = false }) => <div className="cash-grid">
    <div className="cash-cell"><span>الرصيد</span><strong>{formatMoney(balanceCents)}</strong></div>
    <div className="cash-cell"><span>المكسب</span><strong>{formatMoney(profitCents)}</strong></div>
    <div className="cash-cell"><span>هيخرج</span><strong>{formatMoney(outCents)}</strong></div>
    <div className="cash-cell"><span>يفضل</span><strong className={over ? 'error-text' : 'positive'}>{formatMoney(Math.abs(leftCents))}{over ? ' ناقص' : ''}</strong></div>
  </div>;

  const walletRow = (wallet) => {
    const outCents = safeCents(parts[wallet.id] || '') ?? 0;
    const balanceCents = wallet.balanceCents ?? 0;
    const over = outCents > balanceCents;
    return <div className="mini-card mini-card-static" key={wallet.id}>
      <div className="split-row">
        <strong>{wallet.name}</strong>
        <input className="supply-input" inputMode="decimal" value={arabicDigits(parts[wallet.id] || '')} placeholder="٠.٠٠"
          onChange={(event) => setParts((current) => ({ ...current, [wallet.id]: arabicDigits(event.target.value) }))} />
      </div>
      {figures({ balanceCents, profitCents: wallet.profitCents ?? 0, outCents, leftCents: balanceCents - outCents, over })}
      {over && <small className="error-text">أكتر من اللي في المحفظة</small>}
    </div>;
  };

  return <section className="stack-lg">
    <div className="section-heading">
      <div>
        <span className="section-kicker">الموردين</span>
        <h2>المورد</h2>
        <small className="muted-text">بتبعت فلوس من محفظتك للمورد، وهو بيجيب نفس المبلغ كاش للبيت. لحد ما الكاش يوصل، العملية «في انتظار الكاش».</small>
      </div>
      <button className="button button-primary" onClick={() => { setOpen((current) => !current); setError(''); }}>
        <Plus size={16} /> توريد جديد
      </button>
    </div>

    {open && <div className="mini-card mini-card-static stack-md" data-unsaved-guard="">
      <div className="button-row">
        <button className={`button ${mode === 'all' ? 'button-primary' : 'button-quiet'}`} onClick={() => setMode('all')}>من كل المحافظ</button>
        <button className={`button ${mode === 'one' ? 'button-primary' : 'button-quiet'}`} onClick={() => setMode('one')}>من محفظة واحدة</button>
      </div>

      <datalist id="supplier-names">
        {suppliers.map((supplier) => <option key={supplier.supplierId} value={supplier.supplierName} />)}
      </datalist>
      <div className="form-grid">
        <label className="field"><span>اسم المورد</span>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="اسم المورد" list="supplier-names" />
        </label>
        <label className="field"><span>المبلغ (جنيه)</span>
          <input inputMode="decimal" value={arabicDigits(amount)} onChange={(event) => setAmount(arabicDigits(event.target.value))} placeholder="٠.٠٠" />
        </label>
        <label className="field"><span>التاريخ</span>
          <input className="date-picker" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label className="field"><span>ملاحظة</span>
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="اختياري" />
        </label>
      </div>

      {mode === 'one' ? <div className="stack-sm">
        <p className="section-kicker">المحفظة اللي هيخرج منها</p>
        <label className="field"><span>المحفظة</span>
          <select value={singleWalletId} onChange={(event) => setSingleWalletId(event.target.value)}>
            <option value="">اختر المحفظة</option>
            {wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}
          </select>
        </label>
        {singleWallet && <div className="mini-card mini-card-static">
          {figures({
            balanceCents: singleWallet.balanceCents ?? 0,
            profitCents: singleWallet.profitCents ?? 0,
            outCents: amountCents,
            leftCents: (singleWallet.balanceCents ?? 0) - amountCents,
            over: overdrawn,
          })}
        </div>}
        {overdrawn && <p className="error-text">المبلغ أكتر من اللي في المحفظة.</p>}
      </div> : <div className="stack-sm">
        <p className="section-kicker">المحافظ كلها — اكتب المبلغ قدام اللي هتستخدمها</p>
        <small className="muted-text">مفيش اختيار محفظة: كل المحافظ ظاهرة، واللي مش هتستخدمها سيبها فاضية.</small>
        <div className="stack-sm">{wallets.map(walletRow)}</div>
        <div className="mini-card mini-card-static">
          <div className="split-row"><span>الإجمالي الموزّع</span><strong>{formatMoney(allocatedCents)}</strong></div>
          <div className="split-row">
            <span>المتبقي من المبلغ</span>
            <strong className={remainingCents === 0 ? 'positive' : 'warning-text'}>{formatMoney(Math.abs(remainingCents))}{remainingCents < 0 ? ' زيادة' : ''}</strong>
          </div>
        </div>
      </div>}

      {error && <p className="error-text">{error}</p>}
      <div className="button-row">
        <button className="button button-primary" disabled={busy || !canSave} onClick={submit}>
          <Check size={16} /> سجّل التوريد
        </button>
        <button className="button button-quiet" disabled={busy} onClick={() => { reset(); setOpen(false); }}>إلغاء</button>
      </div>
    </div>}

    <label className="search-field"><Search size={17} />
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="ابحث باسم المورد" />
    </label>

    {visible.length ? <div className="stack-md">
      {visible.map((supplier) => {
        const supplierOps = operations.filter((operation) => operation.supplierId === supplier.supplierId).slice(0, 10);
        return <article className="mini-card mini-card-static stack-md" key={supplier.supplierId}>
          <div className="section-heading">
            <div>
              <strong>{supplier.supplierName}</strong>
              <small className="muted-text">{supplier.operations} عملية · آخر عملية {supplier.lastDate || '—'}</small>
            </div>
            <strong className={supplier.outstandingCents > 0 ? 'warning-text' : 'positive'}>{formatMoney(supplier.outstandingCents)}</strong>
          </div>

          <div className="mini-card mini-card-static">
            <div className="split-row"><span>إجمالي اللي اتبعتله</span><strong>{formatMoney(supplier.sentCents)}</strong></div>
            <div className="split-row"><span>كاش وصل منه</span><strong className="positive">{formatMoney(supplier.receivedCents)}</strong></div>
            <div className="split-row"><span>لسه بره (في انتظار الكاش)</span><strong>{formatMoney(supplier.outstandingCents)}</strong></div>
          </div>

          <div className="stack-sm">
            <p className="section-kicker">المحافظ</p>
            <small className="muted-text">أرصدة المحافظ دي رصيد المحفظة نفسه، مش رصيد منسوب للمورد.</small>
            {supplier.wallets.map((wallet) => <div className="mini-card mini-card-static" key={wallet.id}>
              <div className="split-row">
                <strong>{wallet.name}</strong>
                <strong>{formatMoney(wallet.balanceCents)}</strong>
              </div>
              <div className="split-row">
                <small>اتورد منها للمورد ده {formatMoney(wallet.suppliedCents ?? 0)}</small>
                <small>رصيد المحفظة دلوقتي</small>
              </div>
            </div>)}
          </div>

          {supplierOps.length > 0 && <div className="stack-sm">
            <details>
              <summary className="text-button">عمليات التوريد</summary>
              <div className="stack-sm supply-ops">
                {supplierOps.map((operation) => {
                  const settled = operation.status === SUPPLY_STATUS.received;
                  const remaining = Math.max(0, operation.remainingCents || 0);
                  const typed = receipts[operation.supplyGroupId];
                  const amountText = typed === undefined ? (remaining > 0 ? (remaining / 100).toFixed(2) : '') : typed;
                  const receiveCents = safeCents(amountText) ?? 0;
                  const receiveInvalid = receiveCents <= 0 || receiveCents > remaining;
                  const stateLabel = SUPPLY_STATUS_LABELS[operation.status] || SUPPLY_STATUS_LABELS.waiting;
                  return <div className={`mini-card mini-card-static supply-op supply-op-${operation.status}`} key={operation.supplyGroupId}>
                    <div className="split-row">
                      <strong>{operation.wallets.map((part) => walletName(part.walletId)).join(' + ')}</strong>
                      <span className={`supply-state supply-state-${operation.status}`}>{stateLabel}</span>
                    </div>
                    <small className="muted-text">
                      {operation.note ? `${operation.note} · ` : ''}
                      {`وصل ${formatMoney(operation.receivedCents || 0)} من ${formatMoney(operation.amountCents)}`}
                      {remaining > 0 ? ` · فاضل ${formatMoney(remaining)}` : ''}
                    </small>
                    <div className="split-row">
                      <small className="muted-text">{operation.date} · {operation.time}</small>
                      <strong className="negative">−{formatMoney(operation.amountCents)}</strong>
                    </div>
                    {settled
                      ? <span className="supply-settled"><Check size={14} /> تم الاستلام بالكامل</span>
                      : <div className="supply-receive">
                        <input className="supply-input" inputMode="decimal" value={arabicDigits(amountText)} placeholder="المبلغ اللي وصل"
                          onChange={(event) => setReceipts((current) => ({ ...current, [operation.supplyGroupId]: arabicDigits(event.target.value) }))} />
                        <button type="button" className="button button-primary" disabled={busy || receiveInvalid}
                          onClick={() => { onReceive(operation, receiveCents); setReceipts((current) => { const next = { ...current }; delete next[operation.supplyGroupId]; return next; }); }}>
                          <Check size={14} /> تم الاستلام
                        </button>
                      </div>}
                  </div>;
                })}
              </div>
            </details>
          </div>}
        </article>;
      })}
    </div> : <p className="muted-text">لسه مفيش توريد مسجل. اضغط «توريد جديد» وسجّل أول عملية.</p>}
  </section>;
}

function DeliverPage({ wallets, transactions, selectedDate, busy, onBack, onDeliver, onUndoDelivery, onSkipDelivery, onRestoreDelivery, onOpenWallet, initialTransactionId, onAfterDeliver }) {
  const [walletId, setWalletId] = useState('');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState(null);
  const [showSkipped, setShowSkipped] = useState(false);
  const pending = pendingReceipts(transactions);
  const skipped = skippedReceipts(transactions);
  const byWallet = pendingByWallet(transactions);
  const empty = { count: 0, amountCents: 0 };
  const walletName = (id) => wallets.find((wallet) => wallet.id === id)?.name || 'محفظة غير نشطة';
  const knownIds = new Set(wallets.map((wallet) => wallet.id));
  const extraIds = [...new Set(pending.map((transaction) => transaction.walletId))].filter((id) => !knownIds.has(id));
  const choices = [
    ...wallets.map((wallet) => ({ id: wallet.id, name: wallet.name })),
    ...extraIds.map((id) => ({ id, name: walletName(id) })),
  ];
  const scoped = walletId ? pending.filter((transaction) => transaction.walletId === walletId) : [];
  const normalized = query.trim().toLocaleLowerCase('ar');
  const visible = scoped.filter((transaction) => !normalized
    || `${transaction.counterparty || ''} ${transaction.note || ''}`.toLocaleLowerCase('ar').includes(normalized));
  const deliveredToday = deliveriesOn(transactions, selectedDate);
  const handledTarget = useRef('');
  useEffect(() => {
    if (!initialTransactionId || handledTarget.current === initialTransactionId) return undefined;
    handledTarget.current = initialTransactionId;
    const target = pending.find((transaction) => transaction.id === initialTransactionId);
    if (!target) return undefined;
    setWalletId(target.walletId);
    setDialog({
      transaction: target,
      name: target.counterparty || '',
      amount: centsToInput(target.amountCents),
      profit: '',
      error: '',
    });
    return undefined;
  }, [initialTransactionId, pending]);

  const openDialog = (transaction) => {
    setDialog({
      transaction,
      name: transaction.counterparty || '',
      amount: centsToInput(transaction.amountCents),
      profit: '',
      error: '',
    });
  };
  const closeDialog = () => setDialog(null);
  useCloseOnBack(Boolean(dialog), closeDialog);
  const update = (patch) => setDialog((current) => ({ ...current, ...patch, error: '' }));
  const amountCents = dialog ? inputToCents(dialog.amount) : 0;
  const profitCents = dialog ? (inputToCents(dialog.profit) ?? 0) : 0;
  const handedCents = Math.max(0, (amountCents ?? 0) - profitCents);

  const confirm = async () => {
    if (!dialog) return;
    const { transaction } = dialog;
    if (amountCents == null || amountCents <= 0) return update({ error: 'اكتب مبلغًا صحيحًا.' });
    if (dialog.profit && inputToCents(dialog.profit) == null) return update({ error: 'اكتب مكسبًا صحيحًا أو سيبه فاضي.' });
    if (profitCents > amountCents) return update({ error: 'المكسب أكبر من المبلغ.' });
    const [date, time] = localDateTime().split('T');
    await onDeliver(transaction, {
      profitCents,
      handedOverCents: amountCents - profitCents,
      counterparty: dialog.name.trim(),
      date,
      time,
    });
    setDialog(null);
    if (typeof onAfterDeliver === 'function') onAfterDeliver();
  };

  return <div className="stack-lg deliver-page">
    <div className="section-heading">
      <div><span className="section-kicker">تسليم العملاء</span><h2>تسليم</h2></div>

    </div>

    {!walletId && <div className="pick-grid">
      {choices.length ? choices.map((choice) => {
        const info = byWallet.get(choice.id) || empty;
        return <button key={choice.id} type="button" className="pick-chip pick-chip-tall" onClick={() => onOpenWallet(choice.id)}>
          <strong>{choice.name}</strong><span className="pick-count">{arabicDigits(info.count)}</span><span className="pick-total">{formatMoney(info.amountCents)}</span>
        </button>;
      }) : <p className="muted-text">مفيش محافظ لسه.</p>}
    </div>}

    {walletId && <>
      <div className="deliver-bar">
        <button type="button" className="text-button" onClick={() => { setWalletId(''); setQuery(''); }}><ArrowRight size={15} /> المحافظ</button>
        <strong>{walletName(walletId)}</strong>
        <span className="pick-count">{arabicDigits(scoped.length)}</span>
      </div>
      {scoped.length > 3 && <label className="search-field deliver-search"><Search size={17} /><input placeholder="ابحث بالاسم" value={query} onChange={(event) => setQuery(event.target.value)} /></label>}
      {visible.length ? <div className="simple-list">{visible.map((transaction) => <div className="list-row deliver-row" key={transaction.id}>
        <div className="deliver-row-main-static">
          <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>{transaction.date} {transaction.time}</small></div>
          <strong>{formatMoney(transaction.amountCents)}</strong>
        </div>
        <button type="button" className="button button-small button-primary" onClick={() => openDialog(transaction)}><HandCoins size={14} /> تسليم</button>
      </div>)}</div> : <p className="muted-text">{scoped.length ? 'مفيش تحويلات مطابقة للبحث.' : 'مفيش تحويلات مستنية على المحفظة دي.'}</p>}
    </>}

    {dialog && <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && closeDialog()}>
      <section className="deliver-dialog" role="dialog" aria-modal="true" aria-labelledby="deliver-dialog-title">
        <div className="modal-header"><h2 id="deliver-dialog-title">تسليم</h2><button className="icon-button" aria-label="إغلاق" onClick={closeDialog}><X size={20} /></button></div>
        <div className="deliver-dialog-body">
          <label className="field"><span>اسم اللي هيستلم</span><input value={dialog.name} onChange={(event) => update({ name: event.target.value })} placeholder="اسم العميل" /></label>
          <label className="field"><span>المبلغ (جنيه)</span><input inputMode="decimal" value={arabicDigits(dialog.amount)} onChange={(event) => update({ amount: arabicDigits(event.target.value) })} /></label>
          <label className="field" data-unsaved-guard=""><span>مكسبي (جنيه)</span><input autoFocus inputMode="decimal" value={arabicDigits(dialog.profit)} onChange={(event) => update({ profit: arabicDigits(event.target.value) })} placeholder="٠.٠٠" /></label>
          <div className="deliver-net"><span>هتديله</span><strong>{formatMoney(handedCents)}</strong></div>
          {dialog.error && <p className="error-text">{dialog.error}</p>}
        </div>
        <div className="modal-footer deliver-dialog-footer">
          <button className="button button-primary" disabled={busy} onClick={confirm}><Check size={17} /> {busy ? 'جارٍ التسليم…' : 'تسليم'}</button>
          <button className="button button-quiet" onClick={closeDialog}>إلغاء</button>
          <button className="button button-quiet deliver-skip" disabled={busy} onClick={async () => { await onSkipDelivery(dialog.transaction); setDialog(null); }}>مش للتسليم</button>
        </div>
      </section>
    </div>}

    {deliveredToday.length > 0 && <section>
      <div className="section-heading"><div><h3>تسليمات اليوم</h3></div></div>
      <div className="simple-list">{deliveredToday.map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>{formatMoney(handedCentsOf(transaction))} · مكسب {formatMoney(transaction.profitCents || 0)} · {transaction.deliveredTime || ''}</small></div>
        <button className="button button-small button-quiet" onClick={() => onUndoDelivery(transaction)}><Undo2 size={14} /> إلغاء</button>
      </div>)}</div>
    </section>}

    {skipped.length > 0 && <section>
      <button type="button" className="text-button" onClick={() => setShowSkipped((value) => !value)}>مش للتسليم ({skipped.length})</button>
      {showSkipped && <div className="simple-list">{skipped.map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>{walletName(transaction.walletId)} · {transaction.date} · {formatMoney(transaction.amountCents)}</small></div>
        <button type="button" className="button button-small button-outline" disabled={busy} onClick={() => onRestoreDelivery(transaction)}><Undo2 size={14} /> رجّعه</button>
      </div>)}</div>}
    </section>}
  </div>;
}
function WalletsSection({ tab, setTab, ...props }) {
  const tabs = [
    { id: 'list', label: 'المحافظ' },
    { id: 'transactions', label: 'العمليات' },
    { id: 'closing', label: 'التقفيل' },
    { id: 'trash', label: 'السلة والسجل' },
  ];
  return <div className="stack-lg">
    <div className="section-heading"><div><span className="section-kicker">حساباتك</span><h2>المحافظ</h2></div></div>
    <div className="segmented" role="tablist" aria-label="أقسام المحافظ">
      {tabs.map((item) => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'segmented-active' : ''} onClick={() => setTab(item.id)}>{item.label}</button>)}
    </div>
    {tab === 'list' && <WalletsPage
      wallets={props.wallets} data={props.data} selectedDate={props.selectedDate} busy={props.busy}
      balanceForWallet={props.balanceForWallet} onAdd={props.onAddWallet} onOpen={props.onOpenWallet}
      onEdit={props.onEditWallet} onTogglePin={props.onTogglePinWallet} onArchive={props.onArchiveWallet} onDelete={props.onDeleteWallet}
    />}
    {tab === 'transactions' && <TransactionsPage
      transactions={props.transactions} wallets={props.wallets}
      search={props.search} setSearch={props.setSearch}
      walletFilter={props.walletFilter} setWalletFilter={props.setWalletFilter}
      dateFilter={props.dateFilter} setDateFilter={props.setDateFilter}
      onAdd={props.onAddTransaction} onEdit={props.onEditTransaction} onDelete={props.onDeleteTransaction}
      onOpenWallet={props.onOpenWalletWallet}
    />}
    {tab === 'closing' && <>
      <InventoryBlock summary={props.inventory} selectedDate={props.selectedDate} onSave={props.onSaveDrawer} busy={props.drawerBusy} />
      <ClosingPage
        wallets={props.activeWallets} cards={props.cards} data={props.data}
        selectedDate={props.selectedDate} setSelectedDate={props.setSelectedDate}
        walletDay={props.walletDay} cardDay={props.cardDay}
        onOpening={props.onOpening} onClose={props.onClose}
      />
    </>}
    {tab === 'trash' && <TrashPage
      data={props.rawData || props.data} wallets={props.wallets} onRestore={props.onRestore}
      onRestoreArchived={props.onRestoreArchived}
      onRestoreAllArchived={props.onRestoreAllArchived}
    />}
  </div>;
}

const HERO_ART = {
  dark: `${import.meta.env.BASE_URL}moneybag.png`,
  light: `${import.meta.env.BASE_URL}wallet.png`,
};

// منطقة الرسم: إحداثيات أفقية 0..1000 ورأسية 0..100 عشان تتحول لنسبة مئوية على أي عرض
const CHART_W = 1000;
const CHART_H = 100;
const CHART_PAD = 6;

function buildChart(series) {
  const values = series.map((day) => day.profitCents);
  const count = values.length;
  if (!count) return { line: '', area: '', points: [] };
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const points = values.map((value, index) => {
    const bottom = CHART_PAD + ((value - min) / span) * (100 - 2 * CHART_PAD);
    return {
      x: ((index + 0.5) / count) * CHART_W,
      y: CHART_H - bottom,
      pctX: ((index + 0.5) / count) * 100,
      pctY: bottom,
    };
  });
  let line = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let index = 0; index < count - 1; index += 1) {
    const p0 = points[index - 1] || points[index];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[index + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    line += ` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  const base = CHART_H.toFixed(2);
  const area = `${line} L ${points[count - 1].x.toFixed(2)} ${base} L ${points[0].x.toFixed(2)} ${base} Z`;
  return { line, area, points };
}

function HomePage({
  selectedDate, setSelectedDate, period, setPeriod, summary, profitEvents, series, backup,
  cash, walletPositions = [],
  onDeliver, onReceipt, onCharge, onOpenWallets, onOpenMachine, onOpenDrawer,
  onOpenDetail, onOpenSettings, onOpenSales, onOpenWalletRow, onOpenSupply, onOpenScreen,
}) {
  const money = (cents) => formatMoney(cents);
  const amount = (cents) => formatMoney(cents).replace(' ج.م', '');
  const [pickedDays, setPickedDays] = useState([selectedDate]);
  useEffect(() => { setPickedDays([selectedDate]); }, [selectedDate]);
  const totals = seriesTotals(series, pickedDays);
  const chart = useMemo(() => buildChart(series), [series]);
  const allMoneyCents = summary.balances.walletsCents + summary.balances.machineCents + summary.balances.drawerCents;
  const toggleDay = (date) => setPickedDays((current) => {
    if (!current.includes(date)) return [...current, date].sort();
    if (current.length === 1) return current;
    return current.filter((value) => value !== date);
  });
  return <div className="stack-lg home-simple">
    <div className="home-head">
      <label className="date-picker"><CalendarDays size={16} /><input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label>
    </div>
    <section className="home-actions home-actions-compact">
      <button type="button" className="home-action home-action-primary" onClick={() => onDeliver()}>
        <span className="home-action-icon"><HandCoins size={20} /></span><strong>تسليم</strong>
      </button>
      <button type="button" className="home-action" onClick={onReceipt}>
        <span className="home-action-icon"><ArrowDownLeft size={20} /></span><strong>استلام تحويل</strong>
      </button>
      <button type="button" className="home-action" onClick={onCharge}>
        <span className="home-action-icon"><Send size={20} /></span><strong>شحن فوري</strong>
      </button>
    </section>


    <div className="segmented period-filter" role="tablist" aria-label="فترة الأرقام">
      {[['day', 'النهارده'], ['week', 'الأسبوع'], ['month', 'الشهر']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={period === id} className={period === id ? 'segmented-active' : ''} onClick={() => setPeriod(id)}>{label}</button>)}
    </div>

    <section className="profit-card">
      <span>المكسب</span>
      <strong>{money(summary.profitCents)}</strong>
      <div className="profit-split">
        <span>من التسليم <b>{money(summary.deliveryProfitCents)}</b></span>
        <span>من فوري <b>{money(summary.machineProfitCents)}</b></span>
      </div>
    </section>

    <button type="button" className="home-entry" onClick={onOpenSales}>
      <span className="home-entry-icon"><Coins size={18} /></span>
      <span className="home-entry-copy"><strong>المبيعات والشكك</strong><small>بيع جديد · سجل المبيعات · شكك العملاء</small></span>
    </button>

    <button type="button" className="home-entry" onClick={() => onOpenSupply?.()}>
      <span className="home-entry-icon"><HandCoins size={18} /></span>
      <span className="home-entry-copy"><strong>توريد</strong><small>توريد جديد للمورد · اللي في انتظار الكاش</small></span>
    </button>

    <div className="hd-lower">
      <section className="hd-hero">
        <div className="hd-hero-top">
          <div>
            <span className="hd-hero-lab">الفلوس كلها</span>
            <div className="hd-hero-val">{amount(allMoneyCents)}<small>ج.م</small></div>
          </div>
          <div className="hd-hero-art">
            <img className="hd-art-dark" src={HERO_ART.dark} alt="" />
            <img className="hd-art-light" src={HERO_ART.light} alt="" />
          </div>
        </div>
        <div className="hd-figs">
          <button type="button" className="hd-fig" onClick={onOpenWallets}><span>المحافظ</span><strong>{amount(summary.balances.walletsCents)}</strong></button>
          <button type="button" className="hd-fig" onClick={onOpenMachine}><span>فوري</span><strong>{amount(summary.balances.machineCents)}</strong></button>
          <button type="button" className="hd-fig" onClick={onOpenDrawer}><span>الدرج</span><strong>{amount(summary.balances.drawerCents)}</strong></button>
          <button type="button" className="hd-fig" onClick={() => onOpenDetail('pending')}><span>لسه ما استلموش</span><strong>{amount(summary.pendingCents)}</strong></button>
        </div>
      </section>

    {onOpenScreen && <section className="screen-index">
      <div className="section-heading"><div><span className="section-kicker">كل الشاشات</span><h2>وصول سريع</h2></div></div>
      <div className="screen-chips">
        {SCREEN_INDEX.map((item) => {
          const Icon = item.icon;
          return <button key={item.id} type="button" className="screen-chip" onClick={() => onOpenScreen(item.id)}><Icon size={17} /><span>{item.title}</span></button>;
        })}
      </div>
    </section>}

      <div className="hd-cash-row">
        <button type="button" className="hd-cash hd-cash-in" onClick={() => onOpenDetail('cashIn')}>
          <span className="hd-cash-ic"><ArrowDownLeft size={16} /></span>
          <span className="hd-cash-t"><span className="hd-cash-lab">كاش إن ({arabicDigits(cash.cashIn.length)})</span><strong>{amount(cash.cashInCents)}</strong></span>
          <span className="hd-chev">‹</span>
        </button>
        <button type="button" className="hd-cash hd-cash-out" onClick={() => onOpenDetail('cashOut')}>
          <span className="hd-cash-ic"><ArrowUpRight size={16} /></span>
          <span className="hd-cash-t"><span className="hd-cash-lab">كاش أوت ({arabicDigits(cash.cashOut.length)})</span><strong>{amount(cash.cashOutCents)}</strong></span>
          <span className="hd-chev">‹</span>
        </button>
      </div>

      {(cash.cashIn.length > 0 || cash.cashOut.length > 0) && <div className="hd-list">
        {[...cash.cashIn.slice(0, 2).map((row) => ({ ...row, direction: 'in' })), ...cash.cashOut.slice(0, 2).map((row) => ({ ...row, direction: 'out' }))].map((row) => <div className="hd-row" key={`${row.direction}-${row.id}`}>
          <div className="hd-row-t"><strong>{row.name}</strong><small>{row.direction === 'in' ? 'إدالك كاش وحوّلت من المحفظة' : 'حوّل لك وسلّمته كاش'} · {formatDay(row.date)}</small></div>
          <span className={`hd-row-val ${row.direction === 'in' ? 'hd-pos' : 'hd-neg'}`}>{row.direction === 'in' ? '+' : '−'}{amount(row.amountCents)}</span>
        </div>)}
      </div>}

      {walletPositions.length > 0 && <>
        <div className="hd-sec"><span className="hd-sec-ic"><ShieldCheck size={14} /></span><h3>المحافظ — اللي فيها واللي فاضل</h3></div>
        <div className="hd-list">
          {walletPositions.map((row) => <button type="button" className="hd-row" key={row.id} onClick={() => onOpenWalletRow(row.id)}>
            <span className="hd-row-ic"><Wallet size={16} /></span>
            <span className="hd-row-t"><strong>{row.name}</strong><small>اتسلّم منها {arabicDigits(row.deliveredCount)} · {amount(row.deliveredCents)}</small></span>
            <span className="hd-row-end">
              <strong className="hd-row-val">{amount(row.closingCents)}</strong>
              <small>بداية اليوم {amount(row.balanceCents)} · فاضل بعد اللي لسه ما استلموش {amount(row.leftCents)}</small>
            </span>
          </button>)}
        </div>
      </>}

      <div className="hd-sec"><span className="hd-sec-ic"><CalendarDays size={14} /></span><h3>اليوم بيوم</h3></div>
      <section className="hd-chart">
        <div className="hd-chart-head">
          <div>
            <div className="hd-cap">مكسب الأيام المختارة</div>
            <div className="hd-chart-val">{amount(totals.profitCents)}<small>ج.م</small></div>
          </div>
          <span className="hd-pill">{arabicDigits(totals.days)} {totals.days === 1 ? 'يوم' : 'أيام'}</span>
        </div>
        <div className="hd-plot" role="group" aria-label="آخر أسبوعين — دوس على أي يوم تجمعه مع غيره">
          <svg className="hd-svg" viewBox={`0 0 ${CHART_W} ${CHART_H}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="hdFill" x1="0" y1="0" x2="0" y2="1">
                <stop className="hd-stop-a" offset="0" />
                <stop className="hd-stop-b" offset="1" />
              </linearGradient>
            </defs>
            <g className="hd-grid"><line x1="0" y1="12" x2={CHART_W} y2="12" /><line x1="0" y1="50" x2={CHART_W} y2="50" /><line x1="0" y1="88" x2={CHART_W} y2="88" /></g>
            {chart.area && <path className="hd-area" d={chart.area} />}
            {chart.line && <path className="hd-line" d={chart.line} />}
          </svg>
          {series.map((day, index) => {
            const point = chart.points[index];
            if (!point) return null;
            return <button key={day.date} type="button" className="hd-hit" aria-pressed={pickedDays.includes(day.date)} aria-label={`${day.date} · ${money(day.profitCents)}`} title={`${day.date} · ${money(day.profitCents)}`} style={{ '--x': `${point.pctX}%`, '--y': `${point.pctY}%` }} onClick={() => toggleDay(day.date)}><i /></button>;
          })}
        </div>
        <div className="hd-axis">
          {series.map((day) => <span key={day.date} className={pickedDays.includes(day.date) ? 'on' : ''}>{arabicDigits(Number(day.date.slice(8)))}</span>)}
        </div>
        <div className="hd-totals">
          <button type="button" className="hd-tot" onClick={() => onOpenDetail('in')}><span>دخل</span><strong className="hd-pos">{amount(totals.incomingCents)}</strong></button>
          <button type="button" className="hd-tot" onClick={() => onOpenDetail('out')}><span>خرج</span><strong className="hd-neg">{amount(totals.outgoingCents)}</strong></button>
          <button type="button" className="hd-tot" onClick={() => onOpenDetail('delivered')}><span>اتسلّم</span><strong>{arabicDigits(totals.deliveredCount)} · {amount(totals.deliveredCents)}</strong></button>
          <button type="button" className="hd-tot" onClick={() => onOpenDetail('pending')}><span>مكسب فوري</span><strong>{amount(totals.machineProfitCents)}</strong></button>
        </div>
      </section>

      <div className="hd-sec"><span className="hd-sec-ic"><TrendingUp size={14} /></span><h3>آخر المكاسب</h3><span className="hd-sec-sp" /><button type="button" className="hd-link" onClick={() => onOpenDetail('profits')}>عرض الكل</button></div>
      {profitEvents.length ? <div className="hd-list">{profitEvents.slice(0, 5).map((event) => <div className="hd-row" key={event.id}>
        <div className="hd-row-t"><strong>{profitEventLabel(event, formatMoney)}</strong><small>{formatDay(event.date)}{event.time ? ` · ${formatTime(event.time)}` : ''}</small></div>
        <span className="hd-row-val hd-pos">+{amount(event.profitCents)}</span>
      </div>)}</div> : <p className="muted-text">مفيش مكاسب في الفترة دي.</p>}
    </div>

    {backup?.showReminder && <button type="button" className="home-alert" onClick={onOpenSettings}>
      <ShieldCheck size={16} />
      <span>{backup.neverTaken ? 'لسه ما أخدتش نسخة احتياطية' : `بقالك ${backup.ageDays} يوم من غير نسخة احتياطية`}</span>
      <strong>من الإعدادات</strong>
    </button>}
  </div>;
}

function HomeDetailPage({ kind, summary, profitEvents, cash, onBack }) {
  const money = (cents) => formatMoney(cents);
  const titles = {
    in: 'دخل المحافظ', out: 'خرج من المحافظ', delivered: 'اتسلّم للعملاء', pending: 'لسه ما استلموش',
    profits: 'كل المكاسب', cashIn: 'كاش إن', cashOut: 'كاش أوت',
  };
  const walletName = (id) => summary.wallets?.find((wallet) => wallet.id === id)?.name || 'محفظة غير نشطة';
  const rows = () => {
    if (kind === 'in') {
      return summary.periodTransactions.filter((transaction) => transaction.type === 'in').map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'بدون اسم'}</strong><small>{walletName(transaction.walletId)} · {transaction.date} {transaction.time}</small></div>
        <strong className="positive">+{money(transaction.amountCents)}</strong>
      </div>);
    }
    if (kind === 'out') {
      return summary.periodTransactions.filter((transaction) => transaction.type === 'out').map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'بدون اسم'}</strong><small>{walletName(transaction.walletId)} · {transaction.date} {transaction.time}</small></div>
        <strong className="negative">−{money(transaction.amountCents)}</strong>
      </div>);
    }
    if (kind === 'cashIn' || kind === 'cashOut') {
      const rows = kind === 'cashIn' ? cash.cashIn : cash.cashOut;
      return rows.map((row) => <div className="list-row" key={row.id}>
        <div><strong>{row.name}</strong><small>{kind === 'cashIn' ? 'دفع كاش وحوّلت من المحفظة' : 'حوّل لك وسلّمته كاش'} · {walletName(row.walletId)} · {formatDay(row.date)} {formatTime(row.time)}</small></div>
        <div className="row-totals"><strong className={kind === 'cashIn' ? 'positive' : 'negative'}>{kind === 'cashIn' ? '+' : '−'}{money(row.amountCents)}</strong><small>مكسب {money(row.profitCents)}</small></div>
      </div>);
    }
    if (kind === 'delivered') {
      return summary.deliveries.map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>{walletName(transaction.walletId)} · {transaction.deliveredDate} {transaction.deliveredTime || ''}</small></div>
        <div className="row-totals"><strong>{money(transaction.amountCents)}</strong><small>مكسب {money(transaction.profitCents || 0)}</small></div>
      </div>);
    }
    if (kind === 'pending') {
      return summary.pending.map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>{walletName(transaction.walletId)} · {transaction.date} {transaction.time}</small></div>
        <strong>{money(transaction.amountCents)}</strong>
      </div>);
    }
    return profitEvents.map((event) => <div className="list-row" key={event.id}>
      <div><strong>{profitEventLabel(event, formatMoney)}</strong><small>{formatDay(event.date)}{event.time ? ` · ${formatTime(event.time)}` : ''}</small></div>
      <strong className="positive">+{money(event.profitCents)}</strong>
    </div>);
  };
  const total = kind === 'cashIn' ? cash.cashInCents
    : kind === 'cashOut' ? cash.cashOutCents
    : kind === 'in' ? summary.incomingCents
    : kind === 'out' ? summary.outgoingCents
      : kind === 'delivered' ? summary.deliveredCents
        : kind === 'pending' ? summary.pendingCents
          : profitEvents.reduce((sum, event) => sum + event.profitCents, 0);
  const perWallet = kind === 'in' ? summary.incomingByWallet : null;
  const list = rows();
  return <div className="stack-lg">
    <div className="section-heading">
      <div><h2>{titles[kind]}</h2><small className="muted-text">{summary.from === summary.to ? formatDay(summary.from) : `${formatDay(summary.from)} ← ${formatDay(summary.to)}`}</small></div>
      <button className="button button-outline" onClick={onBack}><ArrowRight size={16} /> رجوع</button>
    </div>
    <section className="profit-card"><span>الإجمالي</span><strong>{money(total)}</strong></section>
    {perWallet && perWallet.size > 0 && <div className="mini-grid">{summary.wallets.filter((wallet) => perWallet.get(wallet.id)).map((wallet) => <div className="mini-card mini-card-static" key={wallet.id}><span>{wallet.name}</span><strong>{money(perWallet.get(wallet.id))}</strong></div>)}</div>}
    {list.length ? <div className="simple-list">{list}</div> : <p className="muted-text">مفيش حركات في الفترة دي.</p>}
  </div>;
}
function SalesPage({
  summary, period, setPeriod, from, to, setFrom, setTo, onNew, onEdit, onCancel,
}) {
  const money = (cents) => formatMoney(cents);
  const tabs = [['day', 'النهارده'], ['week', 'الأسبوع'], ['month', 'الشهر'], ['custom', 'مخصص']];
  return <div className="stack-lg">
    <div className="section-heading">
      <small className="muted-text">{summary.from === summary.to ? formatDay(summary.from) : `${formatDay(summary.from)} ← ${formatDay(summary.to)}`}</small>
      <button type="button" className="button button-primary" onClick={onNew}><Plus size={16} /> بيع جديد</button>
    </div>

    <div className="segmented period-filter period-filter-four" role="tablist" aria-label="فترة المبيعات">
      {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={period === id} className={period === id ? 'segmented-active' : ''} onClick={() => setPeriod(id)}>{label}</button>)}
    </div>
    {period === 'custom' && <div className="filter-bar">
      <label className="date-picker"><CalendarDays size={15} /><input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="date-picker"><CalendarDays size={15} /><input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
    </div>}

    <div className="mini-grid mini-grid-four">
      <div className="mini-card mini-card-static"><span>إجمالي المبيعات</span><strong>{money(summary.totalCents)}</strong></div>
      <div className="mini-card mini-card-static"><span>المكسب</span><strong className="positive">{money(summary.profitCents)}</strong></div>
      <div className="mini-card mini-card-static"><span>كاش من المبيعات</span><strong>{money(summary.cashFromSalesCents)}</strong></div>
      <div className="mini-card mini-card-static"><span>على الحساب</span><strong>{money(summary.creditSalesCents)}</strong></div>
    </div>

    <div className="section-heading"><div><h3>سجل المبيعات</h3></div><small className="muted-text">{arabicDigits(summary.sales.length)} بيع</small></div>
    {summary.sales.length ? <div className="simple-list">{summary.sales.map((sale) => <div className="list-row sale-row" key={sale.id}>
      <div>
        <strong>{sale.item || 'بيع'}{sale.customer ? ` — ${sale.customer}` : ''}</strong>
        <small>{SALE_PAYMENT_LABELS[sale.paymentKind] || 'كاش'} · {formatDay(sale.date)} {formatTime(sale.time)} · ربح {money(sale.profitCents)}</small>
      </div>
      <div className="row-totals"><strong>{money(sale.amountCents)}</strong></div>
      <div className="card-actions">
        <button type="button" className="button button-outline" onClick={() => onEdit(sale)}>تعديل</button>
        <button type="button" className="button button-quiet" onClick={() => onCancel(sale)}><Trash2 size={15} /></button>
      </div>
    </div>)}</div> : <EmptyState title="مفيش مبيعات في الفترة دي" text="سجّل أول بيع بالزرار فوق." action={<button type="button" className="button button-primary" onClick={onNew}><Plus size={16} /> بيع جديد</button>} />}

    {summary.events.length > 0 && <>
      <div className="section-heading"><div><h3>مكسب الفترة</h3></div><small className="muted-text">بيع كاش {money(summary.saleProfitCents)} · سداد {money(summary.collectionProfitCents)}</small></div>
      <div className="simple-list">{summary.events.slice(0, 10).map((event) => <div className="list-row" key={event.id}>
        <div><strong>{event.kind === 'sale' ? `مكسب بيع${event.customer && event.customer !== 'عميل بدون اسم' ? ` لـ${event.customer}` : ''}` : `مكسب سداد من ${event.customer}`}</strong><small>{formatDay(event.date)} {formatTime(event.time)}</small></div>
        <strong className="positive">+{money(event.profitCents)}</strong>
      </div>)}</div>
    </>}
  </div>;
}

function DebtsPage({
  summary, owedCents, statement, customer, setCustomer, onNewDebt, onPay, onCancelDebt, onCancelPayment,
}) {
  const money = (cents) => formatMoney(cents);
  if (customer && statement) {
    return <div className="stack-lg">
      <div className="section-heading">
        <div><span className="section-kicker">كشف حساب</span><h2>{customer}</h2><small className="muted-text">عليه {money(statement.owedCents)}</small></div>
        <div className="button-row">
          {statement.owedCents > 0 && <button type="button" className="button button-primary" onClick={() => onPay(statement)}><HandCoins size={16} /> سداد</button>}
          <button type="button" className="button button-outline" onClick={() => setCustomer('')}><ArrowRight size={16} /> كل العملاء</button>
        </div>
      </div>
      <div className="mini-grid mini-grid-three">
        <div className="mini-card mini-card-static"><span>إجمالي الدين</span><strong>{money(statement.amountCents)}</strong></div>
        <div className="mini-card mini-card-static"><span>اتسدد</span><strong className="positive">{money(statement.paidCents)}</strong></div>
        <div className="mini-card mini-card-static"><span>الباقي</span><strong className="negative">{money(statement.owedCents)}</strong></div>
      </div>
      {statement.rows.length ? <div className="simple-list">{statement.rows.map((row) => <div className="list-row" key={row.id}>
        <div><strong>{row.kind === 'charge' ? row.label : row.label}</strong><small>{formatDay(row.date)} {formatTime(row.time)}{row.note ? ` · ${row.note}` : ''}</small></div>
        <div className="row-totals"><strong className={row.kind === 'charge' ? 'negative' : 'positive'}>{row.kind === 'charge' ? '+' : '−'}{money(row.amountCents)}</strong><small>الباقي {money(row.balanceCents)}</small></div>
        {row.kind === 'payment'
          ? <button type="button" className="button button-quiet" onClick={() => onCancelPayment(row)}><Trash2 size={15} /></button>
          : <button type="button" className="button button-quiet" onClick={() => onCancelDebt(statement.debts.find((debt) => debt.id === row.debtId) || { id: row.debtId })}><Trash2 size={15} /></button>}
      </div>)}</div> : <EmptyState title="مفيش حركة على العميل ده" text="أي بيع أو تسليم على الحساب وسداد بيظهر هنا." />}
      <p className="muted-text">السداد الكاش بيزيد الدرج في يوم السداد، والسداد من محفظة بيتسجل دخل على المحفظة. ربح البيع على الحساب بيتحسب في يوم السداد.</p>
    </div>;
  }
  const openRows = summary.filter((row) => row.owedCents > 0);
  const settledRows = summary.filter((row) => row.owedCents === 0);
  return <div className="stack-lg">
    <div className="section-heading">
      <small className="muted-text">{openRows.length ? `${arabicDigits(openRows.length)} عميل عليهم شكك` : 'مفيش شكك مفتوحة'}</small>
      <button type="button" className="button button-primary" onClick={onNewDebt}><Plus size={16} /> دين جديد</button>
    </div>
    <section className="profit-card"><span>إجمالي اللي على العملاء</span><strong>{money(owedCents)}</strong></section>
    {openRows.length ? <div className="simple-list">{openRows.map((row) => <button type="button" className="list-row debt-row" key={row.customer} onClick={() => setCustomer(row.customer)}>
      <div><strong>{row.customer}</strong><small>{arabicDigits(row.openCount)} دين مفتوح · اتسدد {money(row.paidCents)}</small></div>
      <strong className="negative">{money(row.owedCents)}</strong>
    </button>)}</div> : <EmptyState title="مفيش شكك مفتوحة" text="لما تبيع أو تسلّم على الحساب، اسم العميل والمبلغ يتحفظوا هنا. اللي سدّد خلاص بيتحول لقسم «مسددين» تحت." action={<button type="button" className="button button-primary" onClick={onNewDebt}><Plus size={16} /> دين جديد</button>} />}
    {settledRows.length > 0 && <details className="settled-block">
      <summary><span><strong>مسددين</strong><small>{arabicDigits(settledRows.length)} عميل سدّدوا لآخر قرش</small></span><span className="settled-badge">{arabicDigits(settledRows.length)}</span></summary>
      <div className="simple-list">{settledRows.map((row) => <button type="button" className="list-row debt-row" key={row.customer} onClick={() => setCustomer(row.customer)}>
        <div><strong>{row.customer}</strong><small>اتسدد {money(row.paidCents)} · {arabicDigits(row.count)} دين</small></div>
        <strong className="positive">مسدد</strong>
      </button>)}</div>
      <p className="muted-text">السجلات كلها موجودة؛ اضغط على العميل تشوف كشف حسابه كامل.</p>
    </details>}
  </div>;
}

function daysSince(date) {
  if (!date) return 0;
  const diff = new Date(`${today()}T12:00:00`) - new Date(`${date}T12:00:00`);
  return Math.max(0, Math.round(diff / 86400000));
}

function PendingRow({ transaction, wallets, onDeliver }) {
  const walletName = wallets.find((wallet) => wallet.id === transaction.walletId)?.name || 'محفظة غير نشطة';
  const age = daysSince(transaction.date);
  return <div className="list-row">
    <div>
      <strong>{transaction.counterparty || 'عميل بدون اسم'}</strong>
      <small>{walletName} · {transaction.date} {transaction.time}{age > 0 ? ` · مستني من ${age} يوم` : ' · النهاردة'}</small>
    </div>
    <div className="button-row">
      <strong>{formatMoney(transaction.amountCents)}</strong>
      <button className="button button-small button-primary" onClick={() => onDeliver(transaction)}><HandCoins size={14} /> تسليم</button>
    </div>
  </div>;
}

function InventoryBlock({ summary, selectedDate, onSave, busy }) {
  const [opening, setOpening] = useState(centsToInput(summary.openingCents));
  const [instant, setInstant] = useState(centsToInput(summary.instantCents));
  const [actual, setActual] = useState(summary.actualCents == null ? '' : centsToInput(summary.actualCents));
  useEffect(() => {
    setOpening(centsToInput(summary.openingCents));
    setInstant(centsToInput(summary.instantCents));
    setActual(summary.actualCents == null ? '' : centsToInput(summary.actualCents));
  }, [selectedDate, summary.openingCents, summary.instantCents, summary.actualCents]);
  const commit = (patch = {}) => onSave({
    openingCents: inputToCents(opening) ?? 0,
    instantCents: inputToCents(instant) ?? 0,
    actualCents: inputToCents(actual),
    ...patch,
  });
  const moneyInput = (value, setValue) => <input
    className="inventory-input" inputMode="decimal" placeholder="0.00" value={value}
    onChange={(event) => setValue(event.target.value)}
    onBlur={() => commit()}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } }}
  />;
  return <section className="closing-panel">
    <div className="closing-title"><Boxes size={20} /><div><h3>الجرد</h3><span>الدرج + المحافظ + الرصيد الفوري − المستحق للعملاء</span></div></div>
    <div className="simple-list inventory-list">
      <div className="list-row"><div><strong>رصيد الدرج أول اليوم</strong><small>عدّله لو الدرج بدأ بمبلغ مختلف</small></div>{moneyInput(opening, setOpening)}</div>
      <div className="list-row"><div><strong>حركة الدرج النهاردة</strong><small>{summary.rows.length} حركة كاش</small></div><strong className={summary.movementsCents < 0 ? 'negative' : 'positive'}>{summary.movementsCents > 0 ? '+' : ''}{formatMoney(summary.movementsCents)}</strong></div>
      <div className="list-row"><div><strong>الدرج المفروض</strong><small>أول اليوم + حركة النهاردة</small></div><strong>{formatMoney(summary.expectedDrawerCents)}</strong></div>
      <div className="list-row"><div><strong>إجمالي المحافظ</strong><small>أرصدة المحافظ النشطة</small></div><strong>{formatMoney(summary.walletsTotalCents)}</strong></div>
      <div className="list-row"><div><strong>الرصيد الفوري</strong><small>رصيد بره الدرج والمحافظ</small></div>{moneyInput(instant, setInstant)}</div>
      <div className="list-row"><div><strong>مستحق للعملاء المعلّقين</strong><small>تحويلات لسه ما اتسلمتش</small></div><strong className="negative">{formatMoney(summary.owedCents)}</strong></div>
      <div className="list-row inventory-net"><div><strong>الصافي</strong><small>الدرج + المحافظ + الفوري − المستحق</small></div><strong>{formatMoney(summary.netCents)}</strong></div>
      <div className="list-row"><div><strong>الجرد الفعلي</strong><small>اكتب اللي عدّيته في الدرج</small></div>{moneyInput(actual, setActual)}</div>
      <div className="list-row"><div><strong>الفرق</strong><small>{summary.varianceCents == null ? 'اكتب الجرد الفعلي' : summary.varianceCents === 0 ? 'مظبوط' : summary.varianceCents < 0 ? 'عجز في الدرج' : 'زيادة في الدرج'}</small></div>{summary.varianceCents == null ? <span className="muted-text">—</span> : <Variance value={summary.varianceCents} />}</div>
    </div>
    {summary.rows.length > 0 && <div className="inventory-movements">
      <div className="section-heading"><div><span className="section-kicker">تفصيل الحركة</span><h3>حركات الدرج النهاردة</h3></div>{busy && <small className="muted-text">جارٍ الحفظ…</small>}</div>
      <div className="simple-list">{summary.rows.map((row) => <div className="list-row" key={row.id}><div><strong>{row.label}</strong></div><strong className={row.amountCents < 0 ? 'negative' : 'positive'}>{row.amountCents > 0 ? '+' : ''}{formatMoney(row.amountCents)}</strong></div>)}</div>
    </div>}
  </section>;
}

function SummaryCard({ title, value, icon: Icon, tone, caption }) {
  return <div className="summary-card"><div className={`summary-icon tone-${tone}`}><Icon size={20} /></div><span>{title}</span><strong>{value}</strong><small>{caption}</small></div>;
}

function WalletBalanceCard({ wallet, balance, onOpen }) {
  const tone = wallet.color || '#0f766e';
  const openProps = onOpen ? {
    role: 'button',
    tabIndex: 0,
    title: 'تفاصيل المحفظة',
    onClick: onOpen,
    onKeyDown: (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onOpen();
      }
    },
  } : {};
  return <div className={`wallet-balance-card ${onOpen ? 'wallet-openable' : ''}`} style={{ '--wallet-color': tone }} {...openProps}><div className="wallet-card-head"><span className="wallet-color-dot" /><span>{wallet.kind || 'محفظة إلكترونية'}</span><Wallet size={19} /></div><h3>{wallet.name}</h3><span className="wallet-number" dir="ltr">{wallet.number || '—'}</span><strong className={balance != null && balance < 0 ? 'negative' : ''}>{balance == null ? '—' : formatMoney(balance)}</strong>{balance == null && <span className="wallet-number">قبل تاريخ بداية الرصيد: {wallet.startDate}</span>}</div>;
}

function WalletsPage({ wallets, data, selectedDate, busy, balanceForWallet, onAdd, onOpen, onEdit, onTogglePin, onArchive, onDelete }) {
  const [query, setQuery] = useState('');
  const [listFilter, setListFilter] = useState('all');
  const pinnedIds = wallets.filter((wallet) => wallet.pinned === true).map((wallet) => wallet.id);

  const normalizedQuery = query.trim();
  const matchingWallets = filterAndSortWallets(wallets, normalizedQuery, listFilter, pinnedIds);
  const active = matchingWallets.filter((wallet) => !wallet.archivedAt);
  const archived = matchingWallets.filter((wallet) => wallet.archivedAt);

  return <div className="stack-lg">
    <div className="section-heading"><div><span className="section-kicker">إدارة الحسابات</span><h2>محافظك الإلكترونية</h2></div><button className="button button-primary" onClick={onAdd}><Plus size={18} /> إضافة محفظة</button></div>
    <div className="filter-bar wallet-filter-bar">
      <label className="search-field"><Search size={17} /><input placeholder="ابحث باسم المحفظة أو رقمها" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <label className="select-field"><Filter size={16} /><select value={listFilter} onChange={(event) => setListFilter(event.target.value)}><option value="all">كل المحافظ</option><option value="active">النشطة</option><option value="pinned">المثبتة</option><option value="archived">المؤرشفة</option></select></label>
    </div>
    <small className="muted-text">تثبيت المحافظ محفوظ في حسابك ومتزامن بين أجهزتك.</small>
    {active.length ? <div className="wallet-grid">{active.map((wallet) => {
      const dayIn = data.transactions.filter((tx) => !tx.deletedAt && tx.date === selectedDate && (tx.walletId === wallet.id && tx.type === 'in' || tx.toWalletId === wallet.id)).reduce((sum, tx) => sum + tx.amountCents, 0);
      const monthOut = data.transactions.filter((tx) => !tx.deletedAt && tx.date.startsWith(selectedDate.slice(0, 7)) && (tx.walletId === wallet.id && tx.type === 'out' || tx.fromWalletId === wallet.id)).reduce((sum, tx) => sum + tx.amountCents, 0);
      return <div className="wallet-manage-card" key={wallet.id}>
        <WalletBalanceCard wallet={wallet} balance={balanceForWallet(wallet)} onOpen={() => onOpen(wallet.id)} />
        <div className="limit-list">
          {wallet.dailyLimitCents != null && <LimitLine label="حد الداخل اليومي" used={dayIn} limit={wallet.dailyLimitCents} />}
          {wallet.monthlyLimitCents != null && <LimitLine label="حد الخارج الشهري" used={monthOut} limit={wallet.monthlyLimitCents} />}
          {wallet.dailyLimitCents == null && wallet.monthlyLimitCents == null && <span className="muted-text">لا توجد حدود تنبيه محددة</span>}
        </div>
        <div className="card-actions"><button className="button button-quiet" onClick={() => onOpen(wallet.id)}><PiggyBank size={15} /> تفاصيل</button><button disabled={busy} className="button button-quiet" onClick={() => onTogglePin(wallet)} aria-label={pinnedIds.includes(wallet.id) ? 'إلغاء تثبيت المحفظة' : 'تثبيت المحفظة'}><Star size={15} fill={pinnedIds.includes(wallet.id) ? 'currentColor' : 'none'} />{pinnedIds.includes(wallet.id) ? 'مثبتة' : 'تثبيت'}</button><button className="button button-quiet" onClick={() => onEdit(wallet)}>تعديل</button><button className="button button-quiet" onClick={() => onArchive(wallet)}><Archive size={15} /> أرشفة</button><button className="icon-button danger-icon" title="نقل إلى سلة المحذوفات" onClick={() => window.confirm('سيتم إخفاء المحفظة ويمكن استرجاعها من السلة. متابعة؟') && onDelete(wallet)}><Trash2 size={17} /></button></div>
      </div>;
    })}</div> : wallets.length === 0 && listFilter === 'all' && !normalizedQuery ? <EmptyState title="لا توجد محافظ نشطة" text="أضف محفظة أو أعد تفعيل محفظة مؤرشفة." action={<button className="button button-primary" onClick={onAdd}><Plus size={17} /> إضافة محفظة</button>} /> : null}
    {archived.length > 0 && <section><div className="section-heading"><div><h2>المحافظ المؤرشفة</h2></div></div><div className="simple-list">{archived.map((wallet) => <div className="list-row" key={wallet.id}><div><strong>{wallet.name}</strong><small>{wallet.number || 'بدون رقم'}</small></div><div className="button-row"><button disabled={busy} className="button button-quiet" onClick={() => onTogglePin(wallet)} aria-label={pinnedIds.includes(wallet.id) ? 'إلغاء تثبيت المحفظة' : 'تثبيت المحفظة'}><Star size={15} fill={pinnedIds.includes(wallet.id) ? 'currentColor' : 'none'} /></button><button className="button button-outline" onClick={() => onArchive(wallet)}>إلغاء الأرشفة</button></div></div>)}</div></section>}
    {matchingWallets.length === 0 && (wallets.length > 0 || normalizedQuery || listFilter !== 'all') && <EmptyState title="لا توجد محافظ مطابقة" text="غيّر البحث أو الفلتر لعرض محافظ أخرى." />}
  </div>;
}

function WalletDetailPage({ wallet, transactions, selectedDate, balance, day, onBack, onDeliver, onUndoDelivery }) {
  const money = (cents) => formatMoney(cents);
  const [query, setQuery] = useState('');
  const [period, setPeriod] = useState(PERIOD.day);
  const detail = walletDetail({ walletId: wallet.id, transactions, date: selectedDate, period });
  const client = walletClientSummary({ walletId: wallet.id, transactions });
  const pending = client.pending;
  const delivered = client.received;
  const currentBalance = day ? day.expectedBalanceCents : balance;
  const needle = query.trim().toLocaleLowerCase('ar');
  const movements = detail.movements.filter((transaction) => !needle
    || `${transaction.counterparty || ''} ${transaction.note || ''}`.toLocaleLowerCase('ar').includes(needle));
  return <div className="stack-lg wallet-page">
    <div className="section-heading">
      <div><span className="section-kicker">حساب واحد بالتفصيل</span><h2>{wallet.name}</h2></div>
      <button className="button button-outline" onClick={onBack}><ArrowRight size={16} /> كل المحافظ</button>
    </div>

    <section className="wallet-hero" style={{ '--wallet-color': wallet.color || '#0f766e' }}>
      <div className="wallet-hero-copy">
        <span className="wallet-hero-kind">{wallet.kind || 'محفظة إلكترونية'}</span>
        <strong>{wallet.name}</strong>
        <small dir="ltr">{wallet.number || '—'}</small>
      </div>
      <div className="wallet-hero-balance">
        <span>الرصيد الحالي</span>
        <strong className={currentBalance != null && currentBalance < 0 ? 'negative' : ''}>{currentBalance == null ? '—' : money(currentBalance)}</strong>
        {currentBalance == null && <small>قبل تاريخ البداية: {wallet.startDate}</small>}
      </div>
    </section>

    <section>
      <div className="section-heading">
        <div><span className="section-kicker">منتظرينك</span><h3>لسه ما استلموش</h3><small className="muted-text">{arabicDigits(pending.length)} تحويل · {money(detail.pendingCents)}</small></div>
      </div>
      {pending.length ? <div className="simple-list">{pending.map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>{transaction.date} {transaction.time}</small></div>
        <div className="button-row"><strong>{money(transaction.amountCents)}</strong><button type="button" className="button button-small button-primary" onClick={() => onDeliver(transaction)}><HandCoins size={14} /> تسليم</button></div>
      </div>)}</div> : <p className="muted-text">مفيش تحويلات لسه ما اتسلمتش على المحفظة دي.</p>}
    </section>

    <section>
      <div className="section-heading">
        <div><span className="section-kicker">خلصوا</span><h3>اتسلّموا</h3><small className="muted-text">{arabicDigits(delivered.length)} تحويل · {money(client.deliveredCents)}</small></div>
      </div>
      {delivered.length ? <div className="simple-list">{delivered.slice(0, 30).map((transaction) => <div className="list-row" key={transaction.id}>
        <div><strong>{transaction.counterparty || 'عميل بدون اسم'}</strong><small>استلم {money(handedCentsOf(transaction))} · {transaction.deliveredDate} {transaction.deliveredTime || ''} · ربح {money(transaction.profitCents || 0)}</small></div>
        <div className="button-row"><strong>{money(transaction.amountCents)}</strong><button type="button" className="button button-small button-quiet" onClick={() => onUndoDelivery(transaction)}><Undo2 size={14} /> تراجع</button></div>
      </div>)}</div> : <p className="muted-text">مفيش تحويلات اتسلمت من المحفظة دي.</p>}
      {delivered.length > 30 && <p className="muted-text">معروض آخر ٣٠ تسليم؛ الباقي في سجل الحركة تحت.</p>}
    </section>

    <section>
      <div className="section-heading"><div><span className="section-kicker">أرقام المحفظة</span><h3>الفترة</h3></div></div>
      <div className="segmented period-filter" role="tablist" aria-label="فترة أرقام المحفظة">
        {[['day', 'النهارده'], ['week', 'الأسبوع'], ['month', 'الشهر']].map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={period === id} className={period === id ? 'segmented-active' : ''} onClick={() => setPeriod(id)}>{label}</button>)}
      </div>
      <div className="mini-grid wallet-numbers">
        <div className="mini-card mini-card-static"><span>دخل</span><strong className="positive">{money(detail.incomingCents)}</strong></div>
        <div className="mini-card mini-card-static"><span>خرج</span><strong className="negative">{money(detail.outgoingCents)}</strong></div>
        <div className="mini-card mini-card-static"><span>اتسلّم</span><strong>{arabicDigits(detail.deliveredCount)} · {money(detail.deliveredCents)}</strong></div>
        <div className="mini-card mini-card-static"><span>لسه ما استلموش</span><strong>{arabicDigits(detail.pendingCount)} · {money(detail.pendingCents)}</strong></div>
        <div className="mini-card mini-card-static"><span>المكسب</span><strong className="positive">{money(detail.profitCents)}</strong></div>
      </div>
    </section>

    <section>
      <div className="section-heading"><div><span className="section-kicker">السجل الكامل</span><h3>كل الحركة</h3></div><small className="muted-text">{arabicDigits(movements.length)} حركة</small></div>
      <label className="search-field"><Search size={17} /><input placeholder="ابحث بالاسم أو الملاحظة" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      {movements.length ? <div className="simple-list">{movements.map((transaction) => {
        const delta = signedWalletDelta(transaction, wallet.id);
        return <div className="list-row" key={transaction.id}>
          <div><strong>{transaction.counterparty || movementLabel(transaction, wallet.id)}</strong><small>{movementLabel(transaction, wallet.id)} · {transaction.date} {transaction.time}</small></div>
          <strong className={delta < 0 ? 'negative' : 'positive'}>{delta < 0 ? '−' : '+'}{money(Math.abs(delta))}</strong>
        </div>;
      })}</div> : <p className="muted-text">مفيش حركات مطابقة للبحث.</p>}
    </section>
  </div>;
}

function LimitLine({ label, used, limit }) {
  const percent = limit > 0 ? Math.min(100, used / limit * 100) : 0;
  return <div className="limit-line"><div><span>{label}</span><strong className={used > limit ? 'negative' : ''}>{formatMoney(used)} / {formatMoney(limit)}</strong></div><div className="progress-track"><span className={used > limit ? 'progress-danger' : ''} style={{ width: `${percent}%` }} /></div>{used > limit && <small className="warning-text">تم تجاوز الحد المحدد</small>}</div>;
}

function TransactionsPage({ transactions, wallets, search, setSearch, walletFilter, setWalletFilter, dateFilter, setDateFilter, onAdd, onEdit, onDelete, onOpenWallet }) {
  const filtered = transactions.filter((tx) => {
    const needle = search.toLocaleLowerCase('ar');
    const matchesText = !needle || `${tx.counterparty || ''} ${tx.note || ''}`.toLocaleLowerCase('ar').includes(needle);
    const matchesWallet = !walletFilter || tx.walletId === walletFilter || tx.fromWalletId === walletFilter || tx.toWalletId === walletFilter;
    return matchesText && matchesWallet && (!dateFilter || tx.date === dateFilter);
  });
  return <div className="stack-lg">
    <div className="section-heading"><div><span className="section-kicker">دفتر الحركات</span><h2>كل العمليات</h2></div><div className="button-row"><button className="button button-in" onClick={() => onAdd('in')}><ArrowDownLeft size={17} /> داخل</button><button className="button button-out" onClick={() => onAdd('out')}><ArrowUpRight size={17} /> خارج</button><button className="button button-outline" onClick={() => onAdd('transfer')}><ArrowLeftRight size={17} /> تحويل</button></div></div>
    <div className="filter-bar"><label className="search-field"><Search size={17} /><input placeholder="ابحث بالاسم أو الملاحظة" value={search} onChange={(event) => setSearch(event.target.value)} /></label><label className="select-field"><Filter size={16} /><select value={walletFilter} onChange={(event) => setWalletFilter(event.target.value)}><option value="">كل المحافظ</option>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></label><input className="plain-date" type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} /><button className="button button-quiet" onClick={() => { setSearch(''); setWalletFilter(''); setDateFilter(''); }}>مسح الفلاتر</button></div>
    <TransactionList transactions={filtered} wallets={wallets} onEdit={onEdit} onDelete={onDelete} showActions tableMode />
  </div>;
}

function TransactionList({ transactions, wallets, onEdit, onDelete, showActions = false, tableMode = false, onOpenWallet }) {
  if (!transactions.length) return <EmptyState title="لا توجد عمليات بعد" text="ستظهر هنا كل الحركات المسجلة." />;
  const walletName = (id) => wallets.find((wallet) => wallet.id === id)?.name || 'محفظة محذوفة أو مؤرشفة';
  return <div className={`transaction-list ${tableMode ? 'transaction-list-table' : ''}`}>
    {tableMode && <div className="transaction-table-head"><span aria-hidden="true" /><span>العملية</span><span>المحفظة</span><span>المبلغ والتاريخ</span><span>{showActions ? 'إجراءات' : ''}</span></div>}
    {transactions.map((tx) => {
    const transfer = tx.type === 'transfer';
    const incoming = tx.type === 'in';
    const walletDescription = transfer
      ? `${walletName(tx.fromWalletId)} ← ${walletName(tx.toWalletId)}`
      : walletName(tx.walletId);
    return <article className="transaction-row" key={tx.id}>
      <div className={`transaction-type-icon ${transfer ? 'type-transfer' : incoming ? 'type-in' : 'type-out'}`}>{transfer ? <ArrowLeftRight size={18} /> : incoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}</div>
      <div className="transaction-main"><strong>{transfer ? 'تحويل بين محافظي' : tx.counterparty || (incoming ? 'مبلغ داخل' : 'مصروف أو تحويل')}</strong><span>{transfer ? 'تحويل داخلي' : incoming ? 'داخل' : 'خارج'}{isClientReceive(tx) ? ` · ${clientStatusLabel(tx)}` : isClientSend(tx) ? ' · تحويل لعميل' : ''}{tx.note ? ` • ${tx.note}` : ''}</span></div>
      {transfer || !onOpenWallet
        ? <div className="transaction-wallet">{walletDescription}</div>
        : <div className="transaction-wallet"><button type="button" className="wallet-link" onClick={() => onOpenWallet(tx.walletId)}>{walletName(tx.walletId)}</button></div>}
      <div className="transaction-meta"><strong className={transfer ? '' : incoming ? 'positive' : 'negative'}>{incoming ? '+' : transfer ? '' : '−'}{formatMoney(tx.amountCents)}</strong><small>{formatDay(tx.date)} · {formatTime(tx.time)}</small></div>
      {showActions && <div className="row-actions"><button className="icon-button" title="تعديل" onClick={() => onEdit(tx)}><Settings size={16} /></button><button className="icon-button danger-icon" title="إخفاء العملية" onClick={() => window.confirm('سيتم إخفاء العملية وإعادة احتساب الرصيد. متابعة؟') && onDelete(tx)}><Trash2 size={16} /></button></div>}
    </article>;
  })}</div>;
}

function CardsPage({ cards, cardTransactions, balanceForCard, cardDay, selectedDate, onAdd, onEdit, onFeed, onCharge, onWithdraw, onEditWithdrawal, onDeleteWithdrawal, onOpening, onArchive, onDelete }) {
  const active = cards.filter((card) => !card.archivedAt);
  const archived = cards.filter((card) => card.archivedAt);
  const machineFor = (card) => {
    const totals = machineTotals({ cardTransactions, cardId: card.id });
    const periods = machineProfitPeriods({ cardTransactions, cardId: card.id, date: selectedDate });
    const day = cardDay(card);
    return { ...totals, ...periods, remainingCents: day ? day.expectedBalanceCents : null };
  };
  return <div className="stack-lg">
    <div className="section-heading"><div><span className="section-kicker">مكنة فوري</span><h2>فوري</h2></div><button className="button button-primary" onClick={onAdd}><Plus size={18} /> إضافة كارت أو مكنة</button></div>
    {active.length ? <div className="wallet-grid">{active.map((card) => {
      const machine = machineFor(card);
      return <div className="wallet-manage-card" key={card.id}>
      <div className="card-balance" style={{ '--wallet-color': card.color || '#7c3aed' }}><div><span>رصيد المكنة</span><Coins size={19} /></div><h3>{card.name}</h3><strong className={machine.remainingCents != null && machine.remainingCents < 0 ? 'negative' : ''}>{machine.remainingCents == null ? '—' : formatMoney(machine.remainingCents)}</strong>{machine.remainingCents == null && <span className="wallet-number">قبل تاريخ بداية الرصيد: {card.startDate}</span>}</div>
      <div className="machine-stats">
        <div><span>اتغذّت</span><strong className="positive">{formatMoney(machine.fedInCents)}</strong></div>
        <div><span>مدفوع</span><strong className="negative">{formatMoney(machine.paidOutCents)}</strong></div>
        <div><span>ربح النهاردة</span><strong>{formatMoney(machine.dayCents)}</strong></div>
        <div><span>ربح آخر ٧ أيام</span><strong>{formatMoney(machine.weekCents)}</strong></div>
        <div><span>ربح الشهر</span><strong>{formatMoney(machine.monthCents)}</strong></div>
        <div><span>عدد الشحن</span><strong>{machine.chargeCount}</strong></div>
      </div>
      <div className="card-actions card-actions-wrap"><button className="button button-primary" onClick={() => onFeed(card)}><RefreshCw size={16} /> تغذية</button><button className="button button-out" onClick={() => onCharge(card)}><Send size={16} /> شحن</button><button className="button button-quiet" onClick={() => onWithdraw(card)}><ArrowUpRight size={16} /> تسجيل سحب</button><button className="button button-quiet" onClick={() => onOpening(card)}>رصيد بداية اليوم</button><button className="button button-quiet" onClick={() => onEdit(card)}>تعديل</button><button className="button button-quiet" onClick={() => onArchive(card)}>أرشفة</button><button className="icon-button danger-icon" title="نقل للسلة" onClick={() => window.confirm('سيتم إخفاء الكارت ويمكن استرجاعه من السلة. متابعة؟') && onDelete(card)}><Trash2 size={17} /></button></div>
    </div>;
    })}</div> : <EmptyState title="لا توجد كروت" text="أضف كارتًا أو مكنة لتسجيل رصيدها وتغذيتها وشحنها." />}
    {archived.length > 0 && <section><div className="section-heading"><div><h2>الكروت المؤرشفة</h2></div></div><div className="simple-list">{archived.map((card) => <div className="list-row" key={card.id}><div><strong>{card.name}</strong><small>{card.number || 'بدون رقم'}</small></div><button className="button button-outline" onClick={() => onArchive(card)}>إلغاء الأرشفة</button></div>)}</div></section>}
    <div className="section-heading"><div><span className="section-kicker">سجل المكنة</span><h2>آخر حركات المكنات</h2></div></div>
    {cardTransactions.length ? <div className="transaction-list">{cardTransactions.slice().sort((left, right) => `${right.date}T${right.time || ''}`.localeCompare(`${left.date}T${left.time || ''}`)).map((tx) => {
      const feed = isMachineFeed(tx);
      const entryLabel = feed ? `تغذية ${FEED_SOURCE_LABELS[tx.source] || ''}`.trim() : `شحن${Number.isSafeInteger(tx.profitCents) ? ` · ربح ${formatMoney(tx.profitCents)}` : ''}`;
      const entryNote = tx.note && !entryLabel.includes(tx.note) ? ` • ${tx.note}` : '';
      return <article className="transaction-row" key={tx.id}>
        <div className={`transaction-type-icon ${feed ? 'type-in' : 'type-out'}`}>{feed ? <RefreshCw size={18} /> : <Send size={18} />}</div>
        <div className="transaction-main"><strong>{cards.find((card) => card.id === tx.cardId)?.name || 'كارت غير نشط'}</strong><span>{entryLabel}{entryNote}</span></div>
        <div className="transaction-meta"><strong className={feed ? 'positive' : 'negative'}>{feed ? '+' : '−'}{formatMoney(tx.amountCents)}</strong><small>{formatDay(tx.date)} · {formatTime(tx.time)}</small></div>
        <div className="row-actions"><button className="icon-button" title="تعديل الحركة" onClick={() => onEditWithdrawal(tx)}><Settings size={16} /></button><button className="icon-button danger-icon" title="إخفاء الحركة" onClick={() => onDeleteWithdrawal(tx)}><Trash2 size={16} /></button></div>
      </article>;
    })}</div> : <p className="muted-text">لم يتم تسجيل حركات على المكنة بعد.</p>}
  </div>;
}

function ClosingPage({ wallets, cards, data, selectedDate, setSelectedDate, walletDay, cardDay, onOpening, onClose }) {
  const walletTotals = wallets.reduce((total, wallet) => {
    const day = walletDay(wallet);
    if (!day) return total;
    return { opening: total.opening + day.openingBalanceCents, incoming: total.incoming + day.incomingCents, outgoing: total.outgoing + day.outgoingCents, expected: total.expected + day.expectedBalanceCents };
  }, { opening: 0, incoming: 0, outgoing: 0, expected: 0 });
  const cardTotals = cards.reduce((total, card) => {
    const day = cardDay(card);
    if (!day) return total;
    return { opening: total.opening + day.openingBalanceCents, fedIn: total.fedIn + (day.fedInCents || 0), withdrawn: total.withdrawn + day.withdrawnCents, expected: total.expected + day.expectedBalanceCents };
  }, { opening: 0, fedIn: 0, withdrawn: 0, expected: 0 });
  return <div className="stack-lg">
    <div className="section-heading"><div><span className="section-kicker">مراجعة الأرصدة</span><h2>تقفيل اليوم</h2></div><label className="date-picker"><CalendarDays size={17} /><input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label></div>
    <section className="closing-panel"><div className="closing-title"><Wallet size={20} /><div><h3>المحافظ الإلكترونية</h3><span>الداخل والخارج يشملان التحويلات بين المحافظ.</span></div></div>
      <div className="table-scroll"><table><thead><tr><th>المحفظة</th><th>أول اليوم</th><th>داخل</th><th>خارج</th><th>المفروض</th><th>الفعلي</th><th>الفرق</th><th></th></tr></thead><tbody>
        {wallets.map((wallet) => {
          const day = walletDay(wallet);
          if (!day) return <tr key={wallet.id}><td><strong>{wallet.name}</strong></td><td colSpan="7" className="muted-text">قبل تاريخ بداية الرصيد ({wallet.startDate})</td></tr>;
          const close = data.dailyClosings.find((item) => item.walletId === wallet.id && item.date === selectedDate);
          const actual = close?.actualBalanceCents;
          const variance = actual == null ? null : actual - day.expectedBalanceCents;
          return <tr key={wallet.id}><td data-label="المحفظة"><strong>{wallet.name}</strong></td><td data-label="أول اليوم">{formatMoney(day.openingBalanceCents)}</td><td data-label="داخل" className="positive">+{formatMoney(day.incomingCents)}</td><td data-label="خارج" className="negative">−{formatMoney(day.outgoingCents)}</td><td data-label="المفروض"><strong>{formatMoney(day.expectedBalanceCents)}</strong></td><td data-label="الفعلي">{actual == null ? '—' : formatMoney(actual)}</td><td data-label="الفرق">{variance == null ? <span className="muted-text">غير مقفول</span> : <Variance value={variance} />}</td><td data-label="إجراءات"><div className="table-actions"><button className="text-button" onClick={() => onOpening(wallet, 'wallet')}>بداية</button><button className="button button-small button-outline" onClick={() => onClose(wallet, 'wallet')}>{actual == null ? 'تقفيل' : 'تعديل الفعلي'}</button></div></td></tr>;
        })}
      </tbody><tfoot><tr><th data-label="المحافظ">الإجمالي</th><th data-label="أول اليوم">{formatMoney(walletTotals.opening)}</th><th data-label="داخل">{formatMoney(walletTotals.incoming)}</th><th data-label="خارج">{formatMoney(walletTotals.outgoing)}</th><th data-label="المفروض">{formatMoney(walletTotals.expected)}</th><th data-label="الفعلي والفرق" colSpan="3">—</th></tr></tfoot></table></div>
      {wallets.length === 0 && <EmptyState title="أضف محفظة للبدء" text="سيظهر ملخص المحافظ هنا." />}
    </section>
    <section className="closing-panel"><div className="closing-title"><Banknote size={20} /><div><h3>الكروت ومكنة فوري — حساب منفصل</h3><span>الشحن ينقص رصيد المكنة، والتغذية تزيده.</span></div></div>
      <div className="table-scroll"><table><thead><tr><th>الكارت</th><th>أول اليوم</th><th>تغذية</th><th>السحوبات</th><th>المفروض</th><th>الفعلي</th><th>الفرق</th><th></th></tr></thead><tbody>
        {cards.map((card) => {
          const day = cardDay(card);
          if (!day) return <tr key={card.id}><td><strong>{card.name}</strong></td><td colSpan="7" className="muted-text">قبل تاريخ بداية الرصيد ({card.startDate})</td></tr>;
          const close = data.cardClosings.find((item) => item.cardId === card.id && item.date === selectedDate);
          const variance = close ? close.actualBalanceCents - day.expectedBalanceCents : null;
          return <tr key={card.id}><td data-label="الكارت"><strong>{card.name}</strong></td><td data-label="أول اليوم">{formatMoney(day.openingBalanceCents)}</td><td data-label="تغذية" className="positive">{day.fedInCents ? `+${formatMoney(day.fedInCents)}` : '—'}</td><td data-label="السحوبات" className="negative">−{formatMoney(day.withdrawnCents)}</td><td data-label="المفروض"><strong>{formatMoney(day.expectedBalanceCents)}</strong></td><td data-label="الفعلي">{close ? formatMoney(close.actualBalanceCents) : '—'}</td><td data-label="الفرق">{variance == null ? <span className="muted-text">غير مقفول</span> : <Variance value={variance} />}</td><td data-label="إجراءات"><div className="table-actions"><button className="text-button" onClick={() => onOpening(card, 'card')}>بداية</button><button className="button button-small button-outline" onClick={() => onClose(card, 'card')}>{close ? 'تعديل الفعلي' : 'تقفيل'}</button></div></td></tr>;
        })}
      </tbody><tfoot><tr><th data-label="الكروت">الإجمالي</th><th data-label="أول اليوم">{formatMoney(cardTotals.opening)}</th><th data-label="تغذية">{formatMoney(cardTotals.fedIn)}</th><th data-label="السحوبات">{formatMoney(cardTotals.withdrawn)}</th><th data-label="المفروض">{formatMoney(cardTotals.expected)}</th><th data-label="تنبيه" colSpan="3">مستقل عن المحافظ</th></tr></tfoot></table></div>
      {cards.length === 0 && <p className="muted-text">لا توجد كروت مضافة.</p>}
    </section>
  </div>;
}

function Variance({ value }) {
  if (value === 0) return <span className="variance-good"><Check size={14} /> مظبوط</span>;
  return <span className={value < 0 ? 'variance-short' : 'variance-over'}>{value < 0 ? 'عجز ' : 'زيادة '}{formatMoney(Math.abs(value))}</span>;
}

function ReportsPage({ transactions, wallets, cards, cardTransactions, search, setSearch, walletFilter, setWalletFilter, dateFilter, setDateFilter, onExcel, onYearlyExcel, onOpenWallet, debts = [], debtPayments = [], sales = [], drawerCents = null }) {
  const [reportMode, setReportMode] = useState('monthly');
  const [reportDay, setReportDay] = useState(today());
  const [year, setYear] = useState(today().slice(0, 4));
  const [month, setMonth] = useState(dateMonth(today()));
  const selectedTransactions = transactions.filter((tx) => tx.date.startsWith(month))
    .filter((tx) => (!search || `${tx.counterparty || ''} ${tx.note || ''}`.toLocaleLowerCase('ar').includes(search.toLocaleLowerCase('ar'))))
    .filter((tx) => !walletFilter || tx.walletId === walletFilter || tx.fromWalletId === walletFilter || tx.toWalletId === walletFilter)
    .filter((tx) => !dateFilter || tx.date === dateFilter);
  const selectedCardTransactions = cardTransactions.filter((tx) => tx.date.startsWith(month))
    .filter((tx) => (!search || `${tx.note || ''}`.toLocaleLowerCase('ar').includes(search.toLocaleLowerCase('ar'))))
    .filter((tx) => !dateFilter || tx.date === dateFilter);
  const summary = selectedTransactions.reduce((sum, tx) => {
    if (tx.type === 'in') sum.in += tx.amountCents;
    if (tx.type === 'out') sum.out += tx.amountCents;
    if (tx.type === 'transfer') sum.transfers += tx.amountCents;
    return sum;
  }, { in: 0, out: 0, transfers: 0 });
  const cardSpent = selectedCardTransactions.reduce((sum, tx) => (isMachineCharge(tx) ? sum + tx.amountCents : sum), 0);
  const daily = useMemo(() => dailyReport({
    date: reportDay, transactions, cardTransactions, wallets, cards, debts, debtPayments, sales, drawerCents,
  }), [reportDay, transactions, cardTransactions, wallets, cards, debts, debtPayments, sales, drawerCents]);
  const yearly = useMemo(() => yearlyReport({
    year, wallets, cards, transactions, cardTransactions, currentYear: today().slice(0, 4),
  }), [year, wallets, cards, transactions, cardTransactions]);
  return <div className="stack-lg report-print-area">
    <div className="section-heading no-print"><div><span className="section-kicker">ملخصات واضحة</span><h2>التقارير</h2></div><div className="button-row"><div className="segmented report-modes" role="tablist" aria-label="نوع التقرير"><button type="button" role="tab" aria-selected={reportMode === 'daily'} className={reportMode === 'daily' ? 'segmented-active' : ''} onClick={() => setReportMode('daily')}>تقرير يومي</button><button type="button" role="tab" aria-selected={reportMode === 'monthly'} className={reportMode === 'monthly' ? 'segmented-active' : ''} onClick={() => setReportMode('monthly')}>تقرير شهري</button><button type="button" role="tab" aria-selected={reportMode === 'yearly'} className={reportMode === 'yearly' ? 'segmented-active' : ''} onClick={() => setReportMode('yearly')}>تقرير سنوي</button></div><button className="button button-outline" onClick={() => { if (reportMode === 'monthly') onExcel(selectedTransactions, selectedCardTransactions); else if (reportMode === 'yearly') onYearlyExcel(yearly); }}><FileSpreadsheet size={17} /> تصدير Excel</button><button className="button button-primary" onClick={() => window.print()}><Download size={17} /> حفظ PDF / طباعة</button></div></div>
    {reportMode === 'daily' ? <>
      <div className="report-filters no-print"><label>اليوم<input type="date" value={reportDay} onChange={(event) => setReportDay(event.target.value)} /></label><span className="muted-text">التقرير بيطبع كل حاجة في اليوم ده؛ زرار «حفظ PDF» بينزل الملف بفهرس في الأول.</span></div>
      <DailyReportView report={daily} />
    </> : reportMode === 'monthly' ? <>
    <div className="report-heading"><h1>تقرير مصروفي</h1><p>تقرير شهر {month} · تم إنشاؤه {today()}</p></div>
    <div className="report-filters no-print"><label>الشهر<input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label><label className="search-field"><Search size={17} /><input placeholder="بحث بالاسم أو الملاحظة" value={search} onChange={(event) => setSearch(event.target.value)} /></label><label className="select-field"><Filter size={16} /><select value={walletFilter} onChange={(event) => setWalletFilter(event.target.value)}><option value="">كل المحافظ</option>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></label><label>يوم محدد<input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} /></label></div>
    <div className="summary-grid report-summary"><SummaryCard title="إجمالي الداخل الخارجي" value={formatMoney(summary.in)} icon={ArrowDownLeft} tone="green" caption="لا يشمل التحويلات الداخلية" /><SummaryCard title="إجمالي الخارج الخارجي" value={formatMoney(summary.out)} icon={ArrowUpRight} tone="red" caption="لا يشمل التحويلات الداخلية" /><SummaryCard title="تحويلات داخلية" value={formatMoney(summary.transfers)} icon={ArrowLeftRight} tone="teal" caption="مستبعدة من إجمالي التدفق" /><SummaryCard title="سحوبات الكروت" value={formatMoney(cardSpent)} icon={Banknote} tone="purple" caption={`${cards.length} كارت`} /></div>
    <div className="section-heading"><div><h2>تفاصيل العمليات</h2></div></div>
    <TransactionList transactions={selectedTransactions} wallets={wallets} tableMode onOpenWallet={onOpenWallet} />
    <div className="section-heading"><div><h2>سحوبات الكروت</h2></div></div>
    {selectedCardTransactions.length ? <div className="transaction-list">{selectedCardTransactions.map((tx) => <article className="transaction-row" key={tx.id}><div className={`transaction-type-icon ${isMachineFeed(tx) ? 'type-in' : 'type-out'}`}>{isMachineFeed(tx) ? <RefreshCw size={18} /> : <ArrowUpRight size={18} />}</div><div className="transaction-main"><strong>{cards.find((card) => card.id === tx.cardId)?.name || 'كارت مؤرشف'}</strong><span>{isMachineFeed(tx) ? 'تغذية مكنة' : 'شحن مكنة'}{tx.note ? ` • ${tx.note}` : ''}</span></div><div className="transaction-meta"><strong className={isMachineFeed(tx) ? 'positive' : 'negative'}>{isMachineFeed(tx) ? '+' : '−'}{formatMoney(tx.amountCents)}</strong><small>{formatDay(tx.date)} · {formatTime(tx.time)}</small></div></article>)}</div> : <p className="muted-text">لا توجد حركات مكنة مطابقة للفلاتر.</p>}
    </> : <YearlyReport report={yearly} year={year} onYearChange={setYear} />}
  </div>;
}

function DailyReportView({ report }) {
  const money = (cents) => formatMoney(cents);
  const summaryRows = [
    ['دخل المحافظ', report.totals.incomingCents],
    ['خرج من المحافظ', report.totals.outgoingCents],
    ['اتسلّم للعملاء', report.totals.deliveredCents],
    ['لسه ما استلموش', report.totals.pendingCents],
    ['المكسب من التسليم', report.totals.deliveryProfitCents],
    ['المكسب من فوري', report.totals.machineProfitCents],
    ['المكسب من التحويلات', report.totals.sendProfitCents],
    ['المبيعات', report.totals.salesCents],
    ['سداد شكك', report.totals.paymentsCents],
  ];
  return <div className="daily-report">
    <div className="report-heading">
      <h1>تقرير يوم {report.date}</h1>
      <p>كل عمليات اليوم بالتفصيل · {arabicDigits(report.totals.operationCount)} حركة · اتنشأ {today()}</p>
    </div>

    <section className="report-index">
      <h2>فهرس التقرير</h2>
      <p className="muted-text">العنوان وكل اللي تحته في الملف.</p>
      <ol>
        <li><span>ملخص اليوم</span><small>{`مكسب اليوم ${money(report.totals.profitCents)}${report.totals.drawerCents == null ? '' : ` · الدرج المفروض ${money(report.totals.drawerCents)}`}`}</small></li>
        {report.index.map((entry) => <li key={entry.id}><span>{entry.title}</span><small>{`${entry.note} · ${indexLine(entry, formatMoney)}`}</small></li>)}
      </ol>
    </section>

    <section className="report-section">
      <h2>ملخص اليوم</h2>
      <div className="summary-grid report-summary">
        <SummaryCard title="المكسب" value={money(report.totals.profitCents)} icon={BadgeDollarSign} tone="teal" caption="التسليم + فوري + تحويلات" />
        <SummaryCard title="اتسلّم للعملاء" value={money(report.totals.deliveredCents)} icon={HandCoins} tone="green" caption={`${arabicDigits(report.totals.deliveredCount)} تسليم · كاش خرج من الدرج`} />
        <SummaryCard title="لسه ما استلموش" value={money(report.totals.pendingCents)} icon={CircleAlert} tone="amber" caption={`${arabicDigits(report.totals.pendingCount)} تحويل · حالة حالية`} />
        <SummaryCard title="الدرج المفروض" value={report.totals.drawerCents == null ? '—' : money(report.totals.drawerCents)} icon={Coins} tone="purple" caption="آخر اليوم" />
      </div>
      <table className="report-table report-summary-table">
        <thead><tr><th>البيان</th><th className="report-amount">المبلغ</th></tr></thead>
        <tbody>{summaryRows.map(([label, cents]) => <tr key={label}><td>{label}</td><td className="report-amount">{money(cents)}</td></tr>)}</tbody>
      </table>
    </section>

    {report.sections.map((section) => <section className="report-section" key={section.id}>
      <h2>{section.title}</h2>
      <p className="muted-text">{section.note} · {indexLine(section, formatMoney)}</p>
      {section.rows.length ? <table className="report-table">
        <thead><tr>{REPORT_COLUMNS.map((column) => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>{section.rows.map((row, index) => <tr key={`${section.id}-${index}`}>
          <td>{row.name}</td>
          <td>{row.detail}</td>
          <td>{row.wallet}</td>
          <td className="report-amount">{money(row.amountCents)}</td>
          <td>{row.time}</td>
        </tr>)}</tbody>
        <tfoot><tr><th colSpan={3}>إجمالي {section.title}</th><th className="report-amount">{money(section.totalCents)}</th><th>{arabicDigits(section.count)} حركة</th></tr></tfoot>
      </table> : <p className="muted-text">—</p>}
    </section>)}
  </div>;
}

function YearlyTable({ title, note, columns, rows, footer, empty }) {
  return <section className="closing-panel">
    <div className="closing-title"><div><h3>{title}</h3><span>{note}</span></div></div>
    {rows.length ? <div className="table-scroll"><table><thead><tr>{columns.map((column) => <th key={column.label}>{column.label}</th>)}</tr></thead><tbody>
      {rows.map((row, rowIndex) => <tr key={`${title}-${rowIndex}`}>{row.map((cell, cellIndex) => <td key={`${title}-${rowIndex}-${cellIndex}`} data-label={columns[cellIndex]?.label}>{cell}</td>)}</tr>)}
    </tbody>{footer && <tfoot><tr>{footer.map((cell, index) => <th key={`${title}-total-${index}`} data-label={columns[index]?.label}>{cell}</th>)}</tr></tfoot>}</table></div> : <p className="muted-text yearly-empty">{empty}</p>}
  </section>;
}

function YearlyReport({ report, year, onYearChange }) {
  const { client, machine } = report;
  const walletColumns = [{ label: 'المحفظة' }, { label: 'عدد التسليمات' }, { label: 'المسلَّم' }, { label: 'الربح' }];
  const walletRows = client.rows.map((row) => [
    <strong>{row.name}</strong>,
    `${row.count}`,
    formatMoney(row.handedCents),
    <span className={row.profitCents < 0 ? 'negative' : 'positive'}>{formatMoney(row.profitCents)}</span>,
  ]);
  const walletFooter = ['الإجمالي', `${client.totals.count}`, formatMoney(client.totals.handedCents), formatMoney(client.totals.profitCents)];
  const monthColumns = [
    { label: 'الشهر' }, { label: 'تسليمات' }, { label: 'المسلَّم' }, { label: 'ربح التسليمات' },
    { label: 'شحنات المكنة' }, { label: 'مبلغ الشحن' }, { label: 'ربح المكنة' },
  ];
  const monthRows = AR_MONTHS.map((label, index) => {
    const clientMonth = client.totals.months[index];
    const machineMonth = machine.totals.months[index];
    return [
      label,
      `${clientMonth.count}`,
      formatMoney(clientMonth.handedCents),
      formatMoney(clientMonth.profitCents),
      `${machineMonth.count}`,
      formatMoney(machineMonth.amountCents),
      formatMoney(machineMonth.profitCents),
    ];
  });
  const monthFooter = [
    'الإجمالي',
    `${client.totals.count}`,
    formatMoney(client.totals.handedCents),
    formatMoney(client.totals.profitCents),
    `${machine.totals.count}`,
    formatMoney(machine.totals.amountCents),
    formatMoney(machine.totals.profitCents),
  ];
  const walletMonthColumns = [{ label: 'المحفظة' }, { label: 'الشهر' }, { label: 'عدد التسليمات' }, { label: 'المسلَّم' }, { label: 'الربح' }];
  const walletMonthRows = client.walletMonths.map((row) => [
    row.wallet,
    row.label,
    `${row.count}`,
    formatMoney(row.handedCents),
    formatMoney(row.profitCents),
  ]);
  const machineColumns = [{ label: 'المكنة' }, { label: 'عدد الشحنات' }, { label: 'مبلغ الشحن' }, { label: 'الربح' }];
  const machineRows = machine.rows.map((row) => [
    <strong>{row.name}</strong>,
    `${row.count}`,
    formatMoney(row.amountCents),
    <span className={row.profitCents < 0 ? 'negative' : 'positive'}>{formatMoney(row.profitCents)}</span>,
  ]);
  const machineFooter = ['الإجمالي', `${machine.totals.count}`, formatMoney(machine.totals.amountCents), formatMoney(machine.totals.profitCents)];
  return <>
    <div className="report-heading"><h1>تقرير مصروفي — سنة {year}</h1><p>التسليمات بتاريخ التسليم · الشحنات بتاريخ الشحنة · تم إنشاؤه {today()}</p></div>
    <div className="report-filters no-print">
      <label>السنة<select value={year} onChange={(event) => onYearChange(event.target.value)}>{report.years.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
      <small className="muted-text">التسليم محسوب في سنة تاريخ التسليم، مش سنة التحويل. الشهور اللي مافيهاش حركة مش ظاهرة في التفصيل.</small>
    </div>
    <div className="summary-grid report-summary">
      <SummaryCard title="عدد التسليمات" value={`${client.totals.count}`} icon={HandCoins} tone="teal" caption={`سنة ${year} · كل المحافظ`} />
      <SummaryCard title="إجمالي المسلَّم" value={formatMoney(client.totals.handedCents)} icon={ArrowUpRight} tone="red" caption={`ربحه ${formatMoney(client.totals.profitCents)}`} />
      <SummaryCard title="إجمالي الربح" value={formatMoney(report.totalProfitCents)} icon={BadgeDollarSign} tone="purple" caption={`تسليمات ${formatMoney(client.totals.profitCents)} + مكنة ${formatMoney(machine.totals.profitCents)}`} />
      <SummaryCard title="شحنات مكنة فوري" value={`${machine.totals.count}`} icon={Banknote} tone="green" caption={`${formatMoney(machine.totals.amountCents)} شحن · ربح ${formatMoney(machine.totals.profitCents)}`} />
    </div>
    <YearlyTable title="التسليمات لكل محفظة" note={`عدد التسليمات والمبلغ المسلَّم والربح في سنة ${year}`} columns={walletColumns} rows={walletRows} footer={walletFooter} empty={`مفيش تسليمات مسجّلة في سنة ${year}.`} />
    <YearlyTable title="الشهور" note="تسليمات العملاء وربحها + شحنات مكنة فوري وربحها، شهر بشهر" columns={monthColumns} rows={monthRows} footer={monthFooter} empty="مفيش حركة في السنة دي." />
    <YearlyTable title="كل محفظة شهر بشهر" note="الشهور اللي فيها تسليمات بس" columns={walletMonthColumns} rows={walletMonthRows} empty={`مفيش تفصيل شهري لسنة ${year}.`} />
    <YearlyTable title="مكنة فوري" note="الشحنات بس؛ التغذية مش شحن" columns={machineColumns} rows={machineRows} footer={machineFooter} empty="مفيش شحنات مكنة في السنة دي." />
  </>;
}

function TrashPage({ data, wallets, onRestore, onRestoreArchived, onRestoreAllArchived }) {
  const collections = [
    ['wallets', 'المحافظ', data.wallets], ['transactions', 'العمليات', data.transactions],
    ['cards', 'الكروت', data.cards], ['cardTransactions', 'سحوبات الكروت', data.cardTransactions],
    ['dailyClosings', 'المبيعات والشكك والتقفيل', data.dailyClosings],
  ];
  const deleted = collections.flatMap(([collectionName, title, records]) => records.filter((record) => record.deletedAt).map((record) => ({ collectionName, title, record })));
  const archived = collections.flatMap(([collectionName, title, records]) => records
    .filter((record) => record.archivedAt && !record.deletedAt)
    .map((record) => ({ collectionName, title, record })));
  const archivedLabel = (record) => record.item || record.counterparty || record.customer || record.note || record.name || record.walletId || record.id;
  const auditLogs = [...data.auditLogs].sort((a, b) => timestampMillis(b.changedAt) - timestampMillis(a.changedAt));
  const collectionTitles = { wallets: 'محفظة', transactions: 'عملية', cards: 'كارت', cardTransactions: 'سحب كارت', dailyClosings: 'تقفيل محفظة', cardClosings: 'تقفيل كارت', walletOpenings: 'رصيد بداية محفظة', cardOpenings: 'رصيد بداية كارت' };
  return <div className="stack-lg"><div className="section-heading"><div><span className="section-kicker">استرجاع آمن</span><h2>سلة المحذوفات</h2></div></div>
    {deleted.length ? <div className="simple-list">{deleted.map(({ collectionName, title, record }) => <div className="list-row" key={`${collectionName}-${record.id}`}><div><strong>{record.name || record.counterparty || record.note || title}</strong><small>{title} {record.date ? `• ${formatDay(record.date)}` : ''} {record.amountCents ? `• ${formatMoney(record.amountCents)}` : ''}</small></div><button className="button button-outline" onClick={() => onRestore(collectionName, record)}>استرجاع</button></div>)}</div> : <EmptyState title="السلة فارغة" text="العمليات المخفية ستظهر هنا ويمكن استرجاعها." />}
    <section>
      <div className="section-heading"><div><span className="section-kicker">من تصفير بيانات التجربة</span><h2>الأرشيف</h2><small className="muted-text">{arabicDigits(archived.length)} سجل مؤرشف</small></div>
        {archived.length > 0 && <button type="button" className="button button-outline" onClick={onRestoreAllArchived}><Undo2 size={16} /> استرجاع الكل</button>}
      </div>
      {archived.length ? <div className="simple-list">{archived.slice(0, 200).map(({ collectionName, title, record }) => <div className="list-row" key={`archived-${collectionName}-${record.id}`}>
        <div><strong>{archivedLabel(record)}</strong><small>{title}{record.date ? ` • ${formatDay(record.date)}` : ''}{record.amountCents ? ` • ${formatMoney(record.amountCents)}` : ''}</small></div>
        <button className="button button-outline" onClick={() => onRestoreArchived(collectionName, record)}>استرجاع</button>
      </div>)}</div> : <p className="muted-text">مفيش حاجة مؤرشفة. لما تعمل «تصفير بيانات التجربة» كل الحركات بتتحول هنا.</p>}
    </section>
    <section><div className="section-heading"><div><span className="section-kicker">سجل تدقيق إضافي</span><h2>سجل التعديلات</h2></div></div>
      {auditLogs.length ? <div className="audit-list">{auditLogs.slice(0, 100).map((entry) => <details className="audit-entry" key={entry.id}><summary><span><strong>{entry.action === 'create' ? 'إضافة' : entry.action === 'restore' ? 'استرجاع' : 'تعديل'} {collectionTitles[entry.collectionName] || entry.collectionName}</strong><small>{formatTimestamp(entry.changedAt)} · الجهاز {entry.deviceId || 'غير معروف'}</small></span><code>{entry.recordId}</code></summary><div className="audit-values"><div><strong>قبل</strong><pre>{JSON.stringify(entry.oldValue, null, 2) ?? 'null'}</pre></div><div><strong>بعد</strong><pre>{JSON.stringify(entry.newValue, null, 2) ?? 'null'}</pre></div></div></details>)}</div> : <p className="muted-text">لا توجد تعديلات مسجلة بعد.</p>}
    </section>
  </div>;
}

function formatMoment(date) {
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${formatDay(iso)} · ${time}`;
}

function formatBackupMoment(millis) {
  if (!Number.isSafeInteger(millis)) return 'وقت غير متاح';
  return formatMoment(new Date(millis));
}

function timestampMillis(timestamp) {
  if (timestamp?.toMillis) return timestamp.toMillis();
  if (timestamp?.seconds) return timestamp.seconds * 1000;
  return 0;
}

function formatTimestamp(timestamp) {
  if (timestamp?.toDate) return formatMoment(timestamp.toDate());
  return 'وقت غير متاح';
}

function SettingsPage({ backup, lastBackupFile, darkMode, setDarkMode, onExport, onRestoreFile, user, onSignOut, onSetPin, hasPin, onLock, onOpenReset, demo = false }) {
  const [pin, setPinValue] = useState('');
  const [pinConfirmation, setPinConfirmation] = useState('');
  const [pinMessage, setPinMessage] = useState('');
  return <div className="stack-lg">
    <div className="section-heading"><div><span className="section-kicker">تفضيلات وحماية</span><h2>الإعدادات والنسخ الاحتياطي</h2></div></div>
    <section className="settings-card"><div className="settings-item"><div className="settings-icon"><Moon size={19} /></div><div><strong>الوضع الليلي</strong><small>تفضيل محفوظ على هذا الجهاز.</small></div><button className={`toggle ${darkMode ? 'toggle-on' : ''}`} aria-label="تبديل الوضع الليلي" onClick={() => setDarkMode(!darkMode)}><span /></button></div>
      <div className="settings-item"><div className="settings-icon"><LockKeyhole size={19} /></div><div><strong>قفل برقم سري</strong><small>{hasPin ? 'مفعّل على هذا الجهاز فقط.' : 'رقم سري محلي؛ لا يستبدل حماية حساب Google.'}</small></div></div>
      {!demo && <form className="pin-form" onSubmit={async (event) => { event.preventDefault(); try { if (pin !== pinConfirmation) throw new Error('الرقمان السريان غير متطابقين.'); await onSetPin(pin); setPinValue(''); setPinConfirmation(''); setPinMessage('تم تحديث قفل هذا الجهاز.'); } catch (error) { setPinMessage(error.message); } }}>        <input type="password" inputMode="numeric" minLength="4" maxLength="6" placeholder="رقم سري من 4 إلى 6 أرقام" value={pin} onChange={(event) => setPinValue(event.target.value)} />
        <input type="password" inputMode="numeric" minLength="4" maxLength="6" placeholder="تأكيد الرقم السري" value={pinConfirmation} onChange={(event) => setPinConfirmation(event.target.value)} />
        <button className="button button-outline">حفظ الرقم السري</button>{pinMessage && <small>{pinMessage}</small>}
      </form>}
      {demo && <p className="muted-text">قفل الرقم السري متاح في الحساب الحقيقي بس، لأن العرض التجريبي مالوش حساب.</p>}
      {!demo && hasPin && <button className="button button-outline" onClick={onLock}><LockKeyhole size={16} /> قفل التطبيق الآن</button>}
    </section>
    <section className="settings-card">
      <div className="section-heading"><div><span className="section-kicker">حماية بياناتك</span><h3>نسخة احتياطية</h3></div></div>
      <div className="settings-item backup-item">
        <div className="settings-icon"><Download size={19} /></div>
        <div><strong>{backupAgeLabel(backup)}</strong><small>{backup.lastBackupAtMillis ? formatBackupMoment(backup.lastBackupAtMillis) : 'مافيش نسخة محفوظة بعد'}</small></div>
        <button className="button button-primary" onClick={onExport}><Download size={16} /> نسخة احتياطية الآن</button>
      </div>
      <p className="warning-text">الملف ده هو النسخة الوحيدة اللي بتفضل موجودة لو حصل مشكلة في الحساب أو قاعدة البيانات. احتفظ بيه بره الجهاز.</p>
      {lastBackupFile && <p className="muted-text">آخر ملف نزل: {lastBackupFile} — في مجلد التنزيلات على الجهاز.</p>}
    </section>
    <section className="settings-card"><div className="section-heading"><div><h3>نسخ بيانات الحساب</h3></div></div><div className="button-row"><button className="button button-primary" onClick={onExport}><Download size={17} /> تصدير نسخة JSON</button><label className="button button-outline file-button"><Plus size={17} /> استرجاع لحساب فارغ<input type="file" accept="application/json,.json" onChange={(event) => { onRestoreFile(event.target.files?.[0]); event.target.value = ''; }} /></label></div><p className="warning-text">احتفظ بنسخة خارج الجهاز. الاسترجاع متاح للحساب الفارغ فقط لتجنب تكرار أو استبدال العمليات.</p></section>
    <section className="settings-card">
      <div className="section-heading"><div><span className="section-kicker">بداية جديدة</span><h3>بيانات التجربة</h3></div></div>
      <div className="settings-item">
        <div className="settings-icon"><Archive size={19} /></div>
        <div><strong>تصفير بيانات التجربة</strong><small>بينزّل نسخة احتياطية الأول، وبعدين يأرشف كل الحركات والمبيعات والشكك ويبدأ بأرصدة جديدة.</small></div>
        <button className="button button-outline" onClick={onOpenReset}>تصفير</button>
      </div>
      <p className="warning-text">مفيش حذف نهائي: كل حاجة بتتحول للأرشيف وتقدر ترجعها من «السلة والسجل».</p>
    </section>
    <section className="settings-card"><div className="settings-item"><div className="avatar">{(user.displayName || 'م').slice(0, 1)}</div><div><strong>{user.displayName}</strong><small>{demo ? 'بيانات وهمية — مفيش حساب حقيقي مربوط' : user.email}</small></div><button className="button button-quiet" onClick={onSignOut}><LogOut size={17} /> {demo ? 'خروج من العرض التجريبي' : 'تسجيل الخروج'}</button></div></section>
  </div>;
}

function Modal({ modal, wallets, cards, transactions = [], busy, onClose, onSave }) {
  const { type, record, initialType, clientMode, cardId, recordType, date = today(), initialBalanceCents, actualBalanceCents } = modal;
  const isWallet = type === 'wallet';
  const isCard = type === 'card';
  const isTransaction = type === 'transaction';
  const isSimpleReceipt = isTransaction && modal.simpleReceipt === true;
  const isWithdrawal = type === 'cardWithdrawal';
  const isOpening = type === 'opening';
  const isClosing = type === 'closing';
  const isDelivery = type === 'delivery';
  const isQuickDelivery = type === 'deliverClient';
  const isFeed = type === 'machineFeed';
  const isCharge = type === 'machineCharge';
  const isSale = type === 'sale';
  const isDebt = type === 'debt';
  const isDebtPayment = type === 'debtPayment';
  const isReset = type === 'resetTest';
  const title = isWallet ? record ? 'تعديل المحفظة' : 'إضافة محفظة'
    : isCard ? record ? 'تعديل الكارت' : 'إضافة كارت'
      : isTransaction ? (isSimpleReceipt ? 'استلام تحويل' : record ? 'تعديل العملية' : 'إضافة عملية')
        : isWithdrawal ? 'تسجيل سحب من كارت'
          : isDelivery ? 'تسليم مبلغ لعميل'
            : isQuickDelivery ? 'تسليم لعميل — اختار العميل والمحفظة'
            : isFeed ? 'تغذية مكنة فوري'
              : isCharge ? 'شحن مكنة فوري'
                : isSale ? (record ? 'تعديل بيع' : 'بيع جديد')
                  : isDebt ? 'دين جديد'
                    : isDebtPayment ? `سداد — ${modal.customer || 'عميل'}`
                      : isReset ? 'تصفير بيانات التجربة'
                        : isOpening ? `تعديل رصيد بداية ${recordType === 'card' ? 'الكارت' : 'المحفظة'}`
                          : 'تقفيل اليوم';
  const pendingClients = useMemo(() => pendingReceipts(transactions), [transactions]);
  const [form, setForm] = useState(() => {
    if (isWallet || isCard) return {
      name: record?.name || '', number: record?.number || '',
      kind: record?.kind || 'محفظة إلكترونية', color: record?.color || (isWallet ? '#0f766e' : '#7c3aed'),
      dailyLimit: record?.dailyLimitCents != null ? (record.dailyLimitCents / 100).toFixed(2) : '',
      monthlyLimit: record?.monthlyLimitCents != null ? (record.monthlyLimitCents / 100).toFixed(2) : '',
      initialBalance: '', startDate: record?.startDate || today(),
    };
    if (isTransaction) {
      const dt = record ? `${record.date}T${record.time}` : localDateTime();
      return {
        type: record?.type || initialType || 'in', amount: record ? (record.amountCents / 100).toFixed(2) : '',
        dateTime: dt, walletId: record?.walletId || wallets[0]?.id || '',
        fromWalletId: record?.fromWalletId || wallets[0]?.id || '',
        toWalletId: record?.toWalletId || wallets.find((item) => item.id !== wallets[0]?.id)?.id || '',
        counterparty: record?.counterparty || '', note: record?.note || '',
        clientMode: clientMode === CLIENT_KIND.receive ? CLIENT_KIND.receive : 'normal', clientProfit: '',
      };
    }
    if (isWithdrawal) return {
      cardId: record?.cardId || cardId || '',
      amount: record ? (record.amountCents / 100).toFixed(2) : '',
      dateTime: record ? `${record.date}T${record.time}` : localDateTime(),
      note: record?.note || '',
    };
    if (isDelivery) return { profit: '', dateTime: localDateTime() };
    if (isQuickDelivery) {
      const first = pendingReceipts(transactions)[0];
      return {
        transactionId: first?.id || '',
        walletId: first?.walletId || wallets[0]?.id || '',
        profit: '',
        dateTime: localDateTime(),
      };
    }
    if (isFeed) return {
      amount: '', source: FEED_SOURCE.drawer, walletId: wallets[0]?.id || '',
      dateTime: `${date}T${localDateTime().slice(11)}`, note: '',
    };
    if (isCharge) return {
      amount: '', profit: '', dateTime: `${date}T${localDateTime().slice(11)}`, note: '',
    };
    if (isSale) return {
      item: record?.item || '',
      amount: record ? (record.amountCents / 100).toFixed(2) : '',
      profit: record && Number.isSafeInteger(record.profitCents) ? (record.profitCents / 100).toFixed(2) : '',
      paymentKind: record?.paymentKind || SALE_PAYMENT.cash,
      customer: record?.customer || '',
      note: record?.note || '',
      dateTime: record ? `${record.date}T${record.time || '00:00'}` : localDateTime(),
    };
    if (isDebt) return {
      customer: '', amount: '', source: DEBT_SOURCE.delivery, note: '', dateTime: localDateTime(),
    };
    if (isDebtPayment) {
      const first = modal.openDebts?.[0];
      return {
        debtId: first?.debt.id || '',
        amount: first ? (first.state.openCents / 100).toFixed(2) : '',
        method: DEBT_METHOD.cash,
        walletId: wallets[0]?.id || '',
        note: '',
        dateTime: localDateTime(),
      };
    }
    if (isReset) {
      const walletOpenings = {};
      wallets.forEach((wallet) => { walletOpenings[wallet.id] = '0.00'; });
      const cardOpenings = {};
      cards.forEach((card) => { cardOpenings[card.id] = '0.00'; });
      return { confirm: '', drawer: '0.00', wallets: walletOpenings, cards: cardOpenings };
    }
    return {
      balance: ((initialBalanceCents ?? 0) / 100).toFixed(2),
      actualBalance: actualBalanceCents == null ? '' : (actualBalanceCents / 100).toFixed(2),
    };
  });
  const [error, setError] = useState('');
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const deliveryAmount = isDelivery ? (record?.amountCents || 0) : 0;
  const deliveryProfit = isDelivery ? (inputToCents(form.profit) ?? 0) : 0;
  const deliveryHanded = Math.max(0, deliveryAmount - deliveryProfit);
  const quickClient = isQuickDelivery ? pendingClients.find((item) => item.id === form.transactionId) : null;
  const quickAmount = quickClient?.amountCents || 0;
  const quickProfit = isQuickDelivery ? (inputToCents(form.profit) ?? 0) : 0;
  const quickHanded = Math.max(0, quickAmount - quickProfit);
  const quickWalletId = isQuickDelivery ? (form.walletId || quickClient?.walletId || '') : '';
  const quickWalletName = wallets.find((wallet) => wallet.id === quickWalletId)?.name || 'محفظة غير نشطة';
  const arrivalWalletName = wallets.find((wallet) => wallet.id === quickClient?.walletId)?.name || 'محفظة غير نشطة';
  const quickSameWallet = Boolean(quickClient) && quickWalletId === quickClient.walletId;
  const chargeAmount = isCharge ? (inputToCents(form.amount) ?? 0) : 0;
  const chargeProfit = isCharge ? (form.profit ? (parseSignedMoneySafe(form.profit) ?? 0) : 0) : 0;
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    if (isOpening || isClosing) {
      const field = isClosing ? 'actualBalance' : 'balance';
      if (isClosing && !form.actualBalance) return setError('اكتب الرصيد الفعلي.');
      if (isOpening && !form.balance) return setError('اكتب رصيد بداية اليوم.');
    }
    if (isDelivery && form.profit && inputToCents(form.profit) == null) return setError('اكتب ربحًا صحيحًا أو اتركه فاضي.');
    if (isDelivery && deliveryProfit > deliveryAmount) return setError('الربح أكبر من مبلغ التحويل.');
    if (isQuickDelivery && !quickClient) return setError('اختار عميل من قائمة المستنيين.');
    if (isQuickDelivery && form.profit && inputToCents(form.profit) == null) return setError('اكتب ربحًا صحيحًا أو اتركه فاضي.');
    if (isQuickDelivery && quickProfit > quickAmount) return setError('الربح أكبر من مبلغ التحويل.');
    if (isFeed && !form.amount) return setError('اكتب مبلغ التغذية.');
    if (isCharge && !form.amount) return setError('اكتب مبلغ الشحن.');
    if (isCharge && form.profit && parseSignedMoneySafe(form.profit) == null) return setError('اكتب ربحًا صحيحًا (ممكن يكون سالب).');
    if (isSale && !form.amount) return setError('اكتب سعر البيع.');
    if (isSale && form.profit && parseSignedMoneySafe(form.profit) == null) return setError('اكتب ربحًا صحيحًا.');
    if (isSale && form.paymentKind === SALE_PAYMENT.credit && !String(form.customer || '').trim()) return setError('اكتب اسم العميل للبيع على الحساب.');
    if (isDebt && !String(form.customer || '').trim()) return setError('اكتب اسم العميل.');
    if (isDebt && !form.amount) return setError('اكتب مبلغ الدين.');
    if (isDebtPayment && !form.debtId) return setError('اختار الدين اللي بيتسدد.');
    if (isDebtPayment && !form.amount) return setError('اكتب مبلغ السداد.');
    if (isReset && String(form.confirm || '').trim() !== 'تصفير') return setError('اكتب كلمة «تصفير» للتأكيد.');
    try {
      await onSave(form);
    } catch (saveError) {
      setError(saveError.message);
    }
  };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <form className="modal-card" data-unsaved-guard="" onSubmit={submit} onKeyDown={(event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'color') {
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }
    }}>
      <div className="modal-header"><h2>{title}</h2><button type="button" className="icon-button" onClick={onClose}><X size={20} /></button></div>
      <div className="modal-body">
        {(isWallet || isCard) && <>
          <Field label={isWallet ? 'اسم المحفظة' : 'اسم الكارت'}><input autoFocus required value={form.name} onChange={(event) => set('name', event.target.value)} placeholder={isWallet ? 'مثال: محفظة الشغل' : 'مثال: كارت المكتب'} /></Field>
          <Field label="الرقم (اختياري)"><input value={form.number} onChange={(event) => set('number', event.target.value)} inputMode="numeric" placeholder="رقم الهاتف أو آخر أرقام الكارت" /></Field>
          {isWallet && <Field label="نوع المحفظة"><select value={form.kind} onChange={(event) => set('kind', event.target.value)}><option>محفظة إلكترونية</option><option>حساب بنكي</option><option>نقدي</option><option>أخرى</option></select></Field>}
          <Field label="لون التمييز"><input className="color-input" type="color" value={form.color} onChange={(event) => set('color', event.target.value)} /></Field>
          {!record && <Field label="رصيد البداية (جنيه)"><input inputMode="decimal" value={form.initialBalance} onChange={(event) => set('initialBalance', event.target.value)} placeholder="0.00" /></Field>}
          {!record && <><Field label="تاريخ رصيد البداية"><input type="date" max={today()} required value={form.startDate} onChange={(event) => set('startDate', event.target.value)} /></Field><p className="modal-hint">الرصيد المدخل هو الرصيد في هذا التاريخ؛ لا تُسجّل حركات أقدم منه.</p></>}
          {isWallet && <div className="form-grid"><Field label="حد الداخل اليومي (اختياري)"><input inputMode="decimal" value={form.dailyLimit} onChange={(event) => set('dailyLimit', event.target.value)} placeholder="0.00" /></Field><Field label="حد الخارج الشهري (اختياري)"><input inputMode="decimal" value={form.monthlyLimit} onChange={(event) => set('monthlyLimit', event.target.value)} placeholder="0.00" /></Field></div>}
        </>}
        {isTransaction && <>
          {!isSimpleReceipt && <Field label="نوع العملية"><select value={form.type} onChange={(event) => { set('type', event.target.value); set('clientMode', 'normal'); set('clientProfit', ''); }}><option value="in">داخل — استلام أو تغذية</option><option value="out">خارج — تحويل أو دفع</option><option value="transfer">تحويل بين محافظي</option></select></Field>}
          {!isSimpleReceipt && !record && (form.type === 'in' || form.type === 'out') && <>
            <Field label={form.type === 'in' ? 'نوع الاستلام' : 'نوع التحويل'}><select value={form.clientMode} onChange={(event) => set('clientMode', event.target.value)}><option value="normal">{form.type === 'in' ? 'استلام عادي' : 'خارج عادي'}</option><option value={form.type === 'in' ? CLIENT_KIND.receive : CLIENT_KIND.send}>{form.type === 'in' ? 'تحويل من عميل — لسه ما استلمش' : 'تحويل لعميل — الكاش في الدرج'}</option></select></Field>
            {form.type === 'in' && form.clientMode === CLIENT_KIND.receive && <p className="modal-hint">المبلغ هيدخل المحفظة، والعميل يبقى مستحق له كاش لحد ما تسجّل التسليم.</p>}
            {form.type === 'out' && form.clientMode === CLIENT_KIND.send && <>
              <Field label="ربحك من التحويل (جنيه)"><input inputMode="decimal" value={form.clientProfit} onChange={(event) => set('clientProfit', event.target.value)} placeholder="0.00" /></Field>
              <p className="modal-hint">الدرج هيزيد المبلغ + الربح، والمحفظة تنقص المبلغ.</p>
            </>}
          </>}
          {isSimpleReceipt && <Field label="المحفظة"><select value={form.walletId} onChange={(event) => set('walletId', event.target.value)}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field>}
          <Field label="المبلغ بالجنيه"><input autoFocus required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          {isSimpleReceipt ? null
            : form.type === 'transfer' ? <div className="form-grid"><Field label="من محفظة"><select value={form.fromWalletId} onChange={(event) => set('fromWalletId', event.target.value)}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field><Field label="إلى محفظة"><select value={form.toWalletId} onChange={(event) => set('toWalletId', event.target.value)}>{wallets.filter((wallet) => wallet.id !== form.fromWalletId).map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field></div>
            : <Field label="المحفظة"><select value={form.walletId} onChange={(event) => set('walletId', event.target.value)}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field>}
          {!isSimpleReceipt && <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} required /></Field>}
          <Field label={isSimpleReceipt ? 'اسم العميل' : 'اسم الطرف الآخر (اختياري)'}><input value={form.counterparty} onChange={(event) => set('counterparty', event.target.value)} placeholder="مثال: محمد" /></Field>
          {!isSimpleReceipt && <Field label="ملاحظة"><textarea value={form.note} onChange={(event) => set('note', event.target.value)} placeholder="مثال: تحويل باسم فلان" rows="3" /></Field>}
        </>}
        {isWithdrawal && <>
          <Field label="الكارت"><select value={form.cardId} onChange={(event) => set('cardId', event.target.value)}>{cards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}</select></Field>
          <Field label="مبلغ السحب بالجنيه"><input autoFocus required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          <Field label="ملاحظة السحب"><textarea required value={form.note} onChange={(event) => set('note', event.target.value)} placeholder="سبب السحب" rows="3" /></Field>
        </>}
        {isDelivery && <>
          
          <Field label="ربحك من التحويل (جنيه)"><input autoFocus inputMode="decimal" value={form.profit} onChange={(event) => set('profit', event.target.value)} placeholder="0.00" /></Field>
          
          <Field label="تاريخ ووقت التسليم"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
        </>}
        {isQuickDelivery && (pendingClients.length === 0
          ? <p className="modal-hint">مفيش تحويلات مستنية التسليم.</p>
          : <>
            <Field label="العميل المستني"><select autoFocus value={form.transactionId} onChange={(event) => { const next = pendingClients.find((item) => item.id === event.target.value); set('transactionId', event.target.value); if (next) set('walletId', next.walletId || ''); }}>{pendingClients.map((item) => <option key={item.id} value={item.id}>{`${item.counterparty || 'عميل بدون اسم'} · ${formatMoney(item.amountCents)} · ${item.date}`}</option>)}</select></Field>
            <Field label="الكاش خارج من محفظة"><select value={form.walletId} onChange={(event) => set('walletId', event.target.value)}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field>
            <Field label="ربحك من التحويل (جنيه)"><input inputMode="decimal" value={form.profit} onChange={(event) => set('profit', event.target.value)} placeholder="0.00" /></Field>
            
            <Field label="تاريخ ووقت التسليم"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          </>)}
        {isFeed && <>
          <p className="modal-hint">المكنة: {record?.name || 'بدون اسم'} · التغذية تزيد رصيد المكنة.</p>
          <Field label="مبلغ التغذية بالجنيه"><input autoFocus required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          <Field label="مصدر الفلوس"><select value={form.source} onChange={(event) => set('source', event.target.value)}><option value={FEED_SOURCE.drawer}>{FEED_SOURCE_LABELS[FEED_SOURCE.drawer]}</option><option value={FEED_SOURCE.wallet}>{FEED_SOURCE_LABELS[FEED_SOURCE.wallet]}</option><option value={FEED_SOURCE.outside}>{FEED_SOURCE_LABELS[FEED_SOURCE.outside]}</option></select></Field>
          {form.source === FEED_SOURCE.wallet && <Field label="من محفظة"><select value={form.walletId} onChange={(event) => set('walletId', event.target.value)}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field>}
          {form.source === FEED_SOURCE.drawer && <p className="modal-hint">الدرج ينقص بالمبلغ، والمكنة تزيد بنفس المبلغ.</p>}
          {form.source === FEED_SOURCE.wallet && <p className="modal-hint">المحفظة تنقص بالمبلغ وتتسجل كحركة خارج، والمكنة تزيد.</p>}
          <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          <Field label="ملاحظة"><input value={form.note} onChange={(event) => set('note', event.target.value)} placeholder="تغذية مكنة فوري" /></Field>
        </>}
        {isCharge && <>
          <p className="modal-hint">المكنة: {record?.name || 'بدون اسم'} · الشحن يخصم من المكنة ويضيف للدرج.</p>
          <Field label="المبلغ المخصوم من المكنة (جنيه)"><input autoFocus required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          <Field label="ربحك على الشحن (جنيه — ممكن يكون سالب)"><input inputMode="decimal" value={form.profit} onChange={(event) => set('profit', event.target.value)} placeholder="0.00" /></Field>
          
          <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          <Field label="ملاحظة"><input value={form.note} onChange={(event) => set('note', event.target.value)} placeholder="شحن مكنة فوري" /></Field>
        </>}
        {isSale && <>
          <Field label="الصنف (اختياري)"><input autoFocus value={form.item} onChange={(event) => set('item', event.target.value)} placeholder="مثال: كارت شحن" /></Field>
          <Field label="سعر البيع بالجنيه"><input required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          <Field label="المكسب بالجنيه"><input inputMode="decimal" value={form.profit} onChange={(event) => set('profit', event.target.value)} placeholder="0.00" /></Field>
          <Field label="طريقة الدفع"><select value={form.paymentKind} onChange={(event) => set('paymentKind', event.target.value)}>
            <option value={SALE_PAYMENT.cash}>{SALE_PAYMENT_LABELS[SALE_PAYMENT.cash]}</option>
            <option value={SALE_PAYMENT.credit}>{SALE_PAYMENT_LABELS[SALE_PAYMENT.credit]}</option>
          </select></Field>
          {form.paymentKind === SALE_PAYMENT.credit && <Field label="اسم العميل"><input required value={form.customer} onChange={(event) => set('customer', event.target.value)} placeholder="اسم العميل اللي عليه المبلغ" /></Field>}
          <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          <p className="modal-hint">{form.paymentKind === SALE_PAYMENT.credit
            ? 'البيع على الحساب بيتسجل في الشكك، وربحه بيتحسب في يوم السداد.'
            : 'البيع الكاش وربحه بيتحسبوا في يوم البيع. المبيعات مش بتتخلط بالمحافظ ولا الدرج.'}</p>
        </>}
        {isDebt && <>
          <Field label="اسم العميل"><input autoFocus required value={form.customer} onChange={(event) => set('customer', event.target.value)} placeholder="اسم العميل" /></Field>
          <Field label="المبلغ بالجنيه"><input required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          <Field label="نوع الدين"><select value={form.source} onChange={(event) => set('source', event.target.value)}>
            {Object.values(DEBT_SOURCE).map((source) => <option key={source} value={source}>{DEBT_SOURCE_LABELS[source]}</option>)}
          </select></Field>
          <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          <Field label="ملاحظة (اختياري)"><input value={form.note} onChange={(event) => set('note', event.target.value)} placeholder="تفاصيل الدين" /></Field>
        </>}
        {isDebtPayment && <>
          <Field label="الدين"><select value={form.debtId} onChange={(event) => {
            const next = modal.openDebts?.find((row) => row.debt.id === event.target.value);
            set('debtId', event.target.value);
            if (next) set('amount', (next.state.openCents / 100).toFixed(2));
          }}>
            {(modal.openDebts || []).map((row) => <option key={row.debt.id} value={row.debt.id}>{`${DEBT_SOURCE_LABELS[row.debt.source] || 'دين'} · ${row.debt.date} · باقي ${formatMoney(row.state.openCents)}`}</option>)}
          </select></Field>
          <Field label="مبلغ السداد بالجنيه"><input autoFocus required inputMode="decimal" value={form.amount} onChange={(event) => set('amount', event.target.value)} placeholder="0.00" /></Field>
          <Field label="طريقة السداد"><select value={form.method} onChange={(event) => set('method', event.target.value)}>
            <option value={DEBT_METHOD.cash}>{DEBT_METHOD_LABELS[DEBT_METHOD.cash]}</option>
            <option value={DEBT_METHOD.wallet}>{DEBT_METHOD_LABELS[DEBT_METHOD.wallet]}</option>
          </select></Field>
          {form.method === DEBT_METHOD.wallet && <Field label="المحفظة"><select value={form.walletId} onChange={(event) => set('walletId', event.target.value)}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></Field>}
          <Field label="التاريخ والوقت"><input type="datetime-local" value={form.dateTime} onChange={(event) => set('dateTime', event.target.value)} /></Field>
          <p className="modal-hint">السداد الكاش بيزيد الدرج في يوم السداد، واللي من محفظة بيتسجل دخل على المحفظة. الباقي بيتحسب تلقائي.</p>
        </>}
        {isReset && <>
          <p className="modal-hint">قبل التصفير هينزل ملف نسخة احتياطية على الجهاز، وبعدين كل الحركات والمبيعات والشكك بتتحول للأرشيف وبتقدر ترجعها من «السلة والسجل».</p>
          <Field label="اكتب كلمة «تصفير» للتأكيد"><input autoFocus required value={form.confirm} onChange={(event) => set('confirm', event.target.value)} placeholder="تصفير" /></Field>
          <div className="form-grid">
            {wallets.map((wallet) => <Field key={wallet.id} label={`رصيد بداية ${wallet.name}`}><input inputMode="decimal" value={form.wallets?.[wallet.id] ?? ''} onChange={(event) => set('wallets', { ...form.wallets, [wallet.id]: event.target.value })} placeholder="0.00" /></Field>)}
            <Field label="رصيد بداية الدرج"><input inputMode="decimal" value={form.drawer} onChange={(event) => set('drawer', event.target.value)} placeholder="0.00" /></Field>
            {cards.map((card) => <Field key={card.id} label={`رصيد بداية ${card.name}`}><input inputMode="decimal" value={form.cards?.[card.id] ?? ''} onChange={(event) => set('cards', { ...form.cards, [card.id]: event.target.value })} placeholder="0.00" /></Field>)}
          </div>
        </>}
        {isOpening && <><p className="modal-hint">سيُسجّل هذا كتعديل محفوظ في سجل المراجعة، ويؤثر على رصيد الأيام التالية.</p><Field label="رصيد بداية اليوم بالجنيه"><input autoFocus required inputMode="decimal" value={form.balance} onChange={(event) => set('balance', event.target.value)} placeholder="0.00" /></Field></>}
        {isClosing && <><Field label="الرصيد الفعلي بالجنيه"><input autoFocus required inputMode="decimal" value={form.actualBalance} onChange={(event) => set('actualBalance', event.target.value)} placeholder="0.00" /></Field></>}
        {error && <p className="error-text">{error}</p>}
      </div>
      <div className="modal-footer"><small className="keyboard-hint">Enter للحفظ</small><button type="button" className="button button-quiet" onClick={onClose}>إلغاء</button><button disabled={busy || (isQuickDelivery && !quickClient) || (isReset && String(form.confirm || '').trim() !== 'تصفير')} className="button button-primary">{busy ? 'جارٍ الحفظ…' : isDelivery || isQuickDelivery ? 'تأكيد التسليم' : isFeed ? 'تغذية' : isCharge ? 'شحن' : isSale ? (record ? 'حفظ التعديل' : 'حفظ البيع') : isDebt ? 'حفظ الدين' : isDebtPayment ? 'تسجيل السداد' : isReset ? 'تصفير الآن' : 'حفظ'}</button></div>
    </form>
  </div>;
}

function Field({ label, children }) {
  return <label className="field"><span>{label}</span>{children}</label>;
}

function EmptyState({ title, text, action }) {
  return <div className="empty-state"><div className="empty-icon"><BadgeDollarSign size={23} /></div><strong>{title}</strong><p>{text}</p>{action}</div>;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

async function derivePinHash(pin, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
    key,
    256,
  );
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 48 48" width="18" height="18"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94a11.05 11.05 0 0 1-4.8 7.24l7.73 6C44.38 38.03 47 31.92 47 24.55Z"/><path fill="#FBBC05" d="M10.53 28.59a14.4 14.4 0 0 1 0-9.18l-7.98-6.19a23.95 23.95 0 0 0 0 21.56l7.98-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.8l-7.74-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/></svg>;
}

export default App;

