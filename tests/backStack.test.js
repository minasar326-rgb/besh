import { describe, expect, it } from 'vitest';
import { BACK_EVENT, NAV_STACK_LIMIT, createBackStack, hasUnsavedInput, navViewSignature, viewDepth } from '../src/lib/backStack.js';

const view = (page, extra = {}) => ({
  page, walletDetailId: null, homeDetail: 'in', deliverTargetId: '', modal: null, menuOpen: false, showInstallHelp: false, ...extra,
});

function setup(overrides = {}) {
  const pushes = [];
  const backs = [];
  const history = { pushState: (state) => pushes.push(state), back: () => backs.push(true) };
  const restored = [];
  const roots = [];
  const stack = createBackStack({
    history,
    onRestore: (target) => restored.push(target.page),
    onRoot: () => roots.push(true),
    ...overrides,
  });
  return { stack, pushes, backs, restored, roots };
}

describe('مكدس الرجوع', () => {
  it('قفل النافذة من جوه التطبيق بيستهلك الخطوة بدل ما يضيف خطوة', () => {
    const { stack, pushes, backs, restored } = setup();
    const page = view('wallets');
    const withModal = view('wallets', { modal: { type: 'wallet', record: null } });
    stack.record(page, withModal);
    expect(pushes.length).toBe(1);
    expect(stack.size()).toBe(1);
    stack.record(withModal, page);
    expect(backs.length).toBe(1);
    expect(pushes.length).toBe(1);
    expect(stack.size()).toBe(1);
    // الرجوع اللي جاي من المتصفح بيستهلك الخطوة ويرجّع نفس الشاشة (مفيش تغيير)
    expect(stack.handlePop()).toBe('restored');
    expect(restored).toEqual(['wallets']);
    expect(stack.size()).toBe(0);
  });

  it('الانتقال لصفحة أعمق بيضيف خطوة', () => {
    const { stack, pushes, backs } = setup();
    stack.record(view('home'), view('wallets'));
    stack.record(view('wallets'), view('wallet'));
    expect(pushes.length).toBe(2);
    expect(backs.length).toBe(0);
    expect(stack.size()).toBe(2);
  });

  it('اختيار صفحة من القائمة بيفضل ماشي حتى لو الصفحة الجديدة أعلى', () => {
    const { stack, pushes, backs, restored } = setup();
    const wallets = view('wallets');
    const menu = view('wallets', { menuOpen: true });
    stack.record(wallets, menu);
    stack.record(menu, view('machine'));
    expect(backs.length).toBe(0);
    expect(pushes.length).toBe(2);
    expect(stack.size()).toBe(2);
    expect(stack.handlePop()).toBe('restored');
    expect(restored).toEqual(['wallets']);
  });

  it('من القائمة للرئيسية تنقل عادي مش استهلاك لخطوة', () => {
    const { stack, backs } = setup();
    stack.record(view('wallets'), view('wallets', { menuOpen: true }));
    stack.record(view('wallets', { menuOpen: true }), view('home'));
    expect(backs.length).toBe(0);
    expect(stack.size()).toBe(2);
  });

  it('عمق الشاشة بيتحسب صح', () => {
    expect(viewDepth(view('home'))).toBe(0);
    expect(viewDepth(view('wallets'))).toBe(1);
    expect(viewDepth(view('wallet'))).toBe(2);
    expect(viewDepth(view('deliver'))).toBe(2);
    expect(viewDepth(view('home', { modal: { type: 'wallet' } }))).toBe(1);
    expect(viewDepth(view('home', { menuOpen: true }))).toBe(1);
    expect(viewDepth(view('home', { showInstallHelp: true }))).toBe(1);
  });

  it('يرجّع الشاشة اللي قبلها وبيضيف خطوة في التاريخ', () => {
    const { stack, pushes, restored } = setup();
    stack.record(view('home'), view('wallets'));
    expect(pushes.length).toBe(1);
    expect(stack.handlePop()).toBe('restored');
    expect(restored).toEqual(['home']);
    expect(stack.size()).toBe(0);
  });

  it('الطبقة المفتوحة (نافذة أو فورم) بتقفل الأول من غير ما تتغيّر الصفحة', () => {
    let overlayOpen = true;
    const { stack, pushes, restored } = setup({
      dispatchBack: () => {
        if (!overlayOpen) return false;
        overlayOpen = false;
        return true;
      },
    });
    stack.record(view('home'), view('wallets'));
    expect(stack.handlePop()).toBe('overlay');
    expect(restored).toEqual([]);
    expect(pushes.length).toBe(2);
    expect(stack.size()).toBe(1);
    expect(stack.handlePop()).toBe('restored');
    expect(restored).toEqual(['home']);
  });

  it('فورم فيه كتابة: لو رفض السؤال مفيش حاجة بتضيع', () => {
    const { stack, pushes, restored } = setup({ hasUnsavedInput: () => true, confirmLeave: () => false });
    stack.record(view('home'), view('wallets'));
    expect(stack.handlePop()).toBe('blocked');
    expect(restored).toEqual([]);
    expect(pushes.length).toBe(2);
    expect(stack.size()).toBe(1);
  });

  it('فورم فيه كتابة: لو وافق يكمل رجوع عادي', () => {
    const { stack, restored } = setup({ hasUnsavedInput: () => true, confirmLeave: () => true });
    stack.record(view('home'), view('wallets'));
    expect(stack.handlePop()).toBe('restored');
    expect(restored).toEqual(['home']);
  });

  it('على أول شاشة مفيش قفل للتطبيق ولا خطوة زيادة', () => {
    const { stack, pushes, restored, roots } = setup();
    expect(stack.handlePop()).toBe('root');
    expect(restored).toEqual([]);
    expect(roots.length).toBe(1);
    expect(pushes.length).toBe(0);
  });

  it('المكدس محدود وما بيكبرش بلا نهاية', () => {
    const { stack, restored } = setup();
    for (let index = 0; index < NAV_STACK_LIMIT + 5; index += 1) stack.record(view(`screen-${index}`), view('wallets'));
    expect(stack.size()).toBe(NAV_STACK_LIMIT);
    for (let index = 0; index < NAV_STACK_LIMIT; index += 1) stack.handlePop();
    expect(restored.length).toBe(NAV_STACK_LIMIT);
    expect(stack.handlePop()).toBe('root');
  });

  it('البصمة بتفرّق بين الصفحات والنوافذ وما بتتغيّرش بالفلاتر', () => {
    const base = navViewSignature(view('home'));
    expect(navViewSignature(view('wallets'))).not.toBe(base);
    expect(navViewSignature(view('home', { modal: { type: 'wallet', record: null } }))).not.toBe(base);
    expect(navViewSignature(view('home', { modal: { type: 'wallet', record: null } })))
      .toBe(navViewSignature(view('home', { modal: { type: 'wallet', record: null } })));
    expect(navViewSignature(view('home', { menuOpen: true }))).not.toBe(base);
    expect(navViewSignature(view('home', { showInstallHelp: true }))).not.toBe(base);
  });

  it('بيقرا أي خانة كتابة فيها نص جوه الطبقة المحمية بس', () => {
    const field = (value, extra = {}) => ({ value, disabled: false, readOnly: false, type: 'text', ...extra });
    const doc = (fields) => ({ querySelectorAll: () => [{ querySelectorAll: () => fields }] });
    expect(hasUnsavedInput(doc([field('')]))).toBe(false);
    expect(hasUnsavedInput(doc([field('   ')]))).toBe(false);
    expect(hasUnsavedInput(doc([field(''), field('١٢٣')]))).toBe(true);
    expect(hasUnsavedInput(doc([field('12', { disabled: true })]))).toBe(false);
    expect(hasUnsavedInput(doc([field('2026-12-16', { type: 'date', tagName: 'INPUT' })]))).toBe(false);
    expect(hasUnsavedInput(doc([{ tagName: 'TEXTAREA', value: 'ملاحظة', disabled: false, readOnly: false }]))).toBe(true);
    expect(hasUnsavedInput({ querySelectorAll: () => [] })).toBe(false);
    expect(BACK_EVENT).toBe('masareef:back');
  });
});
