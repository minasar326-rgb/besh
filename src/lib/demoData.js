/**
 * العرض التجريبي — بيانات وهمية كاملة عشان أي حد يفتح اللينك ويشوف التطبيق شغال
 * من غير حساب Google ومن غير أي اتصال بـ Firestore.
 *
 * القواعد:
 *   - مفيش أي كتابة أو قراءة على Firestore في وضع العرض (كل التعديلات في الذاكرة بس).
 *   - البيانات دي مش بتتحفظ على الجهاز ومش بتتخلط ببيانات أي حساب حقيقي.
 *   - الأرقام بتتولّد بالنسبة لتاريخ النهاردة، فالواجهة دايمًا حيّة.
 */
import { addDays } from './accounting.js';

export const DEMO_USER = { uid: 'demo-preview', displayName: 'عرض تجريبي', email: 'demo@masrofi.app' };
export const DEMO_STORAGE_KEY = 'masareef-demo-preview';

/** مولّد أرقام ثابت (mulberry32) عشان العرض يطلع بنفس الشكل كل مرة. */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const CUSTOMERS = ['أحمد سمير', 'محمود عبد الله', 'سارة إبراهيم', 'خالد فتحي', 'نورا حسن', 'مصطفى كامل', 'هبة رمضان', 'إسلام ناصر'];
const SUPPLIERS = ['محمد المورد', 'شركة النور للتحويلات', 'أحمد الجمل'];
const SALE_ITEMS = ['شحن رصيد', 'دفع فاتورة كهربا', 'تحويل أورنج', 'سداد قرض', 'شحن خط أرضي'];
const TIMES = ['09:12', '10:35', '11:04', '12:20', '13:47', '15:02', '16:31', '17:55', '19:10', '20:24'];

export const DEMO_WALLETS = [
  { id: 'demo-wallet-vodafone', name: 'فودافون كاش', number: '010 2345 6789', kind: 'محفظة إلكترونية', color: '#c81e1e', pinned: true },
  { id: 'demo-wallet-etisalat', name: 'اتصالات كاش', number: '011 9876 5432', kind: 'محفظة إلكترونية', color: '#15803d', pinned: true },
  { id: 'demo-wallet-orange', name: 'أورنج كاش', number: '012 3456 7890', kind: 'محفظة إلكترونية', color: '#ea580c', pinned: false },
  { id: 'demo-wallet-bank', name: 'حساب بنكي', number: '**** 4471', kind: 'حساب بنكي', color: '#1d4ed8', pinned: false },
];

export const DEMO_CARDS = [
  { id: 'demo-card-fawry', name: 'مكنة فوري', number: 'أمام المحل', color: '#0f766e' },
  { id: 'demo-card-pos', name: 'ماكينة POS', number: 'كارت فيزا', color: '#7c3aed' },
];

const egp = (value) => Math.round(value * 100);

/**
 * يبني كل بيانات العرض. `today` بصيغة YYYY-MM-DD.
 */
