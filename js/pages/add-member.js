/**
 * 新增會員（上稿）：入會審核狀態、會員編號自動帶出、同名提醒、入會繳費同時記入收支。
 */
import { startPage, url } from '../app.js';
import { CATEGORIES, APPLY_STATUSES, currentRocYear, feeFor, findSameName, nextMemberNo, nextMemberKey } from '../logic.js';
import { nextVoucherNo } from '../finance.js';
import { saveMember, saveEntry, newId } from '../store.js';
import { todayIso, rocYearOf } from '../dates.js';
import { el, $, toast, parseIntOrNull, replace } from '../ui.js';
import { field, checkField, input, checkbox, textarea, select, dateInput } from '../forms.js';

/** @typedef {import('../logic.js').Member} Member */
/** @typedef {import('../logic.js').Category} Category */

startPage('members', ({ members, ledger, settings }) => {
  const year = currentRocYear();
  const name = input({ required: true, maxlength: 50 });
  const category = select(CATEGORIES, '個人會員');
  const applyStatus = select(APPLY_STATUSES, '申請中');
  const approvedAt = input({ maxlength: 60, placeholder: '例：116/05/20 第十二屆第五次理監事會' });
  const joinYear = input({ value: String(year), inputmode: 'numeric', maxlength: 3 });
  const rejoin = checkbox(false);
  const memberNo = input({ maxlength: 20 });
  const oldNos = input({ maxlength: 100 });
  const note = textarea('', 2);
  const withFees = checkbox(true);
  const joinFee = input({ inputmode: 'numeric', maxlength: 7 });
  const annualFee = input({ inputmode: 'numeric', maxlength: 7 });
  const paidOn = dateInput(todayIso());
  const receiptNo = input({ maxlength: 30 });
  const ledgerMode = select([{ value: 'new', label: '同時新增一筆收入' }, { value: 'none', label: '不記入收支' }], 'new');
  const ledgerAccount = select(settings.accounts, settings.accounts[0] ?? '');
  const nameWarning = el('div', { class: 'warning', role: 'alert' });
  const oldNosField = field('舊編號', oldNos, '重新入會者填原本的編號');
  const approvedField = field('核准的會議', approvedAt);
  const feeBox = el('div', {}, [
    el('div', { class: 'form-grid' }, [field('入會費（元）', joinFee), field('常年會費（元）', annualFee), field('繳費日期', paidOn.input), field('收據號', receiptNo)]),
    el('div', { class: 'form-grid' }, [field('記帳方式', ledgerMode), field('入帳帳戶', ledgerAccount)]),
    el('p', { class: 'hint', text: '入會審核通過前收到的錢，科目會記成「暫收款」；核准後到會員頁改審核狀態，再到收支把科目改成「入會費、年費」。' })
  ]);
  let memberNoEdited = false;

  const refresh = () => {
    const y = parseIntOrNull(joinYear.value);
    const cat = /** @type {Category} */ (category.value);
    if (!memberNoEdited && y !== null) {
      memberNo.value = nextMemberNo(members, cat, y, rejoin.checked);
    }
    if (y !== null) {
      const jf = feeFor(settings.fees, y, cat, '入會費');
      const af = feeFor(settings.fees, y, cat, '常年會費');
      joinFee.value = jf === null ? '' : String(jf);
      annualFee.value = af === null ? '' : String(af);
    }
    oldNosField.hidden = !rejoin.checked;
    approvedField.hidden = applyStatus.value === '申請中';
    feeBox.hidden = !withFees.checked;
  };
  name.addEventListener('input', () => {
    const same = findSameName(members, name.value);
    if (same.length === 0) {
      replace(nameWarning);
      return;
    }
    replace(nameWarning,
      el('span', { text: '已有同名會員，請確認是不是同一人。同一人重新入會，請到該會員頁面的「重新入會」辦理，不要在這裡新增：' }),
      el('ul', {}, same.map((m) => el('li', {}, [el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: `${m.name}（${m.memberNo || m.key}，${m.category}）` })]))));
  });
  memberNo.addEventListener('input', () => {
    memberNoEdited = memberNo.value.trim() !== '';
  });
  for (const c of [category, joinYear, rejoin, withFees, applyStatus]) {
    c.addEventListener('input', refresh);
  }

  const submit = el('button', { type: 'submit', class: 'btn btn-primary btn-large', text: '新增會員' });
  const form = el('form', { class: 'form card', novalidate: true }, [
    el('h2', { text: '基本資料' }),
    el('div', { class: 'form-grid' }, [
      field('姓名', name), field('類別', category), field('入會審核', applyStatus, '會議核准前選「申請中」'), approvedField,
      field('入會年度', joinYear, '民國年'), checkField('重新入會（編號後加 r）', rejoin),
      field('會員證號碼', memberNo, '自動帶出下一號，可修改'), oldNosField
    ]),
    nameWarning, field('備註', note),
    el('h2', { text: '入會繳費' }),
    checkField('同時登記入會費＋常年會費', withFees),
    feeBox,
    el('div', { class: 'form-actions' }, [submit])
  ]);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const trimmedName = name.value.trim();
    const y = parseIntOrNull(joinYear.value);
    if (trimmedName === '' || y === null || y < 1 || y > 300) {
      toast('請輸入姓名與入會年度（民國年）。', 'error');
      return;
    }
    const no = memberNo.value.trim();
    if (no !== '' && members.some((m) => m.memberNo.toUpperCase() === no.toUpperCase())) {
      toast(`會員證號碼 ${no} 已被使用。`, 'error');
      return;
    }
    const money = (/** @type {HTMLInputElement} */ i) => (i.value.trim() === '' ? null : parseIntOrNull(i.value));
    const jf = money(joinFee);
    const af = money(annualFee);
    const paidIso = paidOn.read();
    if (withFees.checked && (paidIso === null || (joinFee.value.trim() && jf === null) || (annualFee.value.trim() && af === null))) {
      toast('請確認金額與繳費日期。', 'error');
      return;
    }
    const cat = /** @type {Category} */ (category.value);
    const key = nextMemberKey(members);
    submit.setAttribute('disabled', '');
    (async () => {
      let ledgerId = '';
      const sum = (jf ?? 0) + (af ?? 0);
      if (withFees.checked && ledgerMode.value === 'new' && sum > 0 && paidIso) {
        const saved = await saveEntry({
          id: newId('L'), no: nextVoucherNo(ledger, 'income', rocYearOf(paidIso)), date: paidIso, kind: 'income', amount: sum,
          account: ledgerAccount.value, toAccount: '', subject: applyStatus.value === '正式' ? 'I1' : 'B1', fund: '', grantItem: '', project: '',
          handler: '', payMethod: '', counterparty: trimmedName, taxId: '', voucherType: ledgerAccount.value.includes('劃撥') ? '劃撥存款單' : '轉帳／存簿紀錄',
          voucherNo: receiptNo.value.trim(), voucherAmount: null, diffReason: '', advance: null, memberKey: key, assetKey: '',
          summary: `${trimmedName} ${y}入會費、常年會費${applyStatus.value === '正式' ? '' : '（入會審核中）'}`, note: '', attachments: [],
          status: 'normal', voidReason: '', importKey: '', currency: '', foreignAmount: null, rate: '', withholding: null, inboxId: '', deferrals: [], feeType: '', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0
        }, { isNew: true });
        ledgerId = saved.id;
      }
      const common = { category: cat, type: /** @type {const} */ ('一般'), paidYear: null, paidOn: paidIso ?? '', receiptNo: receiptNo.value.trim(), ledgerId, note: '' };
      /** @type {Member} */
      const member = {
        key, memberNo: no, name: trimmedName, category: cat, joinYear: y, lastJoinYear: null, rejoin: rejoin.checked,
        oldNos: rejoin.checked ? oldNos.value.trim() : '', status: '正常', statusYear: null,
        applyStatus: /** @type {'正式'|'申請中'|'未通過'} */ (applyStatus.value), approvedAt: approvedAt.value.trim(), pending: '',
        note: note.value.trim(), rev: 0,
        payments: withFees.checked ? [{ year: y, item: '入會費', amount: jf, ...common }, { year: y, item: '常年會費', amount: af, ...common }] : []
      };
      const saved = await saveMember(member, { isNew: true });
      toast('已新增會員。');
      window.location.assign(url(`html/member.html?id=${encodeURIComponent(saved.key)}`));
    })().catch((error) => {
      submit.removeAttribute('disabled');
      toast(`新增失敗：${error?.message ?? error}`, 'error');
    });
  });

  $('#main').append(
    el('p', { class: 'breadcrumb' }, [el('a', { href: url('html/members.html'), text: '← 會員列表' })]),
    el('h1', { text: '新增會員' }), form);
  refresh();
  name.focus();
});
