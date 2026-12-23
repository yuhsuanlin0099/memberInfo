/**
 * 開立電子收據／檢視收據：輸入、即時預覽、檢查、開立、輸出、補發、作廢。
 */
import { startPage, url } from '../app.js';
import { saveReceipt, saveMember, loadAudit } from '../store.js';
import {
  RECEIPT_CATEGORIES, OTHER_CATEGORY, EXTRA_ROWS, RECEIPT_PAY_METHODS, checkReceipt, itemsForEntry, nextReceiptNo, receiptId,
  makeVerifyCode, payMethodForAccount, unreceiptedIncome, receiptedAmounts, receiptFileName
} from '../receipts.js';
import { drawReceipt, receiptPdf } from '../receipt-render.js';
import { blankReceipt, getSealSet, outputButtons, uploadStubs } from '../receipt-ui.js';
import { isDriveConfigured, driveViewUrl } from '../drive.js';
import { download } from '../export.js';
import { todayIso, toRoc, rocYearOf, formatTimestamp } from '../dates.js';
import { el, $, toast, confirmDialog, replace, append, queryParam, statusBadge, formatNumber } from '../ui.js';
import { field, input, select, suggestInput, dateInput, moneyInput, checkbox } from '../forms.js';

/** @typedef {import('../receipts.js').Receipt} Receipt */
/** @typedef {import('../receipts.js').ReceiptItem} ReceiptItem */

