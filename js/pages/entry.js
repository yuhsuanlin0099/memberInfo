/**
 * 新增／編輯一筆收支：輸入表單、即時檢查、憑證照片上傳、作廢、鎖定與解鎖、修改歷史、離線草稿。
 */
import { startPage, url } from '../app.js';
import { ORG_TAX_ID } from '../firebase-config.js';
import {
  KIND_LABELS, PAY_METHODS, VOUCHER_TYPES, REFUND_ITEM, WITHHOLDING_TYPES, FEE_TYPES, FEE_SUBJECT, findSubject, nextVoucherNo, checkEntry, lockReason
} from '../finance.js';
import { saveEntry, saveInbox, newId, loadAudit, logAction, ConflictError } from '../store.js';
import { receiptsForEntry, receiptedAmounts } from '../receipts.js';
import { isDriveConfigured, hasToken, getToken, ensureFolder, uploadFile, prepareUpload, makeThumbnail, safeFileName, driveViewUrl, ROOT_FOLDER } from '../drive.js';
import { todayIso, toRoc, rocYearOf, formatTimestamp } from '../dates.js';
import { el, $, toast, confirmDialog, replace, append, queryParam, statusBadge, formatNumber } from '../ui.js';
import { field, input, textarea, select, suggestInput, dateInput, moneyInput, checkbox, checkField } from '../forms.js';

/** @typedef {import('../finance.js').Entry} Entry */
/** @typedef {import('../finance.js').EntryKind} EntryKind */

const DRAFT_KEY = 'memberInfo.drafts.v1';
const LAST_KEY = 'memberInfo.lastEntry.v1';

/**
 * 常用範本：一鍵帶入類別、科目、摘要等。
 * @type {Readonly<Record<string, {label: string, kind: EntryKind, fields: Partial<Entry>, withhold?: boolean}>>}
 */
export const TEMPLATES = Object.freeze({
  fee: { label: '會費收入', kind: 'income', fields: { subject: 'I1', summary: '常年會費' } },
  exhibit: { label: '參展費收入', kind: 'income', fields: { subject: 'I3', summary: '參展費' } },
  journal: { label: '學報審查／刊登費收入', kind: 'income', fields: { subject: 'I4', summary: '學報審查及刊登費' } },
  speaker: { label: '講師費支出（扣繳）', kind: 'expense', fields: { voucherType: '領據', summary: '講師費' }, withhold: true },
  bankfee: { label: '匯款手續費', kind: 'expense', fields: { subject: FEE_SUBJECT, summary: '匯款手續費', feeType: '付款' } }
});

/**
 * 上次新增時選的帳戶、經手人等（只存在這台裝置）。
 * @returns {Record<string, Partial<Entry>>}
 */
function readLast() {
  try {
    return JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}');
  } catch {
    return {};
  }
}
/** 本頁面已解鎖的鎖定原因（只在這次開啟有效）。 */
let unlocked = false;