export function buildDemoData(today) {
  const random = seededRandom(20261118);
  const between = (min, max) => min + Math.floor(random() * (max - min + 1));
  const pick = (list) => list[Math.floor(random() * list.length)];

  const wallets = DEMO_WALLETS.map((wallet, index) => ({
    ...wallet,
    dailyLimitCents: index === 0 ? egp(15000) : null,
    monthlyLimitCents: index === 0 ? egp(120000) : null,
    initialBalanceCents: egp([3200, 2450, 1780, 9000][index]),
    startDate: addDays(today, -30),
    archivedAt: null,
    deletedAt: null,
  }));

  const cards = DEMO_CARDS.map((card, index) => ({
    ...card,
    initialBalanceCents: egp([4500, 1200][index]),
    startDate: addDays(today, -30),
    archivedAt: null,
    deletedAt: null,
  }));

  const transactions = [];
  const cardTransactions = [];
  const dailyClosings = [];
  let counter = 0;
  const nextId = (prefix) => `${prefix}-${(counter += 1)}`;

  // حركة عميل داخل: فلوس دخلت المحفظة والعميل مستحق له كاش.
  const clientIn = ({ date, time, walletId, amountCents, counterparty, status }) => {
    const profitCents = Math.round(amountCents * (between(5, 12) / 1000));
    const delivered = status === 'received';
    transactions.push({
      id: nextId('demo-tx'),
      type: 'in',
      amountCents,
      date,
      time,
      walletId,
      fromWalletId: null,
      toWalletId: null,
      counterparty,
      note: 'تحويل من عميل',
      clientKind: 'receive',
      receiptStatus: delivered ? 'received' : 'pending',
      profitCents: delivered ? profitCents : 0,
      handedOverCents: delivered ? amountCents - profitCents : 0,
      deliveredDate: delivered ? date : null,
      deliveredTime: delivered ? time : null,
      deletedAt: null,
    });
  };

  // حركة عميل خارج: العميل استلم كاش من الدرج والمكسب في الربح.
  const clientOut = ({ date, time, walletId, amountCents, counterparty, profitCents }) => {
    transactions.push({
      id: nextId('demo-tx'),
      type: 'out',
      amountCents,
      date,
      time,
      walletId,
      fromWalletId: null,
      toWalletId: null,
      counterparty,
      note: 'تحويل لعميل',
      clientKind: 'send',
      profitCents,
      deletedAt: null,
    });
  };

  const transfer = ({ date, time, fromWalletId, toWalletId, amountCents, note }) => {
    transactions.push({
      id: nextId('demo-tx'),
      type: 'transfer',
      amountCents,
      date,
      time,
      walletId: null,
      fromWalletId,
      toWalletId,
      counterparty: '',
      note,
      deletedAt: null,
    });
  };

  const walletIds = wallets.map((wallet) => wallet.id);

  // 21 يوم من الحركة اليومية.
  for (let offset = 20; offset >= 0; offset -= 1) {
    const date = addDays(today, -offset);
    const isToday = offset === 0;

    const receiptsToday = isToday ? 2 : between(2, 4);
    for (let index = 0; index < receiptsToday; index += 1) {
      const status = isToday ? 'pending' : offset <= 2 && index === 0 ? 'pending' : 'received';
      clientIn({
        date,
        time: TIMES[(index + offset) % TIMES.length],
        walletId: walletIds[(offset + index) % walletIds.length],
        amountCents: egp(between(150, 900)),
        counterparty: CUSTOMERS[(offset * 3 + index) % CUSTOMERS.length],
        status,
      });
    }

    for (let index = 0; index < between(1, 2); index += 1) {
      const amountCents = egp(between(80, 420));
      clientOut({
        date,
        time: TIMES[(index + offset + 4) % TIMES.length],
        walletId: walletIds[(offset + index + 1) % walletIds.length],
        amountCents,
        counterparty: CUSTOMERS[(offset + index + 5) % CUSTOMERS.length],
        profitCents: Math.round(amountCents * (between(6, 15) / 1000)),
      });
    }

    if (offset % 4 === 0) {
      transfer({
        date,
        time: '14:20',
        fromWalletId: walletIds[0],
        toWalletId: walletIds[2],
        amountCents: egp(between(200, 600)),
        note: 'تغذية رصيد',
      });
    }

    // مكنة فوري: تغذية الصبح من الدرج بتغطي شحنات اليوم + رصيد احتياطي.
    const dayCharges = [];
    const charges = isToday ? 3 : between(2, 5);
    for (let index = 0; index < charges; index += 1) {
      const amountCents = egp(between(50, 350));
      dayCharges.push({
        id: nextId('demo-card-tx'),
        cardId: 'demo-card-fawry',
        amountCents,
        date,
        time: TIMES[(index + offset + 2) % TIMES.length],
        note: 'شحن مكنة فوري',
        kind: 'charge',
        profitCents: Math.round(amountCents * (between(8, 18) / 1000)),
        deletedAt: null,
      });
    }
    const dayChargeCents = dayCharges.reduce((sum, row) => sum + row.amountCents, 0);
    cardTransactions.push({
      id: nextId('demo-card-tx'),
      cardId: 'demo-card-fawry',
      amountCents: dayChargeCents + egp(between(600, 1200)),
      date,
      time: '09:40',
      note: 'تغذية مكنة فوري',
      kind: 'feed',
      source: 'drawer',
      walletId: null,
      linkedTransactionId: null,
      deletedAt: null,
    });
    cardTransactions.push(...dayCharges);
    if (offset % 3 === 0) {
      cardTransactions.push({
        id: nextId('demo-card-tx'),
        cardId: 'demo-card-pos',
        amountCents: egp(between(20, 80)),
        date,
        time: '18:40',
        note: 'شحن ماكينة POS',
        kind: 'charge',
        profitCents: egp(between(1, 4)),
        deletedAt: null,
      });
    }
  }

  // توريد للموردين: عملية مستلمة بالكامل، وعملية لسه في انتظار الكاش.
  const supplyDate = addDays(today, -6);
  const receivedSupply = {
    id: nextId('demo-tx'),
    type: 'out',
    source: 'supplier',
    supplierName: SUPPLIERS[0],
    supplierId: 'محمد المورد',
    supplyGroupId: `sup-${supplyDate}-11:00`,
    supplyStatus: 'received',
    supplyReceipts: [{ id: 'demo-receipt-1', amountCents: egp(2000), date: addDays(today, -5), time: '13:30' }],
    walletId: wallets[1].id,
    amountCents: egp(2000),
    date: supplyDate,
    time: '11:00',
    note: 'توريد أسبوعي',
    deletedAt: null,
  };
  const waitingSupply = {
    id: nextId('demo-tx'),
    type: 'out',
    source: 'supplier',
    supplierName: SUPPLIERS[1],
    supplierId: 'شركة النور للتحويلات',
    supplyGroupId: `sup-${today}-09:30`,
    supplyStatus: 'waiting',
    supplyReceipts: [],
    walletId: wallets[0].id,
    amountCents: egp(1500),
    date: today,
    time: '09:30',
    note: 'توريد في انتظار الكاش',
    deletedAt: null,
  };
  transactions.push(receivedSupply, waitingSupply);

  // سجل محذوف ومؤرشف عشان «السلة والسجل» يبان فيها حاجة.
  const deletedTx = {
    id: nextId('demo-tx'),
    type: 'out',
    amountCents: egp(120),
    date: addDays(today, -3),
    time: '12:10',
    walletId: wallets[2].id,
    fromWalletId: null,
    toWalletId: null,
    counterparty: 'عميل ملغي',
    note: 'حركة اتلغت',
    clientKind: 'send',
    profitCents: egp(2),
    deletedAt: `${addDays(today, -3)}T12:40:00.000Z`,
  };
  const archivedTx = {
    id: nextId('demo-tx'),
    type: 'in',
    amountCents: egp(300),
    date: addDays(today, -25),
    time: '16:00',
    walletId: wallets[3].id,
    fromWalletId: null,
    toWalletId: null,
    counterparty: 'عميل قديم',
    note: 'من يوم التصفير',
    archivedAt: `${addDays(today, -20)}T09:00:00.000Z`,
    deletedAt: null,
  };
  transactions.push(deletedTx, archivedTx);

  // مبيعات: كاش وعلى الحساب، واحدة منها بدين مفتوح.
  const saleDay = addDays(today, -2);
  const saleId = 'demo-sale-1';
  const debtId = 'demo-debt-1';
  dailyClosings.push({
    id: saleId,
    walletId: '__sale__',
    date: saleDay,
    time: '11:15',
    actualBalanceCents: 0,
    item: SALE_ITEMS[0],
    amountCents: egp(250),
    profitCents: egp(15),
    paymentKind: 'cash',
    customer: '',
    note: '',
    debtId: null,
    deletedAt: null,
  });
  dailyClosings.push({
    id: 'demo-sale-2',
    walletId: '__sale__',
    date: saleDay,
    time: '17:40',
    actualBalanceCents: 0,
    item: SALE_ITEMS[2],
    amountCents: egp(600),
    profitCents: egp(40),
    paymentKind: 'credit',
    customer: CUSTOMERS[2],
    note: '',
    debtId,
    deletedAt: null,
  });
  // مبيعات النهاردة: كام عملية عشان شاشة المبيعات تبان حيّة.
  const todaySales = [
    { time: '09:55', item: SALE_ITEMS[4], amount: 320, profit: 16 },
    { time: '12:30', item: SALE_ITEMS[3], amount: 750, profit: 45 },
    { time: '15:10', item: SALE_ITEMS[2], amount: 480, profit: 28 },
  ];
  todaySales.forEach((row, index) => {
    dailyClosings.push({
      id: `demo-sale-today-${index}`,
      walletId: '__sale__',
      date: today,
      time: row.time,
      actualBalanceCents: 0,
      item: row.item,
      amountCents: egp(row.amount),
      profitCents: egp(row.profit),
      paymentKind: 'cash',
      customer: '',
      note: '',
      debtId: null,
      deletedAt: null,
    });
  });
  dailyClosings.push({
    id: 'demo-sale-3',
    walletId: '__sale__',
    date: today,
    time: '10:50',
    actualBalanceCents: 0,
    item: SALE_ITEMS[1],
    amountCents: egp(180),
    profitCents: egp(9),
    paymentKind: 'cash',
    customer: '',
    note: '',
    debtId: null,
    deletedAt: null,
  });

  // الشكك: دين من بيع على الحساب، ودين قديم، وسداد جزئي.
  dailyClosings.push({
    id: debtId,
    walletId: '__debt__',
    date: saleDay,
    time: '17:40',
    actualBalanceCents: 0,
    customer: CUSTOMERS[2],
    amountCents: egp(600),
    source: 'sale',
    saleId: 'demo-sale-2',
    note: SALE_ITEMS[2],
    deletedAt: null,
  });
  dailyClosings.push({
    id: 'demo-debt-2',
    walletId: '__debt__',
    date: addDays(today, -9),
    time: '13:05',
    actualBalanceCents: 0,
    customer: CUSTOMERS[4],
    amountCents: egp(450),
    source: 'other',
    note: 'دين قديم',
    deletedAt: null,
  });
  dailyClosings.push({
    id: 'demo-debtpay-1',
    walletId: '__debtpay__',
    date: addDays(today, -4),
    time: '12:00',
    actualBalanceCents: 0,
    debtId: 'demo-debt-2',
    customer: CUSTOMERS[4],
    amountCents: egp(200),
    method: 'cash',
    paidFromWalletId: null,
    transactionId: null,
    note: 'دفعة أولى',
    deletedAt: null,
  });

  // الدرج: جرد بداية اليوم.
  dailyClosings.push({
    id: `__drawer___${today}`,
    walletId: '__drawer__',
    date: today,
    time: '',
    openingCents: egp(5200),
    instantCents: 0,
    actualCents: null,
    actualBalanceCents: 0,
    deletedAt: null,
  });

  // تذكير النسخة الاحتياطية: آخر نسخة قبل يومين.
  dailyClosings.push({
    id: '__settings__',
    walletId: '__settings__',
    date: '1970-01-01',
    lastBackupAtMillis: Date.now() - 2 * 86400000,
    backupDismissedDate: null,
    deletedAt: null,
  });

  // رصيد بداية مسجّل لمحفظة واحدة قبل أسبوع (يبان في شاشة المحفظة).
  const walletOpenings = [{
    id: 'demo-opening-1',
    walletId: wallets[3].id,
    date: addDays(today, -7),
    balanceCents: egp(9200),
    createdAtMillis: Date.now() - 7 * 86400000,
    deletedAt: null,
  }];
  const cardOpenings = [];
  const cardClosings = [];

  return {
    wallets,
    transactions,
    cards,
    cardTransactions,
    walletOpenings,
    cardOpenings,
    dailyClosings,
    cardClosings,
    auditLogs: [],
  };
}