startPage('receipts', async (snapshot) => {
  const { members, ledger, receipts, settings } = snapshot;
  const main = $('#main');
  const viewId = queryParam('id');

  // ── 檢視 ──
  if (viewId) {
    const found = receipts.find((r) => r.id === viewId);
    if (!found) {
      main.append(el('h1', { text: '找不到這張收據' }), el('a', { href: url('html/receipts.html'), text: '回收據登記簿' }));
      return;
    }
    let r = found;
    const seal = await getSealSet();
    const canvas = /** @type {HTMLCanvasElement} */ (el('canvas', { class: 'receipt-canvas', 'aria-label': `收據 ${r.no} 預覽` }));
    drawReceipt(canvas, r, seal, '收執聯', 200);
    const printImg = /** @type {HTMLImageElement} */ (el('img', { class: 'receipt-print-img', alt: `收據 ${r.no}` }));
    printImg.style.width = `${r.org.w}mm`;
    canvas.toBlob((b) => {
      if (b) {
        printImg.src = URL.createObjectURL(b);
      }
    }, 'image/jpeg', 0.92);

    const linked = r.entryIds.map((id) => ledger.find((e) => e.id === id)).filter(Boolean);
    const info = el('table', { class: 'table table-kv' }, [el('tbody', {}, [
      ['收據號碼', r.no], ['狀態', r.status === 'void' ? `作廢：${r.voidReason}` : r.reissues ? `正常（補發 ${r.reissues} 次）` : '正常'],
      ['開立日期', toRoc(r.date)], ['抬頭', `${r.title}${r.titleTaxId ? `（${r.titleTaxId}）` : ''}`], ['繳款人', r.payer || '—'],
      ['金額', `${formatNumber(r.total)} 元`], ['驗證碼', r.verify],
      ['寄送', r.sentAt ? `${formatTimestamp(r.sentAt)} 寄給 ${r.sentTo}` : '尚未標記寄出'],
      ['輸出紀錄', r.outputs.length ? r.outputs.slice(-5).map((o) => `${formatTimestamp(o.at)} ${o.kind}`).join('；') : '無'],
      ['建立', `${formatTimestamp(r.createdAt)} ${r.createdBy}`]
    ].map(([k, v]) => el('tr', {}, [el('th', { text: k }), el('td', { text: v })])))]);
    const links = el('p', {}, [
      el('span', { text: '對應收支：' }),
      ...linked.flatMap((e) => (e ? [el('a', { href: url(`html/entry.html?id=${encodeURIComponent(e.id)}`), text: `${e.no}（${formatNumber(e.amount)} 元）` }), ' '] : [])),
      r.driveId ? el('a', { href: driveViewUrl(r.driveId), target: '_blank', rel: 'noopener', text: '｜雲端硬碟存根聯' }) : null
    ]);

    const outputs = outputButtons(r, (next) => {
      r = next;
    });
    const stubButton = el('button', { type: 'button', class: 'btn btn-small', text: '下載存根聯 PDF' });
    stubButton.addEventListener('click', () => {
      void getSealSet().then((s) => receiptPdf([r], s, '存根聯')).then((pdf) => download(`${receiptFileName(r, '存根聯')}.pdf`, pdf, 'application/pdf'));
    });
    const uploadStub = el('button', { type: 'button', class: 'btn btn-small', text: '存根聯存到雲端硬碟', hidden: Boolean(r.driveId) || !isDriveConfigured });
    uploadStub.addEventListener('click', () => {
      uploadStub.setAttribute('disabled', '');
      uploadStubs([r]).then(([next]) => {
        r = next;
        toast('已存到雲端硬碟。');
        window.location.reload();
      }).catch((error) => {
        uploadStub.removeAttribute('disabled');
        toast(`上傳失敗：${error?.message ?? error}`, 'error');
      });
    });
    const sentButton = el('button', { type: 'button', class: 'btn btn-small', text: '標記已寄出' });
    sentButton.addEventListener('click', () => {
      const to = window.prompt('寄給誰（email 或 LINE 名稱）：', r.email || r.payer || r.title);
      if (!to || !to.trim()) {
        return;
      }
      saveReceipt({ ...r, sentAt: new Date().toISOString(), sentTo: to.trim().slice(0, 100) }, { action: '寄出' })
        .then(() => window.location.reload())
        .catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
    });
    const reissueButton = el('button', { type: 'button', class: 'btn btn-small', text: '補發' });
    reissueButton.addEventListener('click', () => {
      const reason = window.prompt('補發原因（例如：對方遺失）。補發用原號碼，收據上會標示「補發」：', '');
      if (!reason || !reason.trim()) {
        return;
      }
      saveReceipt({ ...r, reissues: r.reissues + 1, reissueLog: [...r.reissueLog, { at: new Date().toISOString(), reason: reason.trim() }] }, { action: '補發', reason: reason.trim() })
        .then(() => window.location.reload())
        .catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
    });
    const voidButton = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '作廢' });
    voidButton.addEventListener('click', () => {
      const reason = window.prompt('作廢原因（例如：抬頭寫錯，改開 E116-0005）。作廢後不能恢復，號碼保留：', '');
      if (!reason || !reason.trim()) {
        return;
      }
      void confirmDialog(`確定作廢收據 ${r.no}？請同時通知對方原收據不得核銷。`, { okText: '作廢', danger: true }).then((ok) => {
        if (ok) {
          saveReceipt({ ...r, status: 'void', voidReason: reason.trim() }, { action: '作廢', reason: reason.trim() })
            .then(() => window.location.reload())
            .catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
        }
      });
    });
    const reopen = el('a', { class: 'btn btn-small', href: url(`html/receipt.html?entries=${encodeURIComponent(r.entryIds.join(','))}&from=${encodeURIComponent(r.id)}`), text: '作廢後重開一張' });
    const printButton = el('button', { type: 'button', class: 'btn btn-small', text: '列印' });
    printButton.addEventListener('click', () => window.print());

    const history = el('div');
    const historyButton = el('button', { type: 'button', class: 'btn btn-small', text: '查看紀錄' });
    historyButton.addEventListener('click', () => {
      historyButton.setAttribute('disabled', '');
      loadAudit(r.id).then((records) => replace(history, el('ol', { class: 'history' }, records.map((x) => el('li', {}, [
        el('strong', { text: `${formatTimestamp(x.at)} ${x.action}` }), el('span', { class: 'hint', text: ` ${x.by}${x.reason ? `｜${x.reason}` : ''}` })
      ]))))).catch((error) => toast(`讀取失敗：${error?.message ?? error}`, 'error'));
    });

    append(main,
      el('p', { class: 'breadcrumb no-print' }, [el('a', { href: url('html/receipts.html'), text: '← 收據登記簿' })]),
      el('div', { class: 'section-head no-print' }, [el('h1', { text: `收據 ${r.no}` }), statusBadge(r.status === 'void' ? '作廢' : '正常')]),
      r.status === 'void' ? el('div', { class: 'notice notice-danger no-print', text: `已作廢：${r.voidReason}。請勿再寄出這張收據。` }) : null,
      el('section', { class: 'card no-print' }, [el('div', { class: 'receipt-preview' }, [canvas])]),
      printImg,
      r.status === 'void' ? null : el('section', { class: 'card no-print' }, [el('h2', { text: '寄給對方' }), outputs.node]),
      el('section', { class: 'card no-print' }, [
        el('h2', { text: '收據資料' }), info, links,
        el('div', { class: 'actions' }, [printButton, stubButton, uploadStub, r.status === 'void' ? null : sentButton, r.status === 'void' ? null : reissueButton, r.status === 'void' ? reopen : voidButton])
      ]),
      el('section', { class: 'card no-print' }, [el('h2', { text: '操作紀錄' }), historyButton, history])
    );
    return;
  }

  // ── 新增 ──
  const today = todayIso();
  const open = unreceiptedIncome(ledger, receipts, settings.opening.date);
  const preset = queryParam('entries').split(',').filter(Boolean);
  const fromReceipt = receipts.find((x) => x.id === queryParam('from'));
  const done = receiptedAmounts(receipts, ledger);

  /** 可選的收入：還沒開完的，加上網址指定的。 */
  const choices = [...open.map((o) => o.entry), ...preset.map((id) => ledger.find((e) => e.id === id)).filter((e) => e && !open.some((o) => o.entry.id === e.id))]
    .filter((e) => e !== undefined)
    .map((e) => /** @type {import('../finance.js').Entry} */ (e));
  /** @type {Map<string, HTMLInputElement>} */
  const entryChecks = new Map();
  const search = input({ type: 'search', placeholder: '搜尋姓名、摘要、金額', 'aria-label': '搜尋收入' });
  const entryList = el('div', { class: 'pick-list' });
  const renderChoices = () => {
    const q = search.value.trim();
    replace(entryList, ...choices.filter((e) => !q || `${e.no} ${e.summary} ${e.counterparty} ${e.amount} ${e.project}`.includes(q) || preset.includes(e.id) || entryChecks.get(e.id)?.checked).slice(0, 60).map((e) => {
      let box = entryChecks.get(e.id);
      if (!box) {
        box = checkbox(preset.includes(e.id));
        box.addEventListener('change', () => fillFromEntries());
        entryChecks.set(e.id, box);
      }
      const rest = e.amount - (done.get(e.id) ?? 0);
      return el('label', { class: 'pick' }, [box, el('span', {
        text: `${toRoc(e.date)}｜${e.no}｜${e.counterparty || '—'}｜${e.summary}｜${formatNumber(e.amount)} 元${rest !== e.amount ? `（尚未開 ${formatNumber(rest)} 元）` : ''}`
      })]);
    }));
    if (choices.length === 0) {
      entryList.append(el('p', { class: 'hint', text: '沒有還沒開收據的收入。請先到「收支」登記收入，再回來開收據。' }));
    }
  };
  search.addEventListener('input', renderChoices);

  const date = dateInput(today);
  const titleIn = suggestInput('dl-title', [...receipts.map((x) => x.title), ...members.map((m) => m.name)], fromReceipt?.title ?? '', { maxlength: 40, placeholder: '例：亞洲大學' });
  const taxIdIn = input({ value: fromReceipt?.titleTaxId ?? '', maxlength: 8, inputmode: 'numeric', placeholder: '學校統編（選填）' });
  const payerIn = suggestInput('dl-payer', [...receipts.map((x) => x.payer), ...members.map((m) => m.name)], fromReceipt?.payer ?? '', { maxlength: 20, placeholder: '例：林○○老師' });
  const emailIn = input({ type: 'email', value: fromReceipt?.email ?? '', maxlength: 100 });
  const methodIn = select(['', ...RECEIPT_PAY_METHODS], '');
  const paidOn = dateInput('');
  const noteIn = input({ maxlength: 60, value: fromReceipt?.note ?? '', placeholder: '印在收據上（選填）' });

  /** 固定品項 */
  const catRows = RECEIPT_CATEGORIES.map((cat) => {
    const on = checkbox(false);
    const text = input({ maxlength: 30, placeholder: '說明，例：2026 韓國秋季展', 'aria-label': `${cat} 說明` });
    const amount = moneyInput(null);
    amount.input.setAttribute('aria-label', `${cat} 金額`);
    return { cat, on, text, amount };
  });
  /** 其他品項 */
  const otherRows = Array.from({ length: EXTRA_ROWS - 1 }, (_, i) => {
    const text = input({ maxlength: 30, placeholder: `其他品項 ${i + 1}`, 'aria-label': `其他品項 ${i + 1}` });
    const amount = moneyInput(null);
    amount.input.setAttribute('aria-label', `其他品項 ${i + 1} 金額`);
    return { text, amount };
  });

  /**
   * 依勾選的收入帶入品項、收款方式、日期、抬頭。
   */
  const fillFromEntries = () => {
    const chosen = choices.filter((e) => entryChecks.get(e.id)?.checked);
    if (chosen.length === 0) {
      return;
    }
    /** @type {ReceiptItem[]} */
    const items = chosen.flatMap((e) => {
      const list = itemsForEntry(e, members);
      const rest = e.amount - (done.get(e.id) ?? 0);
      const sum = list.reduce((s, x) => s + x.amount, 0);
      return rest < sum && list.length === 1 ? [{ ...list[0], amount: rest }] : list;
    });
    for (const row of catRows) {
      const hit = items.filter((x) => x.cat === row.cat);
      row.on.checked = hit.length > 0;
      row.text.value = [...new Set(hit.map((x) => x.text).filter(Boolean))].join('、');
      row.amount.input.value = hit.length ? String(hit.reduce((s, x) => s + x.amount, 0)) : '';
    }
    const others = items.filter((x) => x.cat === OTHER_CATEGORY);
    otherRows.forEach((row, i) => {
      row.text.value = others[i]?.text ?? '';
      row.amount.input.value = others[i] ? String(others[i].amount) : '';
    });
    const latest = chosen.map((e) => e.date).sort().at(-1) ?? '';
    paidOn.input.value = toRoc(latest);
    methodIn.value = payMethodForAccount(chosen[0].account);
    if (!titleIn.input.value) {
      titleIn.input.value = chosen[0].counterparty;
    }
    if (date.read() && latest > (date.read() ?? '')) {
      date.input.value = toRoc(latest);
    }
    refresh();
  };

  /** @returns {Receipt} */
  const readForm = () => {
    const r = blankReceipt(settings);
    const d = date.read() || '';
    /** @type {ReceiptItem[]} */
    const items = [];
    for (const row of catRows) {
      if (row.on.checked) {
        items.push({ cat: row.cat, text: row.text.value.trim(), amount: row.amount.read() ?? 0 });
      }
    }
    for (const row of otherRows) {
      if (row.text.value.trim() || row.amount.input.value.trim()) {
        items.push({ cat: OTHER_CATEGORY, text: row.text.value.trim(), amount: row.amount.read() ?? 0 });
      }
    }
    const entryIds = choices.filter((e) => entryChecks.get(e.id)?.checked).map((e) => e.id);
    const memberKey = entryIds.map((id) => ledger.find((e) => e.id === id)?.memberKey).find(Boolean) ?? '';
    const no = d ? nextReceiptNo(receipts, rocYearOf(d)) : '';
    return {
      ...r,
      id: no ? receiptId(no) : '',
      no,
      date: d,
      title: titleIn.input.value.trim(),
      titleTaxId: taxIdIn.value.trim(),
      payer: payerIn.input.value.trim(),
      items,
      total: items.reduce((s, x) => s + x.amount, 0),
      payMethod: methodIn.value,
      paidOn: paidOn.read() || '',
      entryIds,
      memberKey,
      note: noteIn.value.trim(),
      email: emailIn.value.trim(),
      verify: 'XXXX-XXXX'
    };
  };

  const preview = /** @type {HTMLCanvasElement} */ (el('canvas', { class: 'receipt-canvas', 'aria-label': '收據預覽' }));
  const checks = el('div', { class: 'checks', 'aria-live': 'polite' });
  const seal = await getSealSet();
  let timer = 0;
  const runChecks = () => {
    const r = readForm();
    const result = checkReceipt(r, { ledger, receipts });
    if (date.input.value.trim() && !date.read()) {
      result.errors.unshift('開立日期格式不正確。');
    }
    replace(checks,
      ...result.errors.map((t) => el('p', { class: 'check check-error', text: `✕ ${t}` })),
      ...result.warnings.map((t) => el('p', { class: 'check check-warn', text: `! ${t}` })),
      result.errors.length + result.warnings.length === 0 ? el('p', { class: 'check check-ok', text: '✓ 可以開立。' }) : null);
    return { r, result };
  };
  const refresh = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      const { r } = runChecks();
      drawReceipt(preview, { ...r, no: r.no || 'E000-0000', title: r.title || '（抬頭）' }, seal, '收執聯', 110);
    }, 150);
  };

  const issueButton = el('button', { type: 'submit', class: 'btn btn-primary btn-large', text: '開立收據' });
  const form = el('form', { class: 'form', novalidate: true }, [
    el('section', { class: 'card' }, [
      el('h2', { text: '1. 選擇對應的收入' }),
      el('p', { class: 'hint', text: '收據一定要對應已登記的收入。一筆收入可以分開多張收據，多筆收入也可以合開一張。' }),
      search, entryList,
      el('p', { class: 'hint' }, [el('span', { text: '收入還沒登記？' }), el('a', { href: url('html/entry.html?kind=income'), text: '先新增收入' })])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '2. 收據內容' }),
      el('div', { class: 'form-grid' }, [
        field('抬頭', titleIn.input, '學校名稱或繳款人姓名'), field('抬頭統一編號', taxIdIn),
        field('繳款人', payerIn.input, '代表學校繳費的老師，會印在品項下方'), field('開立日期', date.input, '不能早於收款日期'),
        field('收款方式', methodIn), field('收款日期', paidOn.input)
      ]),
      el('h3', { text: '品項（勾選並填金額）' }),
      el('div', { class: 'receipt-items' }, [
        ...catRows.map((row) => el('div', { class: 'receipt-item' }, [el('label', { class: 'check-label' }, [row.on, el('span', { text: row.cat })]), row.text, row.amount.input])),
        ...otherRows.map((row) => el('div', { class: 'receipt-item' }, [el('span', { class: 'check-label', text: '其他' }), row.text, row.amount.input]))
      ]),
      el('div', { class: 'form-grid' }, [field('備註', noteIn), field('對方 Email（寄送用）', emailIn)])
    ]),
    el('section', { class: 'card' }, [el('h2', { text: '3. 預覽' }), el('div', { class: 'receipt-preview' }, [preview]), checks]),
    el('div', { class: 'form-actions' }, [el('a', { class: 'btn', href: url('html/receipts.html'), text: '取消' }), issueButton])
  ]);
  form.addEventListener('input', refresh);
  form.addEventListener('change', refresh);
  for (const row of catRows) {
    row.amount.input.addEventListener('input', () => {
      if (row.amount.input.value.trim()) {
        row.on.checked = true;
      }
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const { r, result } = runChecks();
    if (result.errors.length > 0) {
      toast(result.errors[0], 'error');
      return;
    }
    const message = `${result.warnings.length ? `提醒：\n${result.warnings.join('\n')}\n\n` : ''}開立 ${r.no}「${r.title}」${formatNumber(r.total)} 元？\n開立後內容不能修改，寫錯只能作廢後重開。`;
    void confirmDialog(message, { okText: '開立' }).then(async (ok) => {
      if (!ok) {
        return;
      }
      issueButton.setAttribute('disabled', '');
      try {
        const saved = await saveReceipt({ ...r, verify: makeVerifyCode() }, { isNew: true });
        // 會員繳費紀錄補上收據號
        const member = members.find((m) => m.key === saved.memberKey);
        if (member && member.payments.some((p) => p.ledgerId && saved.entryIds.includes(p.ledgerId) && !p.receiptNo)) {
          await saveMember({ ...member, payments: member.payments.map((p) => (p.ledgerId && saved.entryIds.includes(p.ledgerId) && !p.receiptNo ? { ...p, receiptNo: saved.no } : p)) })
            .catch(() => toast('收據已開立，但會員繳費紀錄的收據號沒有更新。', 'error'));
        }
        if (isDriveConfigured) {
          await uploadStubs([saved]).catch((error) => toast(`收據已開立，存根聯沒有存到雲端硬碟（${error?.message ?? error}），可在收據頁重試。`, 'error'));
        }
        toast(`已開立 ${saved.no}`);
        window.location.assign(url(`html/receipt.html?id=${encodeURIComponent(saved.id)}`));
      } catch (error) {
        issueButton.removeAttribute('disabled');
        toast(`開立失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
      }
    });
  });

  append(main,
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: url('html/receipts.html'), text: '← 收據登記簿' })]),
    el('h1', { text: '開立電子收據' }),
    fromReceipt ? el('div', { class: 'notice notice-warn', text: `依作廢的 ${fromReceipt.no} 重開，內容已帶入，請修正後開立。` }) : null,
    titleIn.list, payerIn.list,
    form
  );
  renderChoices();
  if (preset.length) {
    fillFromEntries();
  }
  refresh();
});
