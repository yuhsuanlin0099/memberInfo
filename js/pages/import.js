/**
 * 匯入郵局存簿、郵政劃撥交易明細：貼上 → 解析 → 確認科目與會員 → 建立收支。
 */
import { startPage, url } from '../app.js';
import {
  parsePassbook, parseGiro, suggestForRow, normalizeRef, nextVoucherNo, KIND_LABELS, guessFeeShortfall, FEE_SUBJECT, parseLineMessage
} from '../finance.js';
import { feeFor, CATEGORIES } from '../logic.js';
import { saveEntry, saveSettings, newId } from '../store.js';
import { toRoc, rocYearOf } from '../dates.js';
import { el, $, toast, replace, formatNumber } from '../ui.js';
import { field, select, input, textarea, checkbox } from '../forms.js';

/** @typedef {import('../finance.js').Entry} Entry */
/** @typedef {import('../finance.js').ImportRow} ImportRow */

startPage('import', ({ members, ledger, settings }) => {
  const bankAccounts = settings.accounts.filter((a) => a !== '現金袋');
  const account = select(bankAccounts, bankAccounts[0] ?? '');
  const paste = textarea('', 10);
  paste.setAttribute('placeholder', '在網路郵局的交易明細頁面，選取整個表格後複製，貼到這裡。');
  const parseButton = el('button', { type: 'button', class: 'btn btn-primary', text: '解析' });
  const preview = el('div');
  const memberOptions = members.map((m) => `${m.key} ${m.name}${m.memberNo ? ` ${m.memberNo}` : ''}`);
  const memberList = el('datalist', { id: 'dl-import-member' }, memberOptions.map((o) => el('option', { value: o })));
  const subjectOptions = (/** @type {string} */ kind) => [{ value: '', label: '— 科目 —' }, ...settings.subjects
    .filter((s) => (kind === 'income' ? s.kind === 'income' || s.kind === 'balance' : kind === 'expense' ? s.kind === 'expense' || s.kind === 'balance' : false))
    .map((s) => ({ value: s.code, label: s.name }))];
  const existingKeys = new Set(ledger.map((e) => e.importKey).filter(Boolean));
  /**
   * 可能的應收金額：會費（各類別、入會費＋常年會費組合）＋設定的常見金額。
   * @param {string} iso
   * @returns {number[]}
   */
  const expectedAmounts = (iso) => {
    const y = rocYearOf(iso);
    /** @type {number[]} */
    const out = [];
    for (const c of /** @type {readonly import('../logic.js').Category[]} */ (CATEGORIES)) {
      const join = feeFor(settings.fees, y, c, '入會費') ?? 0;
      const annual = feeFor(settings.fees, y, c, '常年會費') ?? 0;
      for (const n of [1, 2, 3]) {
        if (annual) {
          out.push(annual * n, annual * n + join);
        }
      }
    }
    return out.filter((x) => x > 0);
  };

  parseButton.addEventListener('click', () => {
    const acct = account.value;
    const rows = acct.includes('劃撥') ? parseGiro(paste.value, acct) : parsePassbook(paste.value, acct);
    if (rows.length === 0) {
      replace(preview, el('p', { class: 'warning', text: '沒有解析到交易。請確認是從網路郵局的交易明細表格複製，並選對帳戶。' }));
      return;
    }
    /** @type {{row: ImportRow, include: HTMLInputElement, kind: HTMLSelectElement, subject: HTMLSelectElement, toAccount: HTMLSelectElement, member: HTMLInputElement, party: HTMLInputElement, summary: HTMLInputElement, remember: HTMLInputElement, split: HTMLInputElement|null, fee: number}[]} */
    const items = [];
    const tbody = el('tbody');
    for (const row of rows) {
      const s = suggestForRow(row, members, settings.payerMap, settings.accounts);
      const dup = existingKeys.has(row.importKey);
      const beforeOpening = row.date <= settings.opening.date;
      const include = checkbox(!dup && !beforeOpening);
      const kind = select([{ value: 'income', label: '收入' }, { value: 'expense', label: '支出' }, { value: 'transfer', label: '轉帳' }], s.kind);
      const subject = select(subjectOptions(s.kind), s.subject);
      const toAccount = select(['', ...settings.accounts.filter((a) => a !== row.account)], s.toAccount);
      const member = input({ list: 'dl-import-member', value: s.memberKey ? memberOptions.find((o) => o.startsWith(`${s.memberKey} `)) ?? '' : '', placeholder: '會員（可空白）' });
      const party = input({ value: s.counterparty, placeholder: '對象', maxlength: 60 });
      const summary = input({ value: s.summary, maxlength: 100 });
      const remember = checkbox(false);
      const guess = row.direction === 'in' && s.subject !== 'I2' ? guessFeeShortfall(row.amount, expectedAmounts(row.date)) : null;
      const split = guess ? checkbox(false) : null;
      const refreshKind = () => {
        replace(subject, ...subjectOptions(kind.value).map((o) => el('option', { value: o.value, text: o.label })));
        subject.hidden = kind.value === 'transfer';
        toAccount.hidden = kind.value !== 'transfer';
      };
      kind.addEventListener('input', refreshKind);
      refreshKind();
      subject.value = s.subject;
      items.push({ row, include, kind, subject, toAccount, member, party, summary, remember, split, fee: guess?.fee ?? 0 });
      tbody.append(el('tr', { class: dup ? 'is-void' : null }, [
        el('td', { 'data-label': '匯入' }, [include, dup ? el('small', { class: 'hint', text: ' 已匯入過' }) : beforeOpening ? el('small', { class: 'hint', text: ' 期初之前（已含在期初餘額）' }) : null]),
        el('td', { 'data-label': '日期', text: `${toRoc(row.date)} ${row.time}` }),
        el('td', { 'data-label': '金額', class: 'num', text: `${row.direction === 'in' ? '+' : '−'}${formatNumber(row.amount)}` }),
        el('td', { 'data-label': '明細' }, [
          el('div', { text: row.summary }),
          row.memo ? el('div', { class: 'hint', text: `附言：${row.memo}` }) : null,
          row.ref ? el('div', { class: 'hint', text: `對方：${row.ref}` }) : null,
          split && guess ? el('label', { class: 'field-check small fee-guess' }, [split, el('span', { text: `少了 ${guess.fee} 元，可能被扣手續費：拆成收入 ${formatNumber(guess.expected)} ＋ 手續費支出 ${guess.fee}` })]) : null
        ]),
        el('td', { 'data-label': '類別' }, [kind]),
        el('td', { 'data-label': '科目' }, [subject, toAccount]),
        el('td', { 'data-label': '會員／對象' }, [member, party, row.ref ? el('label', { class: 'field-check small' }, [remember, el('span', { text: '記住這個帳號' })]) : null]),
        el('td', { 'data-label': '摘要' }, [summary])
      ]));
    }
    const create = el('button', { type: 'button', class: 'btn btn-primary btn-large', text: '建立勾選的收支' });
    const status = el('p', { class: 'hint', 'aria-live': 'polite' });
    create.addEventListener('click', async () => {
      const chosen = items.filter((i) => i.include.checked);
      const missing = chosen.find((i) => (i.kind.value === 'transfer' ? !i.toAccount.value : !i.subject.value) || !i.summary.value.trim());
      if (chosen.length === 0) {
        toast('沒有勾選任何一筆。', 'error');
        return;
      }
      if (missing) {
        toast(`${toRoc(missing.row.date)} ${formatNumber(missing.row.amount)} 元：請選科目（或轉入帳戶）並填摘要。`, 'error');
        return;
      }
      create.setAttribute('disabled', '');
      const working = [...ledger];
      const payerMap = { ...settings.payerMap };
      let done = 0;
      try {
        for (const i of chosen) {
          const kind = /** @type {'income'|'expense'|'transfer'} */ (i.kind.value);
          const memberKey = members.some((m) => m.key === i.member.value.split(' ')[0]) ? i.member.value.split(' ')[0] : '';
          const outgoing = kind !== 'income';
          const splitFee = kind === 'income' && i.split?.checked ? i.fee : 0;
          /** @type {Entry} */
          const entry = {
            id: newId('L'), no: nextVoucherNo(working, kind, rocYearOf(i.row.date)), date: i.row.date, kind, amount: i.row.amount + splitFee,
            account: i.row.account, toAccount: kind === 'transfer' ? i.toAccount.value : '', subject: kind === 'transfer' ? '' : i.subject.value,
            fund: '', grantItem: '', project: '', handler: '', payMethod: outgoing ? '轉帳／匯款' : '', counterparty: i.party.value.trim() || (memberKey ? members.find((m) => m.key === memberKey)?.name ?? '' : ''),
            taxId: '', voucherType: i.row.account.includes('劃撥') ? '劃撥存款單' : '轉帳／存簿紀錄', voucherNo: '', voucherAmount: null, diffReason: '',
            advance: null, memberKey: kind === 'income' ? memberKey : '', assetKey: '', summary: i.summary.value.trim(),
            note: [`匯入自${i.row.account}明細`, i.row.memo ? `附言：${i.row.memo}` : '', i.row.ref ? `對方：${i.row.ref}` : ''].filter(Boolean).join('；'),
            attachments: [], status: 'normal', voidReason: '', importKey: i.row.importKey, currency: '', foreignAmount: null, rate: '', withholding: null, inboxId: '', deferrals: [], feeType: '', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0
          };
          if (splitFee) {
            entry.note += `；實收 ${formatNumber(i.row.amount)} 元，手續費 ${splitFee} 元另列支出`;
          }
          await saveEntry(entry, { isNew: true, action: '匯入' });
          working.push(entry);
          if (splitFee) {
            /** @type {Entry} */
            const feeEntry = {
              ...entry, id: newId('L'), no: nextVoucherNo(working, 'expense', rocYearOf(i.row.date)), kind: 'expense', amount: splitFee,
              subject: FEE_SUBJECT, memberKey: '', payMethod: '轉帳／匯款', summary: `收款被扣手續費（${entry.counterparty || entry.summary}）`.slice(0, 100),
              note: `匯入時拆分；同筆入帳 ${formatNumber(i.row.amount)} 元`, importKey: `${i.row.importKey}#fee`, feeType: '收款', deferrals: []
            };
            await saveEntry(feeEntry, { isNew: true, action: '匯入' });
            working.push(feeEntry);
          }
          if (i.remember.checked && i.row.ref) {
            payerMap[normalizeRef(i.row.ref)] = memberKey || i.party.value.trim();
          }
          done += 1;
          status.textContent = `已建立 ${done} / ${chosen.length} 筆…`;
        }
        if (JSON.stringify(payerMap) !== JSON.stringify(settings.payerMap)) {
          await saveSettings({ ...settings, payerMap }, '帳號對應');
        }
        toast(`已建立 ${done} 筆收支。`);
        window.location.assign(url(`html/ledger.html?account=${encodeURIComponent(account.value)}`));
      } catch (error) {
        create.removeAttribute('disabled');
        toast(`第 ${done + 1} 筆建立失敗：${/** @type {any} */ (error)?.message ?? error}（前 ${done} 筆已建立）`, 'error');
      }
    });
    replace(preview,
      el('p', { class: 'result-count', text: `解析到 ${rows.length} 筆：${rows.filter((r) => existingKeys.has(r.importKey)).length} 筆已匯入過、${rows.filter((r) => r.date <= settings.opening.date).length} 筆在期初日（${toRoc(settings.opening.date)}）之前，這些預設不勾。請確認科目與會員。` }),
      el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards table-inputs' }, [
        el('thead', {}, [el('tr', {}, ['匯入', '日期', '金額', '明細', '類別', '科目', '會員／對象', '摘要'].map((h) => el('th', { scope: 'col', text: h })))]),
        tbody
      ])]),
      el('p', { class: 'hint', text: '會費收入建立後，請到該會員的頁面「登記繳費」並選「連結既有收入」，會員名冊與收支就會一致。' }),
      el('div', { class: 'form-actions' }, [status, create])
    );
  });

  $('#main').append(
    el('h1', { text: '匯入交易明細' }),
    el('section', { class: 'card' }, [
      el('ol', { class: 'plain-list' }, [
        el('li', { text: '登入網路郵局（存簿）或劃撥業務 E 化服務網（劃撥），打開交易明細。' }),
        el('li', { text: '用滑鼠選取整個明細表格（從標題列到最後一筆），按複製。' }),
        el('li', { text: '選擇帳戶、貼到下面，按「解析」。' }),
        el('li', { text: '確認每一筆的科目與會員後，按「建立勾選的收支」。已匯入過的會自動跳過。' })
      ]),
      el('div', { class: 'form-grid' }, [field('帳戶', account)]),
      field('貼上明細', paste),
      el('div', { class: 'form-actions' }, [parseButton]),
      el('p', { class: 'hint', text: `劃撥存款的手續費會變成一筆「${KIND_LABELS.expense}」。存簿的收支方向依結存金額判斷。帳密由你自己登入，本網站不會保存。` })
    ]),
    lineSection(),
    memberList,
    preview
  );

  /**
   * 貼上 LINE 繳費訊息 → 解析日期、金額、姓名、帳號末五碼 → 帶入新增收入。
   * 訊息只在這台電腦解析，不會上傳。
   * @returns {HTMLElement}
   */
  function lineSection() {
    const box = textarea('', 4);
    box.setAttribute('placeholder', '例如：老師您好，我是王小明，已匯款 1,000 元會費，帳號末五碼 12345，12/20 轉帳');
    const out = el('div');
    const go = el('button', { type: 'button', class: 'btn', text: '整理' });
    go.addEventListener('click', () => {
      const r = parseLineMessage(box.value, members);
      if (!r.amount) {
        replace(out, el('p', { class: 'warning', text: '沒有找到金額，請直接到新增收入手動填寫。' }));
        return;
      }
      const q = new URLSearchParams({ kind: 'income', amount: String(r.amount), subject: r.subject, summary: r.summary });
      if (r.date) {
        q.set('date', r.date);
      }
      if (r.memberKey) {
        q.set('memberKey', r.memberKey);
      }
      if (r.counterparty) {
        q.set('counterparty', r.counterparty);
      }
      const matches = r.last5 ? ledger.filter((e) => e.kind === 'income' && e.amount === r.amount && e.note.includes(r.last5)) : [];
      replace(out,
        el('dl', { class: 'kv' }, [
          el('dt', { text: '日期' }), el('dd', { text: r.date ? toRoc(r.date) : '（沒寫，請自己填）' }),
          el('dt', { text: '金額' }), el('dd', { text: `${formatNumber(r.amount)} 元` }),
          el('dt', { text: '繳款人' }), el('dd', { text: r.counterparty || '（沒找到）' }),
          el('dt', { text: '帳號末五碼' }), el('dd', { text: r.last5 || '—' }),
          el('dt', { text: '猜測科目' }), el('dd', { text: settings.subjects.find((x) => x.code === r.subject)?.name ?? '—' })
        ]),
        matches.length ? el('p', { class: 'warning', text: `已有 ${matches.length} 筆金額相同、備註含末五碼的收入，可能已經匯入過明細。` }) : null,
        el('div', { class: 'form-actions' }, [el('a', { class: 'btn btn-primary', href: url(`html/entry.html?${q}`), text: '帶入新增收入' })]),
        el('p', { class: 'hint', text: '建議等郵局明細匯入時再一起入帳，避免重複；LINE 訊息只當作對帳線索。' })
      );
    });
    return el('section', { class: 'card' }, [
      el('h2', { text: '貼上 LINE 繳費訊息' }),
      el('p', { class: 'hint', text: '把會員傳來的 LINE 訊息複製貼上，幫你抓出日期、金額、姓名。只在這台裝置整理，不會存下原文。' }),
      field('訊息', box), el('div', { class: 'form-actions' }, [go]), out
    ]);
  }
});
