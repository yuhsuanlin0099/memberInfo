/**
 * 會員詳細：基本資料（含入會審核、待確認）、繳費紀錄（可列印收據）、登記繳費（同時記入收支）、重新入會、刪除。
 */
import { startPage, url } from '../app.js';
import {
  CATEGORIES, ITEMS, PAYMENT_TYPES, MEMBERSHIP_STATUSES, APPLY_STATUSES,
  currentRocYear, lastPaidYear, paymentStatus, sortPayments, feeFor, findSameName, nextMemberNo
} from '../logic.js';
import { nextVoucherNo } from '../finance.js';
import { receiptsForEntry } from '../receipts.js';
import { saveMember, deleteMember, saveEntry, newId, ConflictError } from '../store.js';
import { todayIso, toRoc, rocYearOf } from '../dates.js';
import { el, $, td, statusBadge, toast, confirmDialog, formatNumber, parseIntOrNull, queryParam, replace } from '../ui.js';
import { field, checkField, input, checkbox, textarea, select, dateInput } from '../forms.js';

/** @typedef {import('../logic.js').Member} Member */
/** @typedef {import('../logic.js').Payment} Payment */
/** @typedef {import('../finance.js').Entry} Entry */

const MAX_RANGE_YEARS = 10;

startPage('members', ({ members, ledger, receipts, settings }) => {
  /**
   * 繳費紀錄的收據按鈕：已開就連到收據，有對應收入就開收據，沒有（期初前）就顯示紙本收據號。
   * @param {import('../logic.js').Payment} p
   * @returns {HTMLElement}
   */
  const receiptLink = (p) => {
    if (!p.ledgerId) {
      return el('span', { class: 'hint', text: p.receiptNo ? `紙本 ${p.receiptNo}` : '無對應收入' });
    }
    const issued = receiptsForEntry(receipts, p.ledgerId).filter((r) => r.status === 'issued');
    return issued.length
      ? el('a', { class: 'btn btn-small', href: url(`html/receipt.html?id=${encodeURIComponent(issued[0].id)}`), text: `收據 ${issued[0].no}` })
      : el('a', { class: 'btn btn-small', href: url(`html/receipt.html?entries=${encodeURIComponent(p.ledgerId)}`), text: '開收據' });
  };
  const key = queryParam('id');
  const found = members.find((m) => m.key === key);
  const main = $('#main');
  if (!found) {
    main.append(el('h1', { text: '找不到會員' }), el('p', {}, [el('a', { href: url('html/members.html'), text: '回會員列表' })]));
    return;
  }
  /** @type {Member} */
  let member = structuredClone(found);
  const year = currentRocYear();
  const bankAccounts = settings.accounts;

  const infoSection = el('section', { class: 'card' });
  const paymentSection = el('section', { class: 'card' });
  const addSection = el('section', { class: 'card no-print' });
  const rejoinSection = el('section', { class: 'card no-print' });
  const dangerSection = el('section', { class: 'card card-danger no-print' });

  /**
   * 儲存並重畫。
   * @param {Member} next
   * @param {string} message
   */
  const commit = async (next, message) => {
    const saved = await saveMember(next);
    const index = members.findIndex((m) => m.key === saved.key);
    members[index] = saved;
    member = structuredClone(saved);
    toast(message);
    renderAll();
  };
  /** @param {unknown} error */
  const fail = (error) => toast(error instanceof ConflictError ? error.message : `儲存失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');

  const renderInfo = () => {
    const edit = el('button', { type: 'button', class: 'btn no-print', text: '編輯' });
    edit.addEventListener('click', renderInfoForm);
    /** @type {[string, string][]} */
    const items = [
      ['會員證號碼', member.memberNo || '（無編號）'], ['類別', member.category],
      ['入會審核', `${member.applyStatus ?? '正式'}${member.approvedAt ? `（${member.approvedAt}）` : ''}`],
      ['入會年度', member.joinYear === null ? '—' : String(member.joinYear)],
      ['最近入會年度', member.lastJoinYear === null ? '—' : String(member.lastJoinYear)],
      ['重新入會', member.rejoin ? '是' : '否'], ['舊編號', member.oldNos || '—'],
      ['會籍狀態', member.status + (member.statusYear ? `（${member.statusYear} 年）` : '')],
      ['最後繳費年度', String(lastPaidYear(member) ?? '—')], ['系統編號', member.key], ['備註', member.note || '—']
    ];
    replace(infoSection,
      el('div', { class: 'section-head' }, [el('h2', { text: '基本資料' }), edit]),
      member.pending ? el('div', { class: 'notice notice-warn', text: `待確認：${member.pending}` }) : null,
      el('dl', { class: 'info-list' }, items.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]))
    );
  };

  const renderInfoForm = () => {
    const memberNo = input({ value: member.memberNo, maxlength: 20 });
    const name = input({ value: member.name, required: true, maxlength: 50 });
    const category = select(CATEGORIES, member.category);
    const applyStatus = select(APPLY_STATUSES, member.applyStatus ?? '正式');
    const approvedAt = input({ value: member.approvedAt ?? '', maxlength: 60, placeholder: '例：115/11/21 第十二屆第二次會員大會' });
    const joinYear = input({ value: member.joinYear === null ? '' : String(member.joinYear), inputmode: 'numeric', maxlength: 3 });
    const lastJoinYear = input({ value: member.lastJoinYear === null ? '' : String(member.lastJoinYear), inputmode: 'numeric', maxlength: 3 });
    const rejoin = checkbox(member.rejoin);
    const oldNos = input({ value: member.oldNos, maxlength: 100 });
    const status = select(MEMBERSHIP_STATUSES, member.status);
    const statusYear = input({ value: member.statusYear === null ? '' : String(member.statusYear), inputmode: 'numeric', maxlength: 3 });
    const pending = input({ value: member.pending ?? '', maxlength: 200, placeholder: '確認後清空' });
    const note = textarea(member.note, 3);
    const nameWarning = el('p', { class: 'warning', role: 'alert' });
    name.addEventListener('input', () => {
      const same = findSameName(members, name.value, member.key);
      nameWarning.textContent = same.length ? `已有同名會員：${same.map((m) => `${m.name}（${m.memberNo || m.key}）`).join('、')}` : '';
    });
    const save = el('button', { type: 'submit', class: 'btn btn-primary', text: '儲存' });
    const cancel = el('button', { type: 'button', class: 'btn', text: '取消' });
    cancel.addEventListener('click', renderInfo);
    const form = el('form', { class: 'form', novalidate: true }, [
      el('div', { class: 'form-grid' }, [
        field('姓名', name), field('會員證號碼', memberNo), field('類別', category),
        field('入會審核', applyStatus), field('核准的會議', approvedAt),
        field('入會年度', joinYear, '民國年'), field('最近入會年度', lastJoinYear, '重新入會者填'),
        checkField('重新入會', rejoin), field('舊編號', oldNos, '多個以「、」分隔'),
        field('會籍狀態', status), field('狀態變更年度', statusYear, '退會、除籍、歿時填'), field('待確認事項', pending)
      ]),
      nameWarning, field('備註', note), el('div', { class: 'form-actions' }, [cancel, save])
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const trimmedName = name.value.trim();
      if (trimmedName === '') {
        toast('請輸入姓名。', 'error');
        return;
      }
      const years = [joinYear, lastJoinYear, statusYear].map((i) => ({ input: i, value: parseIntOrNull(i.value) }));
      const bad = years.find((y) => y.input.value.trim() !== '' && (y.value === null || y.value < 1 || y.value > 300));
      if (bad) {
        toast('年度請填民國年數字。', 'error');
        bad.input.focus();
        return;
      }
      save.setAttribute('disabled', '');
      commit({
        ...member, memberNo: memberNo.value.trim(), name: trimmedName,
        category: /** @type {import('../logic.js').Category} */ (category.value),
        applyStatus: /** @type {'正式'|'申請中'|'未通過'} */ (applyStatus.value), approvedAt: approvedAt.value.trim(),
        joinYear: years[0].value, lastJoinYear: years[1].value, rejoin: rejoin.checked, oldNos: oldNos.value.trim(),
        status: /** @type {import('../logic.js').MembershipStatus} */ (status.value), statusYear: years[2].value,
        pending: pending.value.trim(), note: note.value.trim()
      }, '已儲存基本資料。').catch((error) => {
        save.removeAttribute('disabled');
        fail(error);
      });
    });
    replace(infoSection, el('h2', { text: '編輯基本資料' }), form);
    name.focus();
  };

  const renderPayments = () => {
    const rows = sortPayments(member.payments).map((p) => {
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '刪除' });
      remove.addEventListener('click', () => {
        void confirmDialog(`確定刪除 ${p.year} 年「${p.item}」這筆繳費紀錄？${p.ledgerId ? '（對應的收支紀錄不會被刪除，請到收支明細作廢。）' : ''}`, { okText: '刪除', danger: true }).then((ok) => {
          if (ok) {
            commit({ ...member, payments: member.payments.filter((x) => !(x.year === p.year && x.item === p.item)) }, '已刪除繳費紀錄。').catch(fail);
          }
        });
      });
      const linked = p.ledgerId ? ledger.find((e) => e.id === p.ledgerId) : undefined;
      return el('tr', {}, [
        td('年度', String(p.year)), td('項目', p.item),
        td('金額', p.amount === null ? '—' : formatNumber(p.amount), 'num'),
        td('方式', p.type + (p.paidYear ? `（${p.paidYear} 年繳）` : '')),
        td('繳費日期', toRoc(p.paidOn) || '—'),
        td('收支', linked ? el('a', { href: url(`html/entry.html?id=${encodeURIComponent(linked.id)}`), text: linked.no }) : '—'),
        td('備註', p.note || ''),
        td('操作', el('span', { class: 'actions' }, [
          receiptLink(p),
          remove
        ]), 'no-print')
      ]);
    });
    replace(paymentSection,
      el('div', { class: 'section-head' }, [
        el('h2', { text: '繳費紀錄' }),
        el('span', {}, [el('span', { text: `${year} 年狀態：` }), statusBadge(paymentStatus(member, year))])
      ]),
      rows.length
        ? el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
          el('thead', {}, [el('tr', {}, ['年度', '項目', '金額', '方式', '繳費日期', '收支', '備註', '操作']
            .map((h) => el('th', { scope: 'col', text: h, class: h === '操作' ? 'no-print' : null })))]),
          el('tbody', {}, rows)
        ])])
        : el('p', { class: 'hint', text: '沒有繳費紀錄。' })
    );
  };

  const renderAddPayment = () => {
    const type = select(PAYMENT_TYPES, '一般');
    const item = select(ITEMS, '常年會費');
    const fromYear = input({ value: String(year), inputmode: 'numeric', maxlength: 3 });
    const toYear = input({ value: String(year), inputmode: 'numeric', maxlength: 3 });
    const amount = input({ inputmode: 'numeric', maxlength: 7 });
    const paidYear = input({ value: String(year), inputmode: 'numeric', maxlength: 3 });
    const paidOn = dateInput(todayIso());
    const receiptNo = input({ maxlength: 30 });
    const note = input({ maxlength: 200 });
    const withJoin = checkbox(false);
    const toField = field('到年度', toYear, '預繳多年時填');
    const paidYearField = field('實際繳費年度', paidYear, '預繳、補繳時填');
    const unlinked = ledger.filter((e) => e.status === 'normal' && e.kind === 'income' && (e.subject === 'I1' || e.subject === 'B1')
      && !members.some((m) => m.payments.some((p) => p.ledgerId === e.id)));
    unlinked.sort((a, b) => Number(b.memberKey === member.key) - Number(a.memberKey === member.key) || b.date.localeCompare(a.date));
    const ledgerMode = select([
      { value: 'new', label: '同時新增一筆收入' }, { value: 'link', label: '連結既有收入（例如匯入的明細）' }, { value: 'none', label: '不記入收支（歷史資料）' }
    ], 'new');
    const ledgerAccount = select(bankAccounts, bankAccounts[0] ?? '');
    const ledgerLink = select([{ value: '', label: '— 選擇收入 —' }, ...unlinked.map((e) => ({
      value: e.id, label: `${e.no} ${toRoc(e.date)} ${formatNumber(e.amount)} 元 ${e.summary}${e.memberKey === member.key ? '（此會員）' : ''}`
    }))], unlinked.find((e) => e.memberKey === member.key)?.id ?? '');
    const accountField = field('入帳帳戶', ledgerAccount);
    const linkField = field('要連結的收入', ledgerLink, '暫收款也可以連結，連結後會改成「入會費、年費」');
    const total = el('p', { class: 'hint', 'aria-live': 'polite' });

    const yearsInRange = () => {
      const from = parseIntOrNull(fromYear.value);
      const to = type.value === '預繳' ? parseIntOrNull(toYear.value) ?? from : from;
      return { from, to };
    };
    const update = () => {
      const { from, to } = yearsInRange();
      if (type.value === '免繳') {
        amount.value = '0';
      } else if (from !== null) {
        const fee = feeFor(settings.fees, from, member.category, /** @type {import('../logic.js').PaymentItem} */ (item.value));
        amount.value = fee === null ? '' : String(fee);
      }
      toField.hidden = type.value !== '預繳';
      paidYearField.hidden = !(type.value === '預繳' || type.value === '補繳');
      accountField.hidden = ledgerMode.value !== 'new';
      linkField.hidden = ledgerMode.value !== 'link';
      if (from !== null && to !== null && to >= from) {
        const each = parseIntOrNull(amount.value) ?? 0;
        const join = withJoin.checked ? feeFor(settings.fees, from, member.category, '入會費') ?? 0 : 0;
        total.textContent = `合計 ${formatNumber(each * (to - from + 1) + join)} 元（${to - from + 1} 個年度${withJoin.checked ? '＋入會費' : ''}）`;
      }
    };
    for (const c of [type, item, fromYear, toYear, withJoin, ledgerMode]) {
      c.addEventListener('input', update);
    }
    amount.addEventListener('input', update);
    update();

    const submit = el('button', { type: 'submit', class: 'btn btn-primary', text: '登記繳費' });
    const form = el('form', { class: 'form', novalidate: true }, [
      el('div', { class: 'form-grid' }, [
        field('方式', type), field('項目', item), field('年度', fromYear, '民國年'), toField,
        field('每年金額（元）', amount, '依會費設定自動帶出'), paidYearField,
        field('繳費日期', paidOn.input), field('收據號', receiptNo), field('備註', note),
        checkField('同時登記當年度入會費', withJoin)
      ]),
      total,
      el('h3', { text: '收支紀錄' }),
      el('div', { class: 'form-grid' }, [field('記帳方式', ledgerMode), accountField, linkField]),
      el('div', { class: 'form-actions' }, [submit])
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const { from, to } = yearsInRange();
      if (from === null || to === null || from < 1 || to < from || to - from >= MAX_RANGE_YEARS) {
        toast(`年度請填民國年數字；預繳一次最多 ${MAX_RANGE_YEARS} 年。`, 'error');
        return;
      }
      const amountValue = amount.value.trim() === '' ? null : parseIntOrNull(amount.value);
      if (amount.value.trim() !== '' && (amountValue === null || amountValue < 0)) {
        toast('金額請填數字。', 'error');
        return;
      }
      const paidOnIso = paidOn.read();
      if (paidOnIso === null) {
        toast('繳費日期格式不正確。', 'error');
        return;
      }
      const showPaidYear = type.value === '預繳' || type.value === '補繳';
      /** @type {Payment[]} */
      const added = [];
      const skipped = [];
      /** @type {{year: number, item: import('../logic.js').PaymentItem}[]} */
      const wanted = [];
      if (withJoin.checked) {
        wanted.push({ year: from, item: '入會費' });
      }
      for (let y = from; y <= to; y += 1) {
        wanted.push({ year: y, item: /** @type {import('../logic.js').PaymentItem} */ (item.value) });
      }
      for (const w of wanted) {
        if (member.payments.some((p) => p.year === w.year && p.item === w.item)) {
          skipped.push(`${w.year}${w.item}`);
          continue;
        }
        added.push({
          year: w.year, item: w.item,
          amount: type.value === '免繳' ? 0 : (w.item === '入會費' && w.item !== item.value ? feeFor(settings.fees, w.year, member.category, '入會費') : amountValue),
          category: member.category, type: /** @type {import('../logic.js').PaymentType} */ (type.value),
          paidYear: showPaidYear ? parseIntOrNull(paidYear.value) : null, paidOn: type.value === '免繳' ? '' : paidOnIso,
          receiptNo: receiptNo.value.trim(), ledgerId: '', note: note.value.trim()
        });
      }
      if (added.length === 0) {
        toast(`${skipped.join('、')} 已有紀錄，沒有新增。`, 'error');
        return;
      }
      const sum = added.reduce((s, p) => s + (p.amount ?? 0), 0);
      /**
       * 預繳以後年度的部分記成預收，到該年度才算收入。
       * @param {string} entryDate
       * @param {{year: number, amount: number}[]} existing
       * @returns {{year: number, amount: number}[]}
       */
      const deferralsFor = (entryDate, existing) => {
        const y = rocYearOf(entryDate);
        /** @type {Map<number, number>} */
        const map = new Map(existing.map((d) => [d.year, d.amount]));
        for (const p of added) {
          if (p.year > y && (p.amount ?? 0) > 0) {
            map.set(p.year, (map.get(p.year) ?? 0) + (p.amount ?? 0));
          }
        }
        return [...map].map(([year, amount]) => ({ year, amount })).sort((a, b) => a.year - b.year);
      };
      submit.setAttribute('disabled', '');
      (async () => {
        let ledgerId = '';
        if (ledgerMode.value === 'new' && sum > 0) {
          if (!paidOnIso) {
            throw new Error('同時新增收入時，請填繳費日期。');
          }
          /** @type {Entry} */
          const entry = {
            id: newId('L'), no: nextVoucherNo(ledger, 'income', rocYearOf(paidOnIso)), date: paidOnIso, kind: 'income', amount: sum,
            account: ledgerAccount.value, toAccount: '', subject: 'I1', fund: '', grantItem: '', project: '', handler: '', payMethod: '',
            counterparty: member.name, taxId: '', voucherType: ledgerAccount.value.includes('劃撥') ? '劃撥存款單' : ledgerAccount.value === '現金袋' ? '收據' : '轉帳／存簿紀錄',
            voucherNo: receiptNo.value.trim(), voucherAmount: null, diffReason: '', advance: null, memberKey: member.key, assetKey: '',
            summary: `${member.name} ${added.map((p) => `${p.year}${p.item}`).join('、')}`, note: note.value.trim(), attachments: [],
            status: 'normal', voidReason: '', importKey: '', currency: '', foreignAmount: null, rate: '', withholding: null, inboxId: '', deferrals: deferralsFor(paidOnIso, []), feeType: '', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0
          };
          const saved = await saveEntry(entry, { isNew: true });
          ledger.push(saved);
          ledgerId = saved.id;
        } else if (ledgerMode.value === 'link') {
          const target = ledger.find((e) => e.id === ledgerLink.value);
          if (!target) {
            throw new Error('請選擇要連結的收入。');
          }
          if (target.amount !== sum && !(await confirmDialog(`收入金額 ${formatNumber(target.amount)} 元與繳費合計 ${formatNumber(sum)} 元不同，仍要連結嗎？`, { okText: '連結' }))) {
            throw new Error('已取消。');
          }
          const deferrals = deferralsFor(target.date, target.deferrals);
          if (target.subject !== 'I1' || target.memberKey !== member.key || JSON.stringify(deferrals) !== JSON.stringify(target.deferrals)) {
            const updated = await saveEntry({ ...target, subject: 'I1', memberKey: member.key, counterparty: target.counterparty || member.name, deferrals }, { reason: '連結會員繳費' });
            ledger[ledger.findIndex((e) => e.id === updated.id)] = updated;
          }
          ledgerId = target.id;
          for (const p of added) {
            p.paidOn = p.paidOn && paidOn.input.value !== toRoc(todayIso()) ? p.paidOn : target.date;
          }
        }
        const next = { ...member, payments: [...member.payments, ...added.map((p) => ({ ...p, ledgerId }))] };
        await commit(next, skipped.length ? `已登記 ${added.length} 筆；${skipped.join('、')} 已有紀錄，略過。` : `已登記 ${added.length} 筆繳費${ledgerId ? '，並記入收支' : ''}。`);
      })().catch((error) => {
        submit.removeAttribute('disabled');
        if (error?.message !== '已取消。') {
          fail(error);
        }
      });
    });
    replace(addSection, el('h2', { text: '登記繳費' }), form);
  };

  const renderRejoin = () => {
    const joinYear = input({ value: String(year), inputmode: 'numeric', maxlength: 3 });
    const newNo = input({ maxlength: 20 });
    let edited = false;
    const suggest = () => {
      const y = parseIntOrNull(joinYear.value);
      if (!edited && y !== null) {
        newNo.value = nextMemberNo(members, member.category, y, true);
      }
    };
    joinYear.addEventListener('input', suggest);
    newNo.addEventListener('input', () => {
      edited = newNo.value.trim() !== '';
    });
    suggest();
    const submit = el('button', { type: 'submit', class: 'btn', text: '辦理重新入會' });
    const form = el('form', { class: 'form', novalidate: true }, [
      el('div', { class: 'form-grid' }, [field('重新入會年度', joinYear, '民國年'), field('新會員證號碼', newNo, '自動帶出，可修改')]),
      el('p', { class: 'hint', text: '辦理後請在上方「登記繳費」勾選入會費，繳費才會記入收支。' }),
      el('div', { class: 'form-actions' }, [submit])
    ]);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const y = parseIntOrNull(joinYear.value);
      const no = newNo.value.trim();
      if (y === null || y < 1 || y > 300 || no === '') {
        toast('請填重新入會年度與新會員證號碼。', 'error');
        return;
      }
      if (members.some((m) => m.key !== member.key && m.memberNo.toUpperCase() === no.toUpperCase())) {
        toast(`會員證號碼 ${no} 已被使用。`, 'error');
        return;
      }
      const old = [member.memberNo, ...member.oldNos.split('、')].filter((x) => x !== '');
      submit.setAttribute('disabled', '');
      commit({
        ...member, memberNo: no, oldNos: [...new Set(old)].join('、'), lastJoinYear: y, rejoin: true, status: '正常', statusYear: null
      }, '已辦理重新入會。').catch((error) => {
        submit.removeAttribute('disabled');
        fail(error);
      });
    });
    replace(rejoinSection, el('h2', { text: '重新入會' }),
      el('p', { class: 'hint', text: '原本的編號會移到「舊編號」，同一人保留在同一筆資料，不會重複登記。' }), form);
  };

  const renderDanger = () => {
    const remove = el('button', { type: 'button', class: 'btn btn-danger', text: '刪除這位會員' });
    remove.addEventListener('click', () => {
      void confirmDialog(`刪除後無法復原（除非從備份還原）。會員退會、除籍或過世，請改「會籍狀態」，不要刪除。確定刪除 ${member.name}？`,
        { okText: '刪除', danger: true, requireText: '刪除' }).then((ok) => {
        if (!ok) {
          return;
        }
        deleteMember(member, '輸入錯誤')
          .then(() => window.location.assign(url('html/members.html')))
          .catch((error) => toast(`刪除失敗：${error?.message ?? error}`, 'error'));
      });
    });
    replace(dangerSection, el('h2', { text: '刪除會員' }), el('p', { class: 'hint', text: '只用於輸入錯誤的資料，刪除會記入操作紀錄。' }), remove);
  };

  const title = el('h1');
  const renderAll = () => {
    title.textContent = `${member.name}（${member.memberNo || '無編號'}）`;
    renderInfo();
    renderPayments();
    renderAddPayment();
    renderRejoin();
    renderDanger();
  };

  main.append(
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: url('html/members.html'), text: '← 會員列表' })]),
    title, infoSection, paymentSection, addSection, rejoinSection, dangerSection
  );
  renderAll();
});
