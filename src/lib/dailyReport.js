/**
 * التقرير اليومي: كل اللي حصل في يوم واحد، مقسّم أقسام، ومعاه فهرس في الأول.
 *
 * كل المبالغ بالقروش كأعداد صحيحة. نفس مصادر الرئيسية: التسليم الملغي ما بيتحسبش،
 * والمبيعات والشكك من سجلاتهم المحفوظة، فالأرقام متفقة مع باقي الشاشات.
 */
import { formatMoney, isValidCents } from './accounting.js';
import { handedCentsOf, isClientReceive, isClientSend, isReceivedReceipt, pendingReceipts } from './clientTransfers.js';
import { isMachineCharge, isMachineFeed } from './machine.js';
import { DEBT_METHOD_LABELS, DEBT_SOURCE_LABELS, customerNameOf } from './debts.js';
import { SALE_PAYMENT_LABELS } from './sales.js';

const live = (records = []) => records.filter((record) => record && !record.deletedAt && !record.archivedAt);
const amountOf = (record) => (isValidCents(record?.amountCents) ? record.amountCents : 0);
const profitOf = (record) => (Number.isSafeInteger(record?.profitCents) ? record.profitCents : 0);
const nameOf = (record) => String(record?.counterparty || '').trim() || 'بدون اسم';

export const REPORT_COLUMNS = ['الاسم', 'البيان', 'المحفظة', 'المبلغ', 'الوقت'];

const row = ({ name, detail, wallet, amountCents, time }) => ({
  name, detail, wallet, amountCents, time: time || '',
});

