/**
 * مكدس الرجوع الداخلي.
 *
 * التطبيق صفحة واحدة، فمن غير مكدس أول ضغطة رجوع على الأندرويد بتقفل التطبيق.
 * هنا بنسجّل كل انتقال (تبويب، صفحة تفاصيل، نافذة، فورم) كخطوة في تاريخ المتصفح،
 * والرجوع بيستهلك خطوة ويرجّع الشاشة اللي قبلها. المنطق هنا مستقل عن React عشان يتختبر لوحده.
 */
export const NAV_STACK_LIMIT = 25;
export const BACK_EVENT = 'masareef:back';

/** بصمة مختصرة للشاشة الحالية: تتغيّر لما نتنقل، وما تتغيّرش لما نغيّر فلتر أو تاريخ. */
export function navViewSignature(view) {
  return [
    view.page,
    view.walletDetailId || '',
    view.homeDetail || '',
    view.deliverTargetId || '',
    view.modal ? `${view.modal.type}:${view.modal.record?.id || 'new'}` : '',
    view.menuOpen ? 'menu' : '',
    view.showInstallHelp ? 'install' : '',
  ].join('|');
}

// الخانات اللي بنعتبرها كتابة من المستخدم. التاريخ والاختيارات ليها قيمة افتراضية فمش بنعدّها.
const TEXT_FIELD_TYPES = new Set(['text', 'number', 'tel', 'search', 'email', 'password', 'url']);

/** عمق الشاشة: كل طبقة زيادة (صفحة أو نافذة أو فورم) بتزوّد خطوة. */
export function viewDepth(view) {
  let depth = 0;
  if (view.page && view.page !== 'home') depth += 1;
  if (view.page === 'wallet' || view.page === 'deliver' || view.page === 'homeDetail') depth += 1;
  if (view.modal) depth += 1;
  if (view.menuOpen) depth += 1;
  if (view.showInstallHelp) depth += 1;
  return depth;
}

/** فيه خانة كتابة فيها نص جوه طبقة مفتوحة؟ يعني فيه حاجة لسه ما اتحفظتش. */
export function hasUnsavedInput(doc) {
  const guards = doc.querySelectorAll('[data-unsaved-guard]');
  for (const guard of guards) {
    const fields = guard.querySelectorAll('input, textarea');
    for (const field of fields) {
      if (field.disabled || field.readOnly) continue;
      const tag = String(field.tagName || 'INPUT').toLowerCase();
      if (tag === 'input' && !TEXT_FIELD_TYPES.has(field.type || 'text')) continue;
      if (tag !== 'input' && tag !== 'textarea') continue;
      if (String(field.value ?? '').trim()) return true;
    }
  }
  return false;
}

/**
 * history: { pushState(state, url) }
 * hasUnsavedInput / confirmLeave: الحماية من ضياع فورم
 * dispatchBack: بتنبّه الطبقات المفتوحة (فورم/نافذة) وترجّع true لو واحدة قفلت نفسها
 * onRestore(view): ترجّع الشاشة اللي قبلها
 * onRoot(): مفيش حاجة نرجعها
 */
export function createBackStack({
  history,
  hasUnsavedInput: checkUnsaved = () => false,
  confirmLeave = () => true,
  dispatchBack = () => false,
  onRestore = () => {},
  onRoot = () => {},
  limit = NAV_STACK_LIMIT,
}) {
  const views = [];

  const rearm = () => {
    history.pushState({ masareefNav: 'step' }, '');
  };

  return {
    /**
     * بنسجّل الانتقال. لو الانتقال رجّعنا لنفس الشاشة اللي سجلناها (نافذة اتقفلت،
     * أو قائمة اتقفلت) بنستهلك خطوة من التاريخ بدل ما نضيف خطوة جديدة.
     * لكن لو الانتقال بين صفحتين مختلفتين — حتى لو الأعمق أقل — ده تنقل عادي
     * ومينفعش يستهلك خطوة، وإلا الرجوع كان بيلغي التنقل نفسه.
     */
    record(previousView, nextView) {
      const last = views[views.length - 1];
      if (nextView && last && navViewSignature(last) === navViewSignature(nextView)) {
        // بنستهلك خطوة المتصفح؛ والـ popstate بعدها هو اللي بيرجّع نفس الشاشة
        history.back();
        return 'consumed';
      }
      // القائمة طبقة مؤقتة: لو كانت مفتوحة وانتقلنا لصفحة، بنسجّل الشاشة اللي وراها
      // عشان الرجوع يرجّع الصفحة نفسها مش يفتح القائمة تاني.
      views.push(previousView && previousView.menuOpen ? { ...previousView, menuOpen: false } : previousView);
      if (views.length > limit) views.shift();
      rearm();
      return 'pushed';
    },
    /** خطوة رجوع واحدة. */
    handlePop() {
      if (checkUnsaved() && !confirmLeave()) {
        rearm();
        return 'blocked';
      }
      if (dispatchBack()) {
        rearm();
        return 'overlay';
      }
      const previousView = views.pop();
      if (!previousView) {
        onRoot();
        return 'root';
      }
      onRestore(previousView);
      return 'restored';
    },
    size() {
      return views.length;
    },
  };
}