/** @returns {Entry[]} */
function readDrafts() {
  try {
    const list = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** @param {Entry[]} list */
function writeDrafts(list) {
  if (list.length === 0) {
    localStorage.removeItem(DRAFT_KEY);
  } else {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(list));
  }
}

/**
 * 空白收支。
 * @param {EntryKind} kind
 * @returns {Entry}
 */
function blankEntry(kind) {
  return {
    id: newId('L'), no: '', date: todayIso(), kind, amount: 0, account: '', toAccount: '', subject: '', fund: '', grantItem: '',
    project: '', handler: '', payMethod: kind === 'expense' ? '轉帳／匯款' : '', counterparty: '', taxId: '', voucherType: '',
    voucherNo: '', voucherAmount: null, diffReason: '', advance: null, memberKey: '', assetKey: '', summary: '', note: '',
    attachments: [], status: 'normal', voidReason: '', importKey: '', currency: '', foreignAmount: null, rate: '', withholding: null, inboxId: '', deferrals: [], feeType: '', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0
  };
}

const CURRENCIES = Object.freeze(['', 'USD', 'KRW', 'JPY', 'EUR', 'CNY', 'HKD', 'GBP', 'SGD', 'THB']);

startPage('ledger', ({ members, ledger, grants, receipts, inbox, settings }) => {
  const main = $('#main');
  const editId = queryParam('id');
  const existing = editId ? ledger.find((e) => e.id === editId) : undefined;
  if (editId && !existing) {
    main.append(el('h1', { text: '找不到這筆收支' }), el('a', { href: url('html/ledger.html'), text: '回收支明細' }));
    return;
  }
  const isNew = !existing;
  /** @type {Entry} */
  let entry;
  if (existing) {
    entry = structuredClone(existing);
  } else {
    const kindParam = /** @type {EntryKind} */ (['income', 'expense', 'transfer', 'adjust'].includes(queryParam('kind')) ? queryParam('kind') : 'expense');
    entry = blankEntry(kindParam);
    const copyFrom = queryParam('copy') ? ledger.find((e) => e.id === queryParam('copy')) : undefined;
    if (copyFrom) {
      Object.assign(entry, {
        kind: copyFrom.kind, account: copyFrom.account, toAccount: copyFrom.toAccount, subject: copyFrom.subject, fund: copyFrom.fund,
        grantItem: copyFrom.grantItem, project: copyFrom.project, handler: copyFrom.handler, payMethod: copyFrom.payMethod,
        counterparty: copyFrom.counterparty, taxId: copyFrom.taxId, voucherType: copyFrom.voucherType, summary: copyFrom.summary
      });
    }
    const tpl = TEMPLATES[queryParam('tpl')];
    if (!copyFrom && tpl) {
      entry = blankEntry(tpl.kind);
      Object.assign(entry, tpl.fields);
      if (tpl.withhold) {
        entry.withholding = { type: '', gross: 0, tax: 0, nhi: 0 };
      }
    }
    if (!copyFrom) {
      const last = readLast()[entry.kind] ?? {};
      for (const k of /** @type {const} */ (['account', 'handler', 'payMethod', 'project'])) {
        if (last[k] && !entry[k]) {
          entry[k] = /** @type {string} */ (last[k]);
        }
      }
    }
    for (const k of /** @type {const} */ (['subject', 'account', 'memberKey', 'summary', 'counterparty', 'fund', 'project'])) {
      if (queryParam(k)) {
        entry[k] = queryParam(k);
      }
    }
    if (/^\d+$/u.test(queryParam('amount'))) {
      entry.amount = Number(queryParam('amount'));
    }
    if (/^\d{4}-\d{2}-\d{2}$/u.test(queryParam('date'))) {
      entry.date = queryParam('date');
    }
    const fromInbox = inbox.find((x) => x.id === queryParam('inbox') && x.status === 'open');
    if (fromInbox) {
      entry.attachments = structuredClone(fromInbox.attachments);
      entry.amount = fromInbox.amount ?? 0;
      entry.date = fromInbox.date;
      entry.summary = fromInbox.note;
      entry.inboxId = fromInbox.id;
    }
  }

  const subjects = settings.subjects;
  const memberOptions = members.map((m) => `${m.key} ${m.name}${m.memberNo ? ` ${m.memberNo}` : ''}`);
  const memberLabel = (/** @type {string} */ key) => memberOptions.find((o) => o.startsWith(`${key} `)) ?? '';

  // ── 欄位 ──
  const kind = select(Object.entries(KIND_LABELS).map(([v, l]) => ({ value: v, label: l })), entry.kind);
  if (!isNew) {
    kind.disabled = true;
  }
  const date = dateInput(entry.date);
  const amount = moneyInput(entry.amount || null);
  const account = select(['', ...settings.accounts], entry.account);
  const toAccount = select(['', ...settings.accounts], entry.toAccount);
  const subject = select([''], entry.subject);
  const summaryIn = suggestInput('dl-summary', ledger.map((e) => e.summary), entry.summary, { maxlength: 100 });
  const projectIn = suggestInput('dl-project', ledger.map((e) => e.project), entry.project, { maxlength: 50, placeholder: '例：2027 韓國春展（可空白）' });
  const note = textarea(entry.note);
  const fund = select([{ value: '', label: '學會經費（自籌）' }, ...grants.map((g) => ({ value: g.id, label: g.name }))], entry.fund);
  const grantItem = select([''], entry.grantItem);
  const handlerIn = suggestInput('dl-handler', ledger.map((e) => e.handler), entry.handler, { maxlength: 30 });
  const payMethod = select(['', ...PAY_METHODS], entry.payMethod);
  const advanceBy = input({ value: entry.advance?.by ?? '', maxlength: 30 });
  const repaidOn = dateInput(entry.advance?.repaidOn ?? '');
  const repayAccount = select(['', ...settings.accounts], entry.advance?.repayAccount ?? '');
  const counterpartyIn = suggestInput('dl-party', ledger.map((e) => e.counterparty), entry.counterparty, { maxlength: 60 });
  const taxId = input({ value: entry.taxId, maxlength: 8, inputmode: 'numeric' });
  const voucherType = select(['', ...VOUCHER_TYPES], entry.voucherType);
  const voucherNo = input({ value: entry.voucherNo, maxlength: 30 });
  const voucherAmount = moneyInput(entry.voucherAmount);
  const diffReason = input({ value: entry.diffReason, maxlength: 100 });
  const memberIn = suggestInput('dl-member', memberOptions, memberLabel(entry.memberKey), { placeholder: '輸入姓名或編號' });
  const assetKey = select(['', ...settings.opening.assets.map((a) => a.key)], entry.assetKey);
  const currency = select(CURRENCIES.map((c) => ({ value: c, label: c || '新臺幣（不是外幣）' })), entry.currency);
  const foreignAmount = input({ value: entry.foreignAmount === null ? '' : String(entry.foreignAmount), inputmode: 'decimal', maxlength: 14 });
  const rate = input({ value: entry.rate, inputmode: 'decimal', maxlength: 12, placeholder: '例：0.0235' });
  const fForeign = el('div', { class: 'form-grid' }, [field('外幣金額', foreignAmount), field('匯率（1 外幣＝？元）', rate, '依刷卡帳單或結匯單；國外單據請附中文說明')]);
  const feeType = select(FEE_TYPES.map((f) => ({ value: f.value, label: f.label })), entry.feeType);
  const withholdOn = checkbox(entry.withholding !== null);
  const wType = select(['', ...WITHHOLDING_TYPES], entry.withholding?.type ?? '');
  const wGross = moneyInput(entry.withholding?.gross ?? null);
  const wTax = moneyInput(entry.withholding?.tax ?? null);
  const wNhi = moneyInput(entry.withholding?.nhi ?? null);
  const fWithhold = el('div', {}, [
    el('div', { class: 'form-grid' }, [field('所得類別', wType), field('給付總額', wGross.input), field('扣繳稅額', wTax.input), field('二代健保補充保費', wNhi.input)]),
    el('p', { class: 'hint', text: '實付金額＝給付總額 − 扣繳稅額 − 二代健保，會自動算進上面的「金額」。稅率與起扣金額依當年度國稅局、健保署規定。領款人身分證字號與地址只寫在紙本領據，系統不保存；隔年 1 月到「報表 → 扣繳清單」申報。' })
  ]);
  const syncWithholding = () => {
    fWithhold.hidden = !withholdOn.checked;
    if (withholdOn.checked) {
      const g = wGross.read();
      if (typeof g === 'number') {
        amount.input.value = String(g - (wTax.read() ?? 0) - (wNhi.read() ?? 0));
      }
    }
  };
  for (const n of [withholdOn, wGross.input, wTax.input, wNhi.input]) {
    n.addEventListener('input', syncWithholding);
  }
  const syncForeign = () => {
    fForeign.hidden = !currency.value;
    const f = Number(foreignAmount.value.replace(/,/gu, ''));
    const r = Number(rate.value);
    if (currency.value && f > 0 && r > 0 && !amount.input.value.trim()) {
      amount.input.value = String(Math.round(f * r));
    }
  };
  for (const n of [currency, foreignAmount, rate]) {
    n.addEventListener('input', syncForeign);
  }

  const fAccount = field('帳戶', account);
  const fToAccount = field('轉入帳戶', toAccount);
  const fSubject = field('科目', subject);
  const fGrantItem = field('補助項目', grantItem, '依核定清單；繳回結餘請選「繳回補助款」');
  const fAdvance = el('div', { class: 'form-grid' }, [
    field('代墊人', advanceBy), field('還款日期', repaidOn.input, '還款後填寫，還沒還就空著'), field('還款帳戶', repayAccount)
  ]);
  const fMember = field('相關會員', memberIn.input, '會費收入請選會員');
  const fAsset = field('沖轉期初資產', assetKey, '例如預付費用轉列本年度支出');
  const expenseBox = el('div', {}, [
    el('h2', { text: '支出細節' }),
    el('div', { class: 'form-grid' }, [field('經手人（誰花的）', handlerIn.input), field('付款方式', payMethod), field('廠商／受款人', counterpartyIn.input), field('對方統一編號', taxId, `本會統編 ${ORG_TAX_ID}`)]),
    fAdvance,
    el('div', { class: 'form-grid' }, [field('幣別', currency), field('手續費類型', feeType, '手續費建議用學會經費支付')]),
    fForeign,
    checkField('付給個人的講師費、出席費、稿費等，需要扣繳', withholdOn),
    fWithhold
  ]);
  const incomeParty = input({ list: 'dl-party', value: entry.counterparty, maxlength: 60 });
  const incomeBox = el('div', {}, [
    el('h2', { text: '收入細節' }),
    el('div', { class: 'form-grid' }, [field('繳款人', incomeParty), fMember])
  ]);
  const voucherBox = el('div', {}, [
    el('h2', { text: '憑證' }),
    el('div', { class: 'form-grid' }, [
      field('憑證類型', voucherType), field('憑證號碼', voucherNo, '發票號碼、收據號等；重複會提醒'),
      field('憑證金額（與報支金額不同時填）', voucherAmount.input), field('金額不同的原因', diffReason)
    ])
  ]);
  const grantBox = el('div', {}, [el('h2', { text: '經費來源' }), el('div', { class: 'form-grid' }, [field('經費來源', fund), fGrantItem])]);

  // ── 照片 ──
  const attachList = el('div', { class: 'attachments' });
  const fileInput = /** @type {HTMLInputElement} */ (input({ type: 'file', accept: 'image/*,application/pdf', multiple: true, class: 'visually-hidden', 'aria-label': '選擇憑證檔案' }));
  const cameraInput = /** @type {HTMLInputElement} */ (input({ type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', 'aria-label': '拍照' }));
  const cameraButton = el('button', { type: 'button', class: 'btn', text: '📷 拍收據' });
  const fileButton = el('button', { type: 'button', class: 'btn', text: '選擇照片／PDF' });
  const uploadStatus = el('p', { class: 'hint', 'aria-live': 'polite' });

  const renderAttachments = () => {
    replace(attachList, ...entry.attachments.map((a, i) => {
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text no-print', text: '移除' });
      remove.addEventListener('click', () => {
        void confirmDialog(`移除「${a.name}」的連結？（雲端硬碟裡的檔案不會被刪除）`, { okText: '移除', danger: true }).then((ok) => {
          if (ok) {
            entry.attachments.splice(i, 1);
            renderAttachments();
            runChecks();
          }
        });
      });
      return el('figure', { class: 'attachment' }, [
        el('a', { href: driveViewUrl(a.driveId), target: '_blank', rel: 'noopener' }, [
          a.thumb ? el('img', { src: a.thumb, alt: a.name, loading: 'lazy' }) : el('span', { class: 'attachment-file', text: a.mime === 'application/pdf' ? 'PDF' : '檔案' })
        ]),
        el('figcaption', { text: a.name }),
        remove
      ]);
    }));
    if (entry.attachments.length === 0) {
      attachList.append(el('p', { class: 'hint', text: '還沒有憑證。' }));
    }
  };

  /**
   * 點擊上傳按鈕：沒有授權時先授權（需要使用者點擊），有授權就開啟選檔。
   * @param {HTMLInputElement} picker
   */
  const openPicker = (picker) => {
    if (!isDriveConfigured) {
      toast('尚未設定 Google 雲端硬碟，請依 README 設定 GOOGLE_CLIENT_ID。', 'error');
      return;
    }
    if (hasToken()) {
      picker.click();
      return;
    }
    uploadStatus.textContent = '正在連結 Google 雲端硬碟…';
    getToken()
      .then(() => {
        uploadStatus.textContent = '已連結雲端硬碟，請再按一次上傳。';
      })
      .catch((error) => {
        uploadStatus.textContent = String(error?.message ?? error);
      });
  };
  cameraButton.addEventListener('click', () => openPicker(cameraInput));
  fileButton.addEventListener('click', () => openPicker(fileInput));

  /** @param {HTMLInputElement} picker */
  const handleFiles = async (picker) => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (files.length === 0) {
      return;
    }
    const d = date.read() || todayIso();
    const folder = await ensureFolder([ROOT_FOLDER, `${rocYearOf(d)}年`, '憑證']);
    let n = entry.attachments.length;
    for (const file of files) {
      n += 1;
      uploadStatus.textContent = `上傳中：${file.name}…`;
      const blob = await prepareUpload(file);
      const ext = (file.name.match(/\.[a-z0-9]+$/iu)?.[0] ?? (file.type === 'application/pdf' ? '.pdf' : '.jpg')).toLowerCase();
      const subjName = findSubject(subjects, subject.value)?.name ?? KIND_LABELS[entry.kind];
      const who = handlerIn.input.value || counterpartyIn.input.value || incomeParty.value;
      const name = safeFileName(`${toRoc(d).replace(/\//gu, '')}_${subjName}_${amount.read() ?? 0}元_${who}_${entry.no || '未存檔'}_${n}${ext}`);
      const uploaded = await uploadFile(blob, name, folder, file.type || 'application/octet-stream');
      entry.attachments.push({ driveId: uploaded.id, name, mime: file.type, thumb: await makeThumbnail(blob), uploadedAt: new Date().toISOString() });
      renderAttachments();
    }
    uploadStatus.textContent = isNew ? '上傳完成。記得按「儲存」，照片才會連結到這筆收支。' : '上傳完成，請按「儲存」。';
    runChecks();
  };
  for (const picker of [fileInput, cameraInput]) {
    picker.addEventListener('change', () => {
      handleFiles(picker).catch((error) => {
        uploadStatus.textContent = `上傳失敗：${error?.message ?? error}`;
      });
    });
  }

  // ── 依類別顯示欄位 ──
  const refreshKind = () => {
    const k = /** @type {EntryKind} */ (kind.value);
    entry.kind = k;
    const allowed = subjects.filter((s) => (k === 'income' ? s.kind === 'income' || s.kind === 'balance'
      : k === 'expense' ? s.kind === 'expense' || s.kind === 'balance'
        : k === 'adjust' ? s.kind === 'expense' : false));
    const current = subject.value || entry.subject;
    replace(subject, el('option', { value: '', text: '— 請選擇 —' }), ...allowed.map((s) => el('option', { value: s.code, text: `${s.group}｜${s.name}` })));
    subject.value = allowed.some((s) => s.code === current) ? current : '';
    fSubject.hidden = k === 'transfer';
    fAccount.hidden = k === 'adjust' || (k === 'expense' && payMethod.value === '代墊');
    const accountLabel = fAccount.querySelector('span');
    if (accountLabel) {
      accountLabel.textContent = k === 'transfer' ? '轉出帳戶' : '帳戶';
    }
    fToAccount.hidden = k !== 'transfer';
    expenseBox.hidden = k !== 'expense';
    incomeBox.hidden = k !== 'income';
    fAsset.hidden = k !== 'adjust';
    grantBox.hidden = k === 'transfer' || k === 'adjust';
    fAdvance.hidden = !(k === 'expense' && payMethod.value === '代墊');
    refreshGrant();
  };
  const refreshGrant = () => {
    const g = grants.find((x) => x.id === fund.value);
    const current = grantItem.value || entry.grantItem;
    replace(grantItem, el('option', { value: '', text: '— 請選擇 —' }),
      ...(g ? g.items.map((i) => el('option', { value: i.code, text: `${i.group}｜${i.name}` })) : []),
      ...(g ? [el('option', { value: REFUND_ITEM, text: '繳回補助款（結餘繳回）' })] : []));
    grantItem.value = current;
    fGrantItem.hidden = !g || kind.value !== 'expense';
  };
  kind.addEventListener('input', refreshKind);
  fund.addEventListener('input', () => {
    if (fund.value && kind.value === 'income' && !subject.value) {
      subject.value = 'I5';
    }
    if (fund.value && kind.value === 'expense' && !subject.value) {
      subject.value = 'E13';
    }
    refreshGrant();
  });
  payMethod.addEventListener('input', () => {
    if (payMethod.value === '代墊' && !advanceBy.value) {
      advanceBy.value = handlerIn.input.value;
    }
    refreshKind();
  });

  // ── 讀取表單 ──
  /** @returns {Entry|null} */
  const readForm = () => {
    const k = /** @type {EntryKind} */ (kind.value);
    const d = date.read();
    const amt = amount.read();
    const va = voucherAmount.read();
    const memberKey = memberIn.input.value.split(' ')[0];
    const isAdvance = k === 'expense' && payMethod.value === '代墊';
    return {
      ...entry,
      kind: k,
      date: d ?? '',
      amount: typeof amt === 'number' ? amt : 0,
      account: k === 'adjust' || isAdvance ? '' : account.value,
      toAccount: k === 'transfer' ? toAccount.value : '',
      subject: k === 'transfer' ? '' : subject.value,
      fund: k === 'transfer' || k === 'adjust' ? '' : fund.value,
      grantItem: k === 'expense' && fund.value ? grantItem.value : '',
      project: projectIn.input.value.trim(),
      handler: k === 'expense' ? handlerIn.input.value.trim() : '',
      payMethod: k === 'expense' ? payMethod.value : '',
      counterparty: (k === 'income' ? incomeParty.value : counterpartyIn.input.value).trim(),
      taxId: k === 'expense' ? taxId.value.trim() : '',
      voucherType: voucherType.value,
      voucherNo: voucherNo.value.trim(),
      voucherAmount: typeof va === 'number' ? va : null,
      diffReason: diffReason.value.trim(),
      advance: isAdvance ? { by: advanceBy.value.trim(), repaidOn: repaidOn.read() ?? '', repayAccount: repaidOn.read() ? repayAccount.value : '' } : null,
      memberKey: k === 'income' && members.some((m) => m.key === memberKey) ? memberKey : '',
      assetKey: k === 'adjust' ? assetKey.value : '',
      summary: summaryIn.input.value.trim(),
      note: note.value.trim(),
      currency: k === 'expense' ? currency.value : '',
      foreignAmount: k === 'expense' && currency.value && foreignAmount.value.trim() ? Number(foreignAmount.value.replace(/,/gu, '')) : null,
      rate: k === 'expense' && currency.value ? rate.value.trim() : '',
      feeType: k === 'expense' ? /** @type {''|'付款'|'收款'|'國外'} */ (feeType.value) : '',
      withholding: k === 'expense' && withholdOn.checked
        ? { type: wType.value, gross: wGross.read() ?? 0, tax: wTax.read() ?? 0, nhi: wNhi.read() ?? 0 }
        : null
    };
  };

  // ── 檢查 ──
  const checkBox = el('div', { class: 'checks', 'aria-live': 'polite' });
  /** @returns {{errors: string[], warnings: string[]}} */
  const runChecks = () => {
    const current = readForm();
    if (!current) {
      return { errors: ['表單讀取失敗'], warnings: [] };
    }
    const result = checkEntry(current, { entries: ledger, grants, subjects, accounts: settings.accounts, orgTaxId: ORG_TAX_ID });
    if (date.input.value.trim() && !date.read()) {
      result.errors.unshift('日期請輸入民國年，例如 116/01/05。');
    }
    if (amount.read() === undefined) {
      result.errors.unshift('金額請輸入數字。');
    }
    replace(checkBox,
      ...result.errors.map((t) => el('p', { class: 'check check-error', text: `✕ ${t}` })),
      ...result.warnings.map((t) => el('p', { class: 'check check-warn', text: `! ${t}` })));
    return result;
  };
  main.addEventListener('input', () => runChecks());
  main.addEventListener('change', () => runChecks());

  // ── 儲存 ──
  const lock = isNew ? '' : lockReason(entry, grants, settings.closedYears);
  const saveButton = el('button', { type: 'submit', class: 'btn btn-primary btn-large', text: '儲存' });
  const saveNextButton = el('button', { type: 'button', class: 'btn', text: '儲存並新增下一筆' });

  /** @param {boolean} next */
  const save = async (next) => {
    const result = runChecks();
    if (result.errors.length > 0) {
      toast(result.errors[0], 'error');
      return;
    }
    if (lock && !unlocked) {
      toast('這筆資料已鎖定，請先解鎖。', 'error');
      return;
    }
    const current = /** @type {Entry} */ (readForm());
    if (isNew) {
      current.no = nextVoucherNo(ledger, current.kind, rocYearOf(current.date));
    }
    if (result.warnings.length > 0) {
      const ok = await confirmDialog(`還有 ${result.warnings.length} 項提醒：\n${result.warnings.join('\n')}\n\n仍要儲存嗎？`, { okText: '儲存' });
      if (!ok) {
        return;
      }
    }
    saveButton.setAttribute('disabled', '');
    try {
      const saved = await saveEntry(current, { isNew, reason: unlocked ? `解鎖後修改：${lock}` : '' });
      writeDrafts(readDrafts().filter((d) => d.id !== saved.id));
      if (isNew) {
        const last = readLast();
        last[saved.kind] = { account: saved.account, handler: saved.handler, payMethod: saved.payMethod, project: saved.project };
        localStorage.setItem(LAST_KEY, JSON.stringify(last));
      }
      const source = isNew && saved.inboxId ? inbox.find((x) => x.id === saved.inboxId) : undefined;
      if (source) {
        await saveInbox({ ...source, status: 'done', entryId: saved.id }, { action: '整理完成' }).catch(() => toast('收支已儲存，但待整理收據沒有標記完成。', 'error'));
      }
      toast(`已儲存 ${saved.no}`);
      window.location.assign(next
        ? url(`html/entry.html?kind=${saved.kind}&copy=${encodeURIComponent(saved.id)}`)
        : url(`html/entry.html?id=${encodeURIComponent(saved.id)}`));
    } catch (error) {
      saveButton.removeAttribute('disabled');
      if (error instanceof ConflictError) {
        toast(error.message, 'error');
        return;
      }
      if (!navigator.onLine || /unavailable|offline|network/iu.test(String(/** @type {any} */ (error)?.code ?? /** @type {any} */ (error)?.message))) {
        writeDrafts([...readDrafts().filter((d) => d.id !== current.id), current]);
        toast('目前沒有網路，已存成草稿；有網路時回到這頁按「重新送出草稿」。', 'error');
        return;
      }
      toast(`儲存失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
    }
  };
  saveNextButton.addEventListener('click', () => void save(true));

  // ── 作廢、解鎖、歷史、列印 ──
  const actions = el('div', { class: 'actions no-print' });
  if (!isNew) {
    const voidButton = el('button', { type: 'button', class: 'btn btn-danger-text', text: entry.status === 'void' ? '取消作廢' : '作廢' });
    voidButton.addEventListener('click', () => {
      const reason = window.prompt(entry.status === 'void' ? '取消作廢的原因：' : '作廢原因（例如：重複輸入、金額錯誤）：', '');
      if (!reason || !reason.trim()) {
        return;
      }
      if (lock && !unlocked) {
        toast('這筆資料已鎖定，請先解鎖。', 'error');
        return;
      }
      const next = { ...entry, status: entry.status === 'void' ? /** @type {const} */ ('normal') : /** @type {const} */ ('void'), voidReason: entry.status === 'void' ? '' : reason.trim() };
      saveEntry(next, { action: next.status === 'void' ? '作廢' : '取消作廢', reason: reason.trim() })
        .then(() => window.location.reload())
        .catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
    });
    const docs = entry.kind === 'expense'
      ? [['voucher', '黏存單'], ['proof', '支出證明單'], ['payee', '領據'], ...(entry.advance ? [['advance', '代墊款請款單']] : [])]
      : entry.kind === 'transfer' ? [['voucher', '轉帳單']] : [['voucher', '收入憑單']];
    if (entry.kind === 'income' && entry.status === 'normal') {
      const linked = receiptsForEntry(receipts, entry.id);
      const left = entry.amount - (receiptedAmounts(receipts, ledger).get(entry.id) ?? 0);
      actions.append(...linked.map((r) => el('a', { class: 'btn', href: url(`html/receipt.html?id=${encodeURIComponent(r.id)}`), text: `收據 ${r.no}${r.status === 'void' ? '（作廢）' : ''}` })));
      if (left > 0 && !entry.fund) {
        actions.append(el('a', { class: 'btn btn-primary', href: url(`html/receipt.html?entries=${encodeURIComponent(entry.id)}`), text: linked.length ? `開收據（還有 ${formatNumber(left)} 元）` : '開電子收據' }));
      }
    }
    actions.append(
      ...docs.map(([doc, label]) => el('a', { class: 'btn', href: url(`html/print.html?doc=${doc}&id=${encodeURIComponent(entry.id)}`), text: `列印${label}` })),
      el('a', { class: 'btn', href: url(`html/entry.html?kind=${entry.kind}&copy=${encodeURIComponent(entry.id)}`), text: '複製成新的一筆' }),
      voidButton
    );
  }

  const historyBox = el('div', {});
  const historyButton = el('button', { type: 'button', class: 'btn btn-small', text: '查看修改歷史' });
  historyButton.addEventListener('click', () => {
    historyButton.setAttribute('disabled', '');
    loadAudit(entry.id).then((records) => {
      replace(historyBox, records.length === 0 ? el('p', { class: 'hint', text: '沒有紀錄。' }) : el('ol', { class: 'history' }, records.map((r) => el('li', {}, [
        el('strong', { text: `${formatTimestamp(r.at)} ${r.action}` }), el('span', { class: 'hint', text: ` ${r.by}${r.reason ? `｜原因：${r.reason}` : ''}` }),
        r.changes.length ? el('ul', {}, r.changes.map((c) => el('li', { text: `${c.field}：${c.before || '（空）'} → ${c.after || '（空）'}` }))) : null
      ]))));
    }).catch((error) => {
      historyButton.removeAttribute('disabled');
      toast(`讀取失敗：${error?.message ?? error}`, 'error');
    });
  });

  const form = el('form', { class: 'form', novalidate: true }, [
    el('section', { class: 'card' }, [
      el('h2', { text: '基本資料' }),
      el('div', { class: 'form-grid' }, [
        field('類別', kind), field('交易日期', date.input, '民國年，例如 116/01/05'), field('金額（元）', amount.input),
        fAccount, fToAccount, fSubject, fAsset,
        field('摘要', summaryIn.input, '例：學報第十五期審查費'), field('專案／活動', projectIn.input)
      ]),
      grantBox, expenseBox, incomeBox, voucherBox,
      field('備註', note)
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '憑證照片' }),
      el('p', { class: 'hint', text: '照片原圖存在你的 Google 雲端硬碟「學會財務憑證」資料夾；上傳前會自動移除照片裡的位置資訊。可上傳 PDF（例如電子發票證明聯）。' }),
      attachList,
      el('div', { class: 'actions no-print' }, [cameraButton, fileButton]),
      fileInput, cameraInput, uploadStatus
    ]),
    el('section', { class: 'card' }, [el('h2', { text: '檢查' }), checkBox]),
    el('div', { class: 'form-actions' }, [
      el('a', { class: 'btn', href: url('html/ledger.html'), text: '回列表' }), saveNextButton, saveButton
    ])
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void save(false);
  });

  const title = el('h1', { text: isNew ? `新增${KIND_LABELS[entry.kind]}` : `${KIND_LABELS[entry.kind]} ${entry.no}` });
  kind.addEventListener('input', () => {
    title.textContent = `新增${KIND_LABELS[/** @type {EntryKind} */ (kind.value)]}`;
  });
  append(main,
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: url('html/ledger.html'), text: '← 收支明細' })]),
    el('div', { class: 'section-head' }, [title, isNew ? null : statusBadge(entry.status === 'void' ? '作廢' : '正常')]),
    isNew ? null : el('p', { class: 'hint', text: `建立：${formatTimestamp(entry.createdAt)} ${entry.createdBy}｜最後修改：${formatTimestamp(entry.updatedAt)} ${entry.updatedBy}` }),
    entry.status === 'void' ? el('div', { class: 'notice notice-danger', text: `已作廢：${entry.voidReason}（不計入任何報表）` }) : null,
    entry.deferrals.length ? el('div', { class: 'notice', text: `這筆收入中有預收：${entry.deferrals.map((d) => `${d.year} 年 ${formatNumber(d.amount)} 元`).join('、')}，到該年度才計入收入（登記會員預繳時自動設定）。` }) : null,
    isNew ? el('div', { class: 'actions no-print template-bar' }, [el('span', { class: 'hint', text: '常用範本：' }),
      ...Object.entries(TEMPLATES).map(([key, t]) => el('a', { class: 'btn btn-small', href: url(`html/entry.html?tpl=${key}`), text: t.label }))]) : null,
    actions
  );

  // 草稿
  const drafts = readDrafts();
  if (isNew && drafts.length > 0) {
    const box = el('div', { class: 'notice notice-warn' }, [el('p', { text: `有 ${drafts.length} 筆離線時存的草稿尚未送出：` })]);
    for (const d of drafts) {
      const load = el('button', { type: 'button', class: 'btn btn-small', text: `重新送出草稿：${toRoc(d.date)} ${d.summary} ${formatNumber(d.amount)} 元` });
      load.addEventListener('click', () => {
        saveEntry({ ...d, no: nextVoucherNo(ledger, d.kind, rocYearOf(d.date)) }, { isNew: true })
          .then((saved) => {
            writeDrafts(readDrafts().filter((x) => x.id !== d.id));
            window.location.assign(url(`html/entry.html?id=${encodeURIComponent(saved.id)}`));
          })
          .catch((error) => toast(`送出失敗：${error?.message ?? error}`, 'error'));
      });
      const discard = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '刪除草稿' });
      discard.addEventListener('click', () => {
        writeDrafts(readDrafts().filter((x) => x.id !== d.id));
        box.remove();
        toast('已刪除草稿。');
      });
      box.append(el('div', { class: 'actions' }, [load, discard]));
    }
    main.append(box);
  }

  if (lock) {
    const unlockButton = el('button', { type: 'button', class: 'btn btn-small', text: '解鎖編輯' });
    const notice = el('div', { class: 'notice notice-warn' }, [el('span', { text: `🔒 已鎖定：${lock}。修改前要填寫解鎖原因，原因會記入操作紀錄。 ` }), unlockButton]);
    unlockButton.addEventListener('click', () => {
      const reason = window.prompt('解鎖原因（會記入操作紀錄）：', '');
      if (!reason || !reason.trim()) {
        return;
      }
      logAction('解鎖', 'ledger', entry.id, `${entry.no} ${entry.summary}`, `${lock}；${reason.trim()}`)
        .then(() => {
          unlocked = true;
          form.querySelectorAll('input, select, textarea, button').forEach((n) => n.removeAttribute('disabled'));
          if (!isNew) {
            kind.disabled = true;
          }
          notice.remove();
          toast('已解鎖，這次開啟頁面期間可以修改。');
        })
        .catch((error) => toast(`解鎖失敗：${error?.message ?? error}`, 'error'));
    });
    main.append(notice);
    form.querySelectorAll('input, select, textarea, button').forEach((n) => n.setAttribute('disabled', ''));
  }

  append(main,
    summaryIn.list, projectIn.list, handlerIn.list, counterpartyIn.list, memberIn.list,
    form,
    isNew ? null : el('section', { class: 'card no-print' }, [el('h2', { text: '修改歷史' }), historyButton, historyBox])
  );
  if (entry.inboxId && isNew) {
    main.insertBefore(el('div', { class: 'notice notice-warn', text: '從「待整理收據」帶入照片，儲存後這張會標記為已整理。' }), form);
  }
  renderAttachments();
  refreshKind();
  syncForeign();
  syncWithholding();
  runChecks();
});
