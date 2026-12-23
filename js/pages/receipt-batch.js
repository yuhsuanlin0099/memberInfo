/**
 * 批次開立收據：一行一張，全部打完一起檢查、一起開立，再一次下載 ZIP 或合併 PDF。
 */
import { startPage, url } from '../app.js';
import { saveReceipt, saveMember } from '../store.js';
import {
  RECEIPT_CATEGORIES, OTHER_CATEGORY, checkReceipt, itemsForEntry, nextReceiptNo, receiptId, makeVerifyCode,
  payMethodForAccount, unreceiptedIncome, receiptFileName, guessCategory
} from '../receipts.js';
import { receiptPdf, receiptJpeg } from '../receipt-render.js';
import { blankReceipt, getSealSet, outputButtons, uploadStubs } from '../receipt-ui.js';
import { isDriveConfigured } from '../drive.js';
import { download, zipStore } from '../export.js';
import { todayIso, toRoc, rocYearOf } from '../dates.js';
import { el, $, toast, confirmDialog, replace, queryParam, formatNumber } from '../ui.js';
import { field, input, select, dateInput, moneyInput } from '../forms.js';

/** @typedef {import('../receipts.js').Receipt} Receipt */
/** @typedef {import('../finance.js').Entry} Entry */

const MAX_ROWS = 60;