/** أقسام التقرير اليومي بالترتيب اللي بيتطبع بيه. */
export function dailyReport({
  date, transactions = [], cardTransactions = [], wallets = [], cards = [],
  debts = [], debtPayments = [], sales = [], drawerCents = null,
}) {
  const walletName = (id) => wallets.find((wallet) => wallet.id === id)?.name || 'محفظة غير نشطة';
  const cardName = (id) => cards.find((card) => card.id === id)?.name || 'فوري';
  const liveTransactions = live(transactions);
  const onDay = (record) => record.date === date;

  const incoming = liveTransactions.filter((transaction) => transaction.type === 'in' && onDay(transaction));
  const deliveries = liveTransactions.filter((transaction) => isReceivedReceipt(transaction) && transaction.deliveredDate === date);
  const sends = liveTransactions.filter((transaction) => isClientSend(transaction) && onDay(transaction));
  const outgoing = liveTransactions.filter((transaction) => transaction.type === 'out' && !isClientSend(transaction) && onDay(transaction));
  const transfers = liveTransactions.filter((transaction) => transaction.type === 'transfer' && onDay(transaction));
  const machine = live(cardTransactions).filter(onDay);
  const debtsOnDay = live(debts).filter(onDay);
  const paymentsOnDay = live(debtPayments).filter(onDay);
  const salesOnDay = live(sales).filter(onDay);

  const incomingRows = incoming.map((transaction) => row({
    name: nameOf(transaction),
    detail: isClientReceive(transaction) ? (isReceivedReceipt(transaction) ? 'تحويل من عميل — اتسلّم' : 'تحويل من عميل — لسه ما استلمش') : 'داخل',
    wallet: walletName(transaction.walletId),
    amountCents: amountOf(transaction),
    time: transaction.time,
  }));
  const deliveryRows = deliveries.map((transaction) => row({
    name: nameOf(transaction),
    detail: `استلم ${formatMoney(handedCentsOf(transaction))} · ربح ${formatMoney(profitOf(transaction))}`,
    wallet: walletName(transaction.walletId),
    amountCents: amountOf(transaction),
    time: transaction.deliveredTime || transaction.time,
  }));
  const sendRows = sends.map((transaction) => row({
    name: nameOf(transaction),
    detail: `تحويل رايح لعميل · ربح ${formatMoney(profitOf(transaction))}`,
    wallet: walletName(transaction.walletId),
    amountCents: amountOf(transaction),
    time: transaction.time,
  }));
  const outgoingRows = outgoing.map((transaction) => row({
    name: nameOf(transaction),
    detail: transaction.note || 'خارج',
    wallet: walletName(transaction.walletId),
    amountCents: amountOf(transaction),
    time: transaction.time,
  }));
  const transferRows = transfers.map((transaction) => row({
    name: nameOf(transaction),
    detail: `${walletName(transaction.fromWalletId)} ← ${walletName(transaction.toWalletId)}`,
    wallet: 'تحويل بين محافظي',
    amountCents: amountOf(transaction),
    time: transaction.time,
  }));
  const machineRows = machine.map((transaction) => row({
    name: cardName(transaction.cardId),
    detail: isMachineFeed(transaction) ? 'تغذية مكنة' : `شحن مكنة · ربح ${formatMoney(profitOf(transaction))}`,
    wallet: transaction.note || 'فوري',
    amountCents: amountOf(transaction),
    time: transaction.time,
  }));
  const debtRows = debtsOnDay.map((debt) => row({
    name: customerNameOf(debt),
    detail: DEBT_SOURCE_LABELS[debt.source] || 'دين',
    wallet: debt.note || '—',
    amountCents: amountOf(debt),
    time: debt.time,
  }));
  const paymentRows = paymentsOnDay.map((payment) => row({
    name: customerNameOf(payment),
    detail: `سداد ${DEBT_METHOD_LABELS[payment.method] || ''}`.trim(),
    wallet: payment.paidFromWalletId ? walletName(payment.paidFromWalletId) : 'الدرج',
    amountCents: amountOf(payment),
    time: payment.time,
  }));
  const saleRows = salesOnDay.map((sale) => row({
    name: String(sale.customer || '').trim() || sale.item || 'بيع',
    detail: `${sale.item || 'بيع'} · ${SALE_PAYMENT_LABELS[sale.paymentKind] || 'كاش'} · ربح ${formatMoney(profitOf(sale))}`,
    wallet: 'المبيعات',
    amountCents: amountOf(sale),
    time: sale.time,
  }));

  const sum = (rows, pick) => rows.reduce((total, item) => total + pick(item), 0);
  const section = (id, title, note, rows) => ({
    id,
    title,
    note,
    rows,
    count: rows.length,
    totalCents: sum(rows, (item) => item.amountCents),
  });

  const sections = [
    section('incoming', 'تحويلات جاية من عملاء', 'كل تحويل دخل المحافظ في اليوم ده', incomingRows),
    section('deliveries', 'تسليمات اليوم', 'مين استلم، وكام، وإمتى', deliveryRows),
    section('sends', 'تحويلات رايحة لعملاء', 'العميل إدالك كاش وحوّلت من محفظتك', sendRows),
    section('outgoing', 'مصاريف وخارج تاني', 'أي مبلغ خارج من محفظة', outgoingRows),
    section('transfers', 'تحويلات بين محافظي', 'من محفظة لمحفظة', transferRows),
    section('machine', 'مكنة فوري', 'تغذية وشحن في اليوم', machineRows),
    section('debts', 'شكك جديدة', 'ديون اتسجلت على عملاء في اليوم', debtRows),
    section('payments', 'سداد شكك', 'مدفوعات العملاء في اليوم', paymentRows),
    section('sales', 'المبيعات', 'بيع كاش أو على الحساب', saleRows),
  ];

  const pending = pendingReceipts(liveTransactions);
  const deliveryProfitCents = deliveries.reduce((total, transaction) => total + profitOf(transaction), 0);
  const machineProfitCents = machine.filter(isMachineCharge).reduce((total, transaction) => total + profitOf(transaction), 0);
  const sendProfitCents = sends.reduce((total, transaction) => total + profitOf(transaction), 0);
  const totals = {
    incomingCents: sum(incomingRows, (item) => item.amountCents),
    outgoingCents: sum(outgoingRows, (item) => item.amountCents) + sum(sendRows, (item) => item.amountCents),
    deliveredCount: deliveries.length,
    deliveredCents: deliveries.reduce((total, transaction) => total + handedCentsOf(transaction), 0),
    pendingCount: pending.length,
    pendingCents: pending.reduce((total, transaction) => total + amountOf(transaction), 0),
    deliveryProfitCents,
    machineProfitCents,
    sendProfitCents,
    profitCents: deliveryProfitCents + machineProfitCents + sendProfitCents,
    drawerCents: Number.isSafeInteger(drawerCents) ? drawerCents : null,
    salesCents: sum(saleRows, (item) => item.amountCents),
    salesProfitCents: salesOnDay.reduce((total, sale) => total + profitOf(sale), 0),
    paymentsCents: sum(paymentRows, (item) => item.amountCents),
    debtsCents: sum(debtRows, (item) => item.amountCents),
    machineCents: sum(machineRows, (item) => item.amountCents),
    operationCount: liveTransactions.filter(onDay).length + machine.length + debtsOnDay.length + paymentsOnDay.length + salesOnDay.length,
  };

  return {
    date,
    sections,
    totals,
    index: sections.map((item) => ({
      id: item.id,
      title: item.title,
      note: item.note,
      count: item.count,
      totalCents: item.totalCents,
    })),
  };
}

/** ملخص نصي لسطر الفهرس: العدد والإجمالي. */
export function indexLine(entry, format = formatMoney) {
  if (!entry.count) return 'مفيش حركات';
  return `${entry.count} حركة · ${format(entry.totalCents)}`;
}
