/**
 * 設定：學會資料、收據與印章、會費、期初餘額、會計科目、行事曆、閒置登出、帳號對應、備份、匯入／還原、操作紀錄。
 */
import { startPage } from '../app.js';
import { ORG_NAME, ORG_TAX_ID, APP_VERSION, ADMIN_EMAIL } from '../firebase-config.js';
import { DEFAULT_FEES, currentRocYear } from '../logic.js';
import {
  saveSettings, importAll, normalizeMember, normalizeEntry, normalizeGrant, normalizeSettings, normalizeReceipt, normalizeInbox, loadAllAudit, clearCache,
  loadSeal, saveSeal
} from '../store.js';
import { prepareSealImage } from '../receipt-render.js';
import { backupJson } from '../reports.js';
import { backupToDrive } from '../backup.js';
import { isDriveConfigured } from '../drive.js';
import { download } from '../export.js';
import { todayIso, toRoc, formatTimestamp } from '../dates.js';
import { el, $, toast, confirmDialog, parseIntOrNull, replace } from '../ui.js';
import { field, input, select, checkbox, dateInput, moneyInput } from '../forms.js';

/** @typedef {import('../store.js').Settings} Settings */

const MAX_IMPORT_BYTES = 30 * 1024 * 1024;

startPage('settings', (snapshot) => {
  const { members, settings } = snapshot;
  const year = currentRocYear();

  /**
   * 儲存設定。
   * @param {Partial<Settings>} patch
   * @param {string} label
   */
  const persist = async (patch, label) => {
    const next = { ...settings, ...patch };
    await saveSettings(next, label);
    Object.assign(settings, next);
    toast(`已儲存：${label}`);
  };
  /** @param {unknown} error */
  const fail = (error) => toast(`儲存失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');

  // ── 會費 ──
  const feeBody = el('tbody');
  /** @type {{start: HTMLInputElement, values: ReturnType<typeof moneyInput>[]}[]} */
  let feeRows = [];
  const FEE_COLUMNS = /** @type {const} */ ([['個人會員', '入會費'], ['個人會員', '常年會費'], ['學生會員', '入會費'], ['學生會員', '常年會費']]);
  const addFeeRow = (/** @type {string} */ start, /** @type {Record<string, Record<string, number|null>>} */ fees) => {
    const startInput = input({ value: start, inputmode: 'numeric', maxlength: 3, 'aria-label': '開始年度' });
    const values = FEE_COLUMNS.map(([cat, item]) => moneyInput(fees?.[cat]?.[item] ?? null));
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
    const row = { start: startInput, values };
    const tr = el('tr', {}, [
      el('td', { 'data-label': '開始年度' }, [startInput]),
      ...values.map((v, i) => el('td', { 'data-label': FEE_COLUMNS[i].join('') }, [v.input])),
      el('td', { 'data-label': '操作' }, [remove])
    ]);
    remove.addEventListener('click', () => {
      feeRows = feeRows.filter((r) => r !== row);
      tr.remove();
    });
    feeRows.push(row);
    feeBody.append(tr);
  };
  for (const [start, fees] of Object.entries(settings.fees).sort(([a], [b]) => Number(a) - Number(b))) {
    addFeeRow(start, fees);
  }
  const feesNote = input({ value: settings.feesNote, maxlength: 200 });
  const addFee = el('button', { type: 'button', class: 'btn', text: '新增一個年度' });
  addFee.addEventListener('click', () => addFeeRow(String(year + 1), DEFAULT_FEES));
  const saveFees = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存會費設定' });
  saveFees.addEventListener('click', () => {
    /** @type {Settings['fees']} */
    const fees = {};
    for (const row of feeRows) {
      const start = parseIntOrNull(row.start.value);
      if (start === null || start < 1 || start > 300) {
        toast('開始年度請填民國年數字。', 'error');
        return;
      }
      /** @type {Record<string, Record<string, number|null>>} */
      const entry = { 個人會員: {}, 學生會員: {} };
      for (let i = 0; i < FEE_COLUMNS.length; i += 1) {
        const v = row.values[i].read();
        if (v === undefined) {
          toast('金額請填數字，不明可留空。', 'error');
          return;
        }
        entry[FEE_COLUMNS[i][0]][FEE_COLUMNS[i][1]] = v;
      }
      fees[String(start)] = entry;
    }
    persist({ fees, feesNote: feesNote.value.trim() }, '會費設定').catch(fail);
  });

  // ── 期初 ──
  const openingDate = dateInput(settings.opening.date);
  const openingInputs = settings.accounts.map((a) => ({ a, m: moneyInput(settings.opening.balances[a] ?? 0) }));
  const openingNote = input({ value: settings.opening.note, maxlength: 300 });
  const assetBody = el('tbody');
  /** @type {{key: HTMLInputElement, amount: ReturnType<typeof moneyInput>, note: HTMLInputElement, tr: HTMLElement}[]} */
  let assetRows = [];
  const addAsset = (/** @type {import('../finance.js').OpeningAsset} */ a) => {
    const row = { key: input({ value: a.key, maxlength: 20, 'aria-label': '名稱' }), amount: moneyInput(a.amount), note: input({ value: a.note, maxlength: 300, 'aria-label': '附註' }), tr: el('tr') };
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
    remove.addEventListener('click', () => {
      assetRows = assetRows.filter((r) => r !== row);
      row.tr.remove();
    });
    replace(row.tr, el('td', { 'data-label': '名稱' }, [row.key]), el('td', { 'data-label': '金額' }, [row.amount.input]), el('td', { 'data-label': '附註' }, [row.note]), el('td', { 'data-label': '操作' }, [remove]));
    assetRows.push(row);
    assetBody.append(row.tr);
  };
  settings.opening.assets.forEach(addAsset);
  const addAssetButton = el('button', { type: 'button', class: 'btn', text: '新增期初資產' });
  addAssetButton.addEventListener('click', () => addAsset({ key: '', amount: 0, note: '' }));
  const saveOpening = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存期初設定' });
  saveOpening.addEventListener('click', () => {
    const d = openingDate.read();
    if (!d) {
      toast('期初日期格式不正確。', 'error');
      return;
    }
    /** @type {Record<string, number>} */
    const balances = {};
    for (const { a, m } of openingInputs) {
      const v = m.read();
      if (v === undefined) {
        toast(`${a} 金額格式不正確。`, 'error');
        return;
      }
      balances[a] = v ?? 0;
    }
    const assets = assetRows.map((r) => ({ key: r.key.value.trim(), amount: r.amount.read() ?? 0, note: r.note.value.trim() })).filter((x) => x.key);
    persist({ opening: { date: d, balances, assets, note: openingNote.value.trim() } }, '期初設定').catch(fail);
  });

  // ── 會計科目 ──
  const subjectBody = el('tbody');
  const nameInputs = settings.subjects.map((s) => {
    const nameInput = input({ value: s.name, maxlength: 40, 'aria-label': `${s.code} 名稱` });
    subjectBody.append(el('tr', {}, [el('td', { 'data-label': '代碼', text: s.code }), el('td', { 'data-label': '分組', text: s.group }),
      el('td', { 'data-label': '類別', text: s.kind === 'income' ? '收入' : s.kind === 'expense' ? '支出' : '非收支' }), el('td', { 'data-label': '名稱' }, [nameInput])]));
    return { s, nameInput };
  });
  const newGroup = input({ placeholder: '分組，例如 D 業務費', maxlength: 20 });
  const newName = input({ placeholder: '科目名稱', maxlength: 40 });
  const newKind = select([{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }], 'expense');
  const saveSubjects = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存科目' });
  saveSubjects.addEventListener('click', () => {
    const subjects = nameInputs.map(({ s, nameInput }) => ({ ...s, name: nameInput.value.trim() || s.name }));
    if (newName.value.trim()) {
      const kind = /** @type {'income'|'expense'} */ (newKind.value);
      const prefix = kind === 'income' ? 'I' : 'E';
      const max = Math.max(0, ...subjects.filter((s) => s.code.startsWith(prefix)).map((s) => Number(s.code.slice(1)) || 0));
      subjects.push({ code: `${prefix}${max + 1}`, name: newName.value.trim(), kind, group: newGroup.value.trim() || (kind === 'income' ? '收入' : 'F 其他') });
    }
    persist({ subjects }, '會計科目').then(() => window.location.reload()).catch(fail);
  });

  // ── 其他設定 ──
  const idle = select(['15', '30', '60'].map((n) => ({ value: n, label: `${n} 分鐘` })), String(settings.idleMinutes));
  idle.addEventListener('input', () => persist({ idleMinutes: Number(idle.value) }, '閒置自動登出').catch(fail));

  // ── 收據設定 ──
  const orgNameEn = input({ value: settings.orgNameEn, maxlength: 80 });
  const orgAddress = input({ value: settings.orgAddress, maxlength: 100 });
  const orgPhone = input({ value: settings.orgPhone, maxlength: 30 });
  const orgEmail = input({ type: 'email', value: settings.orgEmail, maxlength: 100 });
  const handler = input({ value: settings.receiptHandler, maxlength: 20, placeholder: '你的姓名' });
  const sizeW = input({ value: String(settings.receiptSize.w), inputmode: 'numeric', maxlength: 3 });
  const sizeH = input({ value: String(settings.receiptSize.h), inputmode: 'numeric', maxlength: 3 });
  const stampTax = input({ value: settings.stampTaxNote, maxlength: 80, placeholder: '確認後再填，例如免貼印花稅的依據' });
  const giroAccount = input({ value: settings.giroAccount, maxlength: 20, inputmode: 'numeric' });
  const giroName = input({ value: settings.giroName, maxlength: 40 });
  const saveReceiptSettings = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存收據設定' });
  saveReceiptSettings.addEventListener('click', () => {
    const w = parseIntOrNull(sizeW.value);
    const h = parseIntOrNull(sizeH.value);
    if (w === null || h === null || w < 90 || w > 210 || h < 60 || h > 148) {
      toast('收據尺寸：寬 90～210、高 60～148 公釐。', 'error');
      return;
    }
    if (orgEmail.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(orgEmail.value.trim())) {
      toast('Email 格式不正確。', 'error');
      return;
    }
    persist({
      orgNameEn: orgNameEn.value.trim(), orgAddress: orgAddress.value.trim(), orgPhone: orgPhone.value.trim(), orgEmail: orgEmail.value.trim(),
      receiptHandler: handler.value.trim(), receiptSize: { w, h }, stampTaxNote: stampTax.value.trim(),
      giroAccount: giroAccount.value.replace(/\D/gu, ''), giroName: giroName.value.trim()
    }, '收據與催繳設定').catch(fail);
  });

  // ── 印章與 Logo ──
  const SEAL_FIELDS = /** @type {const} */ ([
    ['stamp', '學會章', '在白紙上蓋清楚後拍照或掃描，裁到只剩印章；白底會自動去掉。'],
    ['chairSeal', '負責人章', '學會專用公章。'],
    ['signature', '經手人簽名（選填）', '沒有上傳就印經手人姓名。'],
    ['logo', 'Logo（選填）', '黑字白底即可，收據上會自動變成黑底白字；沒有上傳就用網站內建的 Logo。']
  ]);
  const sealBox = el('div', { class: 'seal-grid' }, [el('p', { class: 'hint', text: '讀取中…' })]);
  loadSeal().then((images) => {
    replace(sealBox, ...SEAL_FIELDS.map(([key, label, hint]) => {
      const preview = el('div', { class: 'seal-preview' }, [images[key] ? el('img', { src: images[key], alt: label }) : el('span', { class: 'hint', text: '未上傳' })]);
      const picker = /** @type {HTMLInputElement} */ (input({ type: 'file', accept: 'image/png,image/jpeg,image/webp,image/avif', 'aria-label': `上傳${label}` }));
      picker.addEventListener('change', () => {
        const f = picker.files?.[0];
        picker.value = '';
        if (!f) {
          return;
        }
        prepareSealImage(f, key === 'logo' ? 1200 : 700)
          .then((dataUrl) => saveSeal({ ...images, [key]: dataUrl }, `上傳${label}`).then(() => {
            images[key] = dataUrl;
            replace(preview, el('img', { src: dataUrl, alt: label }));
            toast(`已更新${label}。`);
          }))
          .catch(fail);
      });
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
      remove.addEventListener('click', () => {
        void confirmDialog(`移除${label}？`, { okText: '移除', danger: true }).then((ok) => {
          if (ok) {
            saveSeal({ ...images, [key]: '' }, `移除${label}`).then(() => {
              images[key] = '';
              replace(preview, el('span', { class: 'hint', text: '未上傳' }));
            }).catch(fail);
          }
        });
      });
      return el('div', { class: 'seal-item' }, [el('h3', { text: label }), preview, picker, remove, el('p', { class: 'hint', text: hint })]);
    }));
  }).catch((error) => replace(sealBox, el('p', { class: 'hint', text: `讀取失敗：${error?.message ?? error}` })));

  // ── 簽名欄職稱與姓名 ──
  const officerInputs = /** @type {const} */ ([['chair', '理事長'], ['secretary', '秘書長'], ['treasurer', '財務長'], ['supervisor', '常務監事']])
    .map(([key, label]) => ({ key, label, node: input({ value: settings.officers[key], maxlength: 20 }) }));
  const saveOfficers = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存簽名欄' });
  saveOfficers.addEventListener('click', () => {
    const officers = { ...settings.officers };
    for (const o of officerInputs) {
      officers[o.key] = o.node.value.trim();
    }
    persist({ officers }, '簽名欄').catch(fail);
  });

  // ── 行事曆自訂事項 ──
  const calBody = el('tbody');
  /** @type {{date: ReturnType<typeof dateInput>, title: HTMLInputElement, tr: HTMLElement}[]} */
  let calRows = [];
  const addCal = (/** @type {{date: string, title: string}} */ c) => {
    const row = { date: dateInput(c.date), title: input({ value: c.title, maxlength: 60, 'aria-label': '事項' }), tr: el('tr') };
    row.date.input.setAttribute('aria-label', '日期');
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
    remove.addEventListener('click', () => {
      calRows = calRows.filter((r) => r !== row);
      row.tr.remove();
    });
    replace(row.tr, el('td', { 'data-label': '日期' }, [row.date.input]), el('td', { 'data-label': '事項' }, [row.title]), el('td', { 'data-label': '操作' }, [remove]));
    calRows.push(row);
    calBody.append(row.tr);
  };
  settings.calendar.forEach(addCal);
  const addCalButton = el('button', { type: 'button', class: 'btn', text: '新增事項' });
  addCalButton.addEventListener('click', () => addCal({ date: '', title: '' }));
  const saveCal = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存行事曆' });
  saveCal.addEventListener('click', () => {
    const calendar = calRows.map((r) => ({ date: r.date.read() || '', title: r.title.value.trim() })).filter((c) => c.title);
    if (calendar.some((c) => !c.date)) {
      toast('請填正確的日期（民國年）。', 'error');
      return;
    }
    persist({ calendar }, '行事曆').catch(fail);
  });

  // ── 帳號對應 ──
  const payerList = el('ul', { class: 'plain-list' }, Object.entries(settings.payerMap).map(([ref, who]) => {
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
    remove.addEventListener('click', () => {
      const next = { ...settings.payerMap };
      delete next[ref];
      persist({ payerMap: next }, '帳號對應').then(() => remove.closest('li')?.remove()).catch(fail);
    });
    const m = members.find((x) => x.key === who);
    return el('li', {}, [el('span', { text: `${ref} → ${m ? `${m.name}（${m.memberNo || m.key}）` : who} ` }), remove]);
  }));

  // ── 備份 ──
  const lastBackup = el('p', { class: 'hint' });
  const showLast = () => {
    lastBackup.textContent = `上次下載備份：${settings.lastBackupAt ? formatTimestamp(settings.lastBackupAt) : '無'}｜上次雲端備份：${settings.lastDriveBackupAt ? formatTimestamp(settings.lastDriveBackupAt) : '無'}`;
  };
  showLast();
  const backupDownload = el('button', { type: 'button', class: 'btn', text: '下載完整備份（JSON）' });
  backupDownload.addEventListener('click', () => {
    download(`會務財務備份_${todayIso()}.json`, backupJson(snapshot), 'application/json');
    persist({ lastBackupAt: new Date().toISOString() }, '備份時間').then(showLast).catch(fail);
  });
  const backupDrive = el('button', { type: 'button', class: 'btn btn-primary', text: '備份到雲端硬碟', disabled: !isDriveConfigured });
  backupDrive.addEventListener('click', () => {
    backupDrive.setAttribute('disabled', '');
    backupToDrive(snapshot).then((name) => {
      Object.assign(settings, snapshot.settings);
      showLast();
      toast(`已備份：${name}`);
    }).catch(fail).finally(() => backupDrive.removeAttribute('disabled'));
  });

  // ── 匯入／還原 ──
  const file = input({ type: 'file', accept: '.json,application/json' });
  const restoreSettings = checkbox(false);
  const importButton = el('button', { type: 'button', class: 'btn btn-primary', text: '匯入' });
  const importStatus = el('p', { class: 'hint', 'aria-live': 'polite' });
  importButton.addEventListener('click', () => {
    const chosen = file.files?.[0];
    if (!chosen || chosen.size > MAX_IMPORT_BYTES) {
      toast(chosen ? '檔案太大。' : '請先選擇檔案。', 'error');
      return;
    }
    chosen.text().then(async (text) => {
      /** @type {any} */
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error('不是有效的 JSON 檔案。');
      }
      if (!['memberInfo-v1', 'memberInfo-v2', 'memberInfo-v3'].includes(data?.format) || !Array.isArray(data.members)) {
        throw new Error('檔案格式不符（需要本網站的備份檔或匯入檔）。');
      }
      const incomingMembers = data.members.map((/** @type {any} */ m) => {
        if (typeof m.key !== 'string' || !/^M\d{4,}$/u.test(m.key) || typeof m.name !== 'string' || !m.name.trim()) {
          throw new Error('檔案內有格式錯誤的會員資料。');
        }
        return normalizeMember(m.key, m);
      });
      const incomingLedger = Array.isArray(data.ledger) ? data.ledger.map((/** @type {any} */ e) => normalizeEntry(String(e.id), e)) : [];
      const incomingGrants = Array.isArray(data.grants) ? data.grants.map((/** @type {any} */ g) => normalizeGrant(String(g.id), g)) : [];
      const incomingReceipts = Array.isArray(data.receipts) ? data.receipts.map((/** @type {any} */ r) => normalizeReceipt(String(r.id), r)) : [];
      const incomingInbox = Array.isArray(data.inbox) ? data.inbox.map((/** @type {any} */ r) => normalizeInbox(String(r.id), r)) : [];
      const withSettings = restoreSettings.checked && data.settings && typeof data.settings === 'object';
      const overwrite = incomingMembers.filter((/** @type {any} */ m) => snapshot.members.some((x) => x.key === m.key)).length
        + incomingLedger.filter((/** @type {any} */ e) => snapshot.ledger.some((x) => x.id === e.id)).length
        + incomingReceipts.filter((/** @type {import('../receipts.js').Receipt} */ r) => snapshot.receipts.some((x) => x.id === r.id)).length;
      const message = `檔案內有會員 ${incomingMembers.length} 位、收支 ${incomingLedger.length} 筆、補助案 ${incomingGrants.length} 個、收據 ${incomingReceipts.length} 張。`
        + (overwrite ? `其中 ${overwrite} 筆已存在，會被檔案內容覆蓋。` : '') + (withSettings ? '設定也會被覆蓋。' : '');
      const ok = await confirmDialog(message, overwrite || withSettings ? { okText: '匯入', danger: true, requireText: '匯入' } : { okText: '匯入' });
      if (!ok) {
        return;
      }
      importButton.setAttribute('disabled', '');
      await importAll({
        members: incomingMembers, ledger: incomingLedger, grants: incomingGrants, receipts: incomingReceipts, inbox: incomingInbox,
        settings: withSettings ? normalizeSettings(data.settings) : null
      }, (done, total) => {
        importStatus.textContent = `匯入中… ${done} / ${total}`;
      });
      clearCache();
      importStatus.textContent = '匯入完成，重新整理中…';
      window.setTimeout(() => window.location.reload(), 800);
    }).catch((error) => {
      importButton.removeAttribute('disabled');
      toast(`匯入失敗：${error?.message ?? error}`, 'error');
    });
  });

  // ── 操作紀錄 ──
  const auditBox = el('div');
  const auditButton = el('button', { type: 'button', class: 'btn', text: '讀取最近的操作紀錄' });
  auditButton.addEventListener('click', () => {
    auditButton.setAttribute('disabled', '');
    loadAllAudit().then((records) => {
      replace(auditBox, el('p', { class: 'hint', text: `共 ${records.length} 筆，顯示最近 200 筆。` }), el('ol', { class: 'history' }, records.slice(0, 200).map((r) => el('li', {}, [
        el('strong', { text: `${formatTimestamp(r.at)} ${r.action}｜${r.label}` }),
        el('span', { class: 'hint', text: ` ${r.by}${r.reason ? `｜${r.reason}` : ''}` }),
        r.changes?.length ? el('ul', {}, r.changes.slice(0, 8).map((c) => el('li', { text: `${c.field}：${c.before || '（空）'} → ${c.after || '（空）'}` }))) : null
      ]))));
    }).catch((error) => {
      auditButton.removeAttribute('disabled');
      toast(`讀取失敗：${error?.message ?? error}`, 'error');
    });
  });

  /**
   * 表格。
   * @param {string[]} headers
   * @param {HTMLElement} body
   * @returns {HTMLElement}
   */
  const table = (headers, body) => el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards table-inputs' }, [
    el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { scope: 'col', text: h })))]), body
  ])]);

  $('#main').append(
    el('h1', { text: '設定' }),
    el('section', { class: 'card' }, [
      el('h2', { text: '學會資料' }),
      el('dl', { class: 'info-list' }, [
        el('dt', { text: '名稱' }), el('dd', { text: ORG_NAME }), el('dt', { text: '統一編號' }), el('dd', { text: ORG_TAX_ID }),
        el('dt', { text: '管理者' }), el('dd', { text: ADMIN_EMAIL }), el('dt', { text: '程式版本' }), el('dd', { text: APP_VERSION })
      ]),
      el('p', { class: 'hint', text: '名稱、統編、管理者在 js/firebase-config.js 修改。' }),
      el('h3', { text: '報表簽名欄' }),
      el('div', { class: 'form-grid' }, officerInputs.map((o) => field(o.label, o.node))),
      el('p', { class: 'hint', text: '印在會員大會報表、決算報告書下方。換屆時記得更新。' }),
      el('div', { class: 'form-actions' }, [saveOfficers])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '會費金額' }),
      el('p', { class: 'hint', text: '依「開始年度」設定，該年度起套用到下一個設定的年度。登記繳費時自動帶出。' }),
      table(['開始年度', '個人入會費', '個人年費', '學生入會費', '學生年費', '操作'], feeBody),
      field('調整依據（附註）', feesNote),
      el('div', { class: 'form-actions' }, [addFee, saveFees])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '期初設定' }),
      el('p', { class: 'hint', text: '系統只計算期初日期之後的收支。期初餘額請照存簿、劃撥與現金袋在期初日當天的餘額填寫。' }),
      el('div', { class: 'form-grid' }, [field('期初日期', openingDate.input, '例：115/12/31'), ...openingInputs.map(({ a, m }) => field(`${a}餘額`, m.input))]),
      field('附註', openingNote),
      el('h3', { text: '其他期初資產' }),
      el('p', { class: 'hint', text: '例如存出保證金、已預付下年度的費用。預付費用在使用的年度用「調整」分錄轉成支出。' }),
      table(['名稱', '金額', '附註', '操作'], assetBody),
      el('div', { class: 'form-actions' }, [addAssetButton, saveOpening])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '會計科目' }),
      el('p', { class: 'hint', text: '可以修改名稱或新增科目；代碼不能改（已經用在收支紀錄裡）。' }),
      table(['代碼', '分組', '類別', '名稱'], subjectBody),
      el('div', { class: 'form-grid' }, [field('新增科目：類別', newKind), field('分組', newGroup), field('名稱', newName)]),
      el('div', { class: 'form-actions' }, [saveSubjects])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '使用設定' }),
      el('div', { class: 'form-grid' }, [field('閒置自動登出', idle, '到期前 2 分鐘提醒；關閉分頁也會登出')]),
      el('p', { class: 'hint', text: '日期一律使用民國年（公文程式條例規定公文記明國曆年月日；國科會與學校會計也使用民國年）。' })
    ]),
    el('section', { class: 'card', id: 'receipt-settings' }, [
      el('h2', { text: '收據與催繳' }),
      el('p', { class: 'hint', text: '印在電子收據上的資料。已開立的收據保留開立當時的資料，修改只影響之後開立的收據。' }),
      el('div', { class: 'form-grid' }, [
        field('英文名稱', orgNameEn), field('地址', orgAddress), field('電話', orgPhone), field('對外 Email（收據查驗用）', orgEmail),
        field('經手人', handler), field('收據寬（公釐）', sizeW, '預設 A5 橫式 210'), field('收據高（公釐）', sizeH, '預設 148'),
        field('印花稅註記', stampTax, '確認學會身分後再填；空白不印'), field('劃撥帳號（催繳訊息用）', giroAccount), field('劃撥戶名', giroName)
      ]),
      el('div', { class: 'form-actions' }, [saveReceiptSettings])
    ]),
    el('section', { class: 'card', id: 'seal' }, [
      el('h2', { text: '印章與 Logo' }),
      el('p', { class: 'hint', text: '圖檔存在 Firebase，只有管理者看得到；不會放進備份檔，也不在 GitHub 上。換新印章時重新上傳即可。' }),
      sealBox
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '行事曆自訂事項' }),
      el('p', { class: 'hint', text: '例如會員大會、向主管機關報送預算決算。總覽頁會顯示，並可匯出到 Google 日曆。' }),
      table(['日期', '事項', '操作'], calBody),
      el('div', { class: 'form-actions' }, [addCalButton, saveCal])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '帳號對應' }),
      el('p', { class: 'hint', text: '匯入明細時記住的「對方帳號 → 會員」。' }),
      Object.keys(settings.payerMap).length ? payerList : el('p', { class: 'hint', text: '目前沒有。' })
    ]),
    el('section', { class: 'card', id: 'backup' }, [
      el('h2', { text: '備份' }),
      el('p', { class: 'hint', text: 'Firebase 免費方案沒有自動備份。超過 7 天沒備份時，每頁上方會出現「立即備份到雲端硬碟」。備份檔含會員個資，請勿上傳到 GitHub。' }),
      lastBackup,
      el('div', { class: 'actions' }, [backupDrive, backupDownload])
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '匯入／還原' }),
      el('p', { class: 'hint', text: '選擇本網站的 JSON 備份檔，或第一次使用的 data/import-members.json。同編號的資料會被覆蓋，其他不受影響。' }),
      field('檔案', file),
      el('label', { class: 'field field-check' }, [restoreSettings, el('span', { text: '同時還原設定（會費、期初、科目、預算等）' })]),
      el('div', { class: 'form-actions' }, [importButton]),
      importStatus
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '操作紀錄' }),
      el('p', { class: 'hint', text: '每次新增、修改、作廢、刪除、解鎖、匯入都有紀錄。' }),
      auditButton, auditBox
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '資安提醒' }),
      el('ul', { class: 'plain-list' }, [
        '資料只存在 Firebase 與你的 Google 雲端硬碟，只有管理者帳號能讀寫；GitHub 上只有程式碼。',
        '網路郵局的帳號密碼請自己登入，不要存進網站或貼給任何人。',
        `期初日期：${toRoc(settings.opening.date)}。`
      ].map((t) => el('li', { text: t })))
    ])
  );
});