startPage('receipts', ({ members, ledger, receipts, settings }) => {
  const main = $('#main');
  const open = unreceiptedIncome(ledger, receipts, settings.opening.date);
  const remainingOf = (/** @type {string} */ id) => open.find((o) => o.entry.id === id)?.remaining ?? 0;
  const entryOptions = [{ value: '', label: '— 選擇收入 —' }, ...open.map(({ entry, remaining }) => ({
    value: entry.id, label: `${toRoc(entry.date)} ${entry.no} ${entry.counterparty || ''} ${entry.summary} ${formatNumber(remaining)} 元`
  }))];
  const catOptions = [...RECEIPT_CATEGORIES, OTHER_CATEGORY];

  const date = dateInput(todayIso());
  const defCat = select(['', ...catOptions], '');
  const defText = input({ maxlength: 30, placeholder: '例：2026 韓國秋季展' });

  /**
   * @typedef {Object} Row
   * @property {HTMLSelectElement} entry
   * @property {HTMLInputElement} title
   * @property {HTMLInputElement} taxId
   * @property {HTMLInputElement} payer
   * @property {HTMLSelectElement} cat
   * @property {HTMLInputElement} text
   * @property {ReturnType<typeof moneyInput>} amount
   * @property {HTMLInputElement} email
   * @property {HTMLElement} status
   * @property {HTMLElement} tr
   */
  /** @type {Row[]} */
  let rows = [];
  const body = el('tbody');

  /**
   * 新增一行。
   * @param {string} entryId
   */
  const addRow = (entryId) => {
    if (rows.length >= MAX_ROWS) {
      toast(`一次最多 ${MAX_ROWS} 張。`, 'error');
      return;
    }
    const row = /** @type {Row} */ ({
      entry: select(entryOptions, entryId),
      title: input({ maxlength: 40, 'aria-label': '抬頭', placeholder: '學校或姓名' }),
      taxId: input({ maxlength: 8, inputmode: 'numeric', 'aria-label': '抬頭統編', placeholder: '選填' }),
      payer: input({ maxlength: 20, 'aria-label': '繳款人', placeholder: '選填' }),
      cat: select(catOptions, OTHER_CATEGORY),
      text: input({ maxlength: 30, 'aria-label': '品項說明' }),
      amount: moneyInput(null),
      email: input({ type: 'email', maxlength: 100, 'aria-label': 'Email', placeholder: '選填' }),
      status: el('span', { class: 'hint' }),
      tr: el('tr')
    });
    row.entry.setAttribute('aria-label', '對應收入');
    row.cat.setAttribute('aria-label', '品項');
    row.amount.input.setAttribute('aria-label', '金額');
    const fill = () => {
      const e = ledger.find((x) => x.id === row.entry.value);
      if (!e) {
        return;
      }
      const item = itemsForEntry(e, members)[0];
      row.title.value = row.title.value || e.counterparty;
      row.cat.value = defCat.value || item.cat || guessCategory(e.summary);
      row.text.value = defText.value || item.text;
      row.amount.input.value = String(remainingOf(e.id) || e.amount);
    };
    row.entry.addEventListener('change', fill);
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
    remove.addEventListener('click', () => {
      rows = rows.filter((x) => x !== row);
      row.tr.remove();
    });
    replace(row.tr, ...[
      ['收入', row.entry], ['抬頭', row.title], ['統編', row.taxId], ['繳款人', row.payer], ['品項', row.cat], ['說明', row.text], ['金額', row.amount.input], ['Email', row.email]
    ].map(([label, node]) => el('td', { 'data-label': /** @type {string} */ (label) }, [/** @type {Node} */ (node)])), el('td', { 'data-label': '狀態' }, [row.status]), el('td', { 'data-label': '操作' }, [remove]));
    rows.push(row);
    body.append(row.tr);
    fill();
  };

  const applyDefaults = el('button', { type: 'button', class: 'btn btn-small', text: '套用到全部' });
  applyDefaults.addEventListener('click', () => {
    for (const row of rows) {
      if (defCat.value) {
        row.cat.value = defCat.value;
      }
      if (defText.value.trim()) {
        row.text.value = defText.value.trim();
      }
    }
  });
  const addButton = el('button', { type: 'button', class: 'btn', text: '新增一行' });
  addButton.addEventListener('click', () => addRow(''));

  /**
   * 依目前表格產生收據（含暫定號碼）並檢查。
   * @returns {{list: Receipt[], ok: boolean}}
   */
  const build = () => {
    const d = date.read() || '';
    /** @type {Receipt[]} */
    const list = [];
    let ok = rows.length > 0;
    for (const row of rows) {
      const e = ledger.find((x) => x.id === row.entry.value);
      const amount = row.amount.read() ?? 0;
      const no = d ? nextReceiptNo(receipts, rocYearOf(d), list.length) : '';
      const r = {
        ...blankReceipt(settings),
        id: no ? receiptId(no) : '', no, date: d,
        title: row.title.value.trim(), titleTaxId: row.taxId.value.trim(), payer: row.payer.value.trim(),
        items: [{ cat: row.cat.value, text: row.text.value.trim(), amount }], total: amount,
        payMethod: e ? payMethodForAccount(e.account) : '', paidOn: e?.date ?? '',
        entryIds: e ? [e.id] : [], memberKey: e?.memberKey ?? '', email: row.email.value.trim(), verify: 'XXXX-XXXX'
      };
      const result = checkReceipt(r, { ledger, receipts, pending: list });
      row.status.textContent = result.errors.length ? `✕ ${result.errors[0]}` : result.warnings.length ? `! ${result.warnings[0]}` : `✓ ${no}`;
      row.status.className = result.errors.length ? 'check-error' : result.warnings.length ? 'check-warn' : 'check-ok';
      if (result.errors.length) {
        ok = false;
      }
      list.push(r);
    }
    return { list, ok };
  };
  const checkButton = el('button', { type: 'button', class: 'btn', text: '檢查' });
  checkButton.addEventListener('click', () => {
    const { ok, list } = build();
    toast(ok ? `${list.length} 張都可以開立。` : '有錯誤，請看每一行的狀態。', ok ? 'ok' : 'error');
  });

  const resultBox = el('section', { class: 'card', hidden: true });
  const issueButton = el('button', { type: 'button', class: 'btn btn-primary btn-large', text: '全部開立' });
  issueButton.addEventListener('click', () => {
    const { list, ok } = build();
    if (!ok) {
      toast('有錯誤，請看每一行的狀態。', 'error');
      return;
    }
    void confirmDialog(`開立 ${list.length} 張收據（${list[0].no}～${list[list.length - 1].no}），合計 ${formatNumber(list.reduce((s, r) => s + r.total, 0))} 元？\n開立後內容不能修改。`, { okText: '全部開立' }).then(async (go) => {
      if (!go) {
        return;
      }
      issueButton.setAttribute('disabled', '');
      /** @type {Receipt[]} */
      let issued = [];
      try {
        for (const [i, r] of list.entries()) {
          issueButton.textContent = `開立中 ${i + 1} / ${list.length}`;
          const no = nextReceiptNo([...receipts, ...issued], rocYearOf(r.date));
          issued.push(await saveReceipt({ ...r, no, id: receiptId(no), verify: makeVerifyCode() }, { isNew: true }));
        }
      } catch (error) {
        toast(`第 ${issued.length + 1} 張開立失敗：${/** @type {any} */ (error)?.message ?? error}。已開立的 ${issued.length} 張不受影響。`, 'error');
      }
      // 會員繳費紀錄補上收據號
      for (const r of issued) {
        const m = members.find((x) => x.key === r.memberKey);
        if (m && m.payments.some((p) => p.ledgerId && r.entryIds.includes(p.ledgerId) && !p.receiptNo)) {
          const next = { ...m, payments: m.payments.map((p) => (p.ledgerId && r.entryIds.includes(p.ledgerId) && !p.receiptNo ? { ...p, receiptNo: r.no } : p)) };
          await saveMember(next).then((saved) => Object.assign(m, saved)).catch(() => undefined);
        }
      }
      if (isDriveConfigured && issued.length) {
        issueButton.textContent = '存根聯存到雲端硬碟…';
        issued = await uploadStubs(issued, (n, total) => {
          issueButton.textContent = `存根聯上傳 ${n} / ${total}`;
        }).catch((error) => {
          toast(`存根聯沒有存到雲端硬碟（${error?.message ?? error}），可到各收據頁重試。`, 'error');
          return issued;
        });
      }
      issueButton.textContent = '已開立';
      showResults(issued);
    });
  });

  /**
   * 開立結果：ZIP、合併 PDF、每張的分享按鈕。
   * @param {Receipt[]} issued
   */
  const showResults = (issued) => {
    resultBox.hidden = false;
    const zipButton = el('button', { type: 'button', class: 'btn btn-primary', text: '下載全部（ZIP：每張 PDF＋JPG）' });
    zipButton.addEventListener('click', async () => {
      zipButton.setAttribute('disabled', '');
      const seal = await getSealSet();
      const files = [];
      for (const r of issued) {
        files.push({ name: `${receiptFileName(r, '收執聯')}.pdf`, data: new Uint8Array(await (await receiptPdf([r], seal, '收執聯')).arrayBuffer()) });
        files.push({ name: `${receiptFileName(r, '收執聯')}.jpg`, data: await receiptJpeg(r, seal, '收執聯') });
      }
      download(`收據_${issued[0].no}-${issued[issued.length - 1].no}.zip`, /** @type {BlobPart} */ (zipStore(files)), 'application/zip');
      zipButton.removeAttribute('disabled');
    });
    const mergedButton = el('button', { type: 'button', class: 'btn', text: '合併 PDF（每頁兩張，方便列印）' });
    mergedButton.addEventListener('click', async () => {
      const seal = await getSealSet();
      download(`收據_${issued[0].no}-${issued[issued.length - 1].no}_合併.pdf`, await receiptPdf(issued, seal, '收執聯'), 'application/pdf');
    });
    const list = el('ol', { class: 'plain-list' });
    for (const r of issued) {
      const out = outputButtons(r, () => undefined);
      list.append(el('li', { class: 'batch-result' }, [
        el('p', {}, [el('a', { href: url(`html/receipt.html?id=${encodeURIComponent(r.id)}`), text: r.no }), el('span', { text: `　${r.title}${r.payer ? `（${r.payer}）` : ''}　${formatNumber(r.total)} 元` })]),
        out.node
      ]));
    }
    replace(resultBox, el('h2', { text: `已開立 ${issued.length} 張` }), el('div', { class: 'actions' }, [zipButton, mergedButton]), list);
    resultBox.scrollIntoView({ behavior: 'smooth' });
  };

  main.append(
    el('p', { class: 'breadcrumb' }, [el('a', { href: url('html/receipts.html'), text: '← 收據登記簿' })]),
    el('h1', { text: '批次開立收據' }),
    el('section', { class: 'card' }, [
      el('p', { class: 'hint', text: '一行一張收據，每一行對應一筆已登記的收入。全部打完按「檢查」，沒問題再「全部開立」，號碼會連續編號。' }),
      el('div', { class: 'form-grid' }, [field('開立日期', date.input), field('預設品項', defCat), field('預設說明', defText)]),
      el('div', { class: 'actions' }, [applyDefaults]),
      el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards batch-table' }, [
        el('thead', {}, [el('tr', {}, ['對應收入', '抬頭', '統編', '繳款人', '品項', '說明', '金額', 'Email', '狀態', ''].map((h) => el('th', { text: h })))]), body
      ])]),
      el('div', { class: 'actions' }, [addButton, checkButton, issueButton]),
      open.length === 0 ? el('p', { class: 'hint', text: '目前沒有還沒開收據的收入。請先到「收支」或「匯入明細」登記收入。' }) : null
    ]),
    resultBox
  );
  const preset = queryParam('entries').split(',').filter((id) => open.some((o) => o.entry.id === id));
  if (preset.length) {
    preset.forEach(addRow);
    const latest = preset.map((id) => ledger.find((e) => e.id === id)?.date ?? '').sort().at(-1) ?? '';
    if (latest > (date.read() || '')) {
      date.input.value = toRoc(latest);
    }
  } else if (open.length) {
    addRow('');
  }
});
