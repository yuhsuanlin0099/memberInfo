/**
 * 學會對外補助：補助其他單位辦理的論壇、研討會。
 * 記錄核定、撥款、結案報告與領據；下載預填好的結案報告書與領據（Word）給受補助單位。
 */
import { startPage, url } from '../app.js';
import { ORG_NAME, ORG_TAX_ID } from '../firebase-config.js';
import { saveSettings } from '../store.js';
import {
  SUBSIDY_CATEGORIES, subsidyDue, subsidyStatus, subsidyReportDoc, subsidyVoucherDoc, isSafeUrl, yearOf
} from '../grantwork.js';
import { download } from '../export.js';
import { todayIso, toRoc, rocYearOf } from '../dates.js';
import { el, $, toast, confirmDialog, replace, queryParam, formatNumber, statusBadge } from '../ui.js';
import { field, input, select, textarea, dateInput, moneyInput } from '../forms.js';

/** @typedef {import('../grantwork.js').Subsidy} Subsidy */

/** 類別對應的預算科目。 */
const CATEGORY_SUBJECT = Object.freeze({ 亞洲基礎造形論壇: 'E7', 學術交流相關活動: 'E8', 其他: '' });

startPage('grants', ({ settings, ledger }) => {
  const main = $('#main');
  const today = todayIso();
  const org = { org: ORG_NAME, taxId: ORG_TAX_ID, email: settings.orgEmail };
  const persist = async (/** @type {Subsidy[]} */ subsidies, /** @type {string} */ label) => {
    const next = { ...settings, subsidies };
    await saveSettings(next, label);
    Object.assign(settings, next);
  };

  // ── 表單 ──
  const unit = input({ maxlength: 60, placeholder: '例：國立臺灣藝術大學視覺傳達設計學系' });
  const activity = input({ maxlength: 100 });
  const category = select([...SUBSIDY_CATEGORIES], SUBSIDY_CATEGORIES[1]);
  const activityDate = dateInput('');
  const amount = moneyInput(null);
  const meeting = input({ maxlength: 40, placeholder: '例：第十二屆第五次理監事會議' });
  const meetingDate = dateInput('');
  const contact = input({ maxlength: 40, placeholder: '受補助單位承辦人' });
  const email = input({ type: 'email', maxlength: 100 });
  const reportDue = dateInput('');
  const note = textarea('', 2);
  const submit = el('button', { type: 'submit', class: 'btn btn-primary', text: '新增補助' });
  const cancel = el('button', { type: 'button', class: 'btn', text: '取消編輯', hidden: '' });
  /** @type {Subsidy|null} */
  let editing = null;

  const fill = (/** @type {Subsidy|null} */ s) => {
    editing = s;
    unit.value = s?.unit ?? '';
    activity.value = s?.activity ?? '';
    category.value = s?.category ?? SUBSIDY_CATEGORIES[1];
    activityDate.input.value = s?.activityDate ? toRoc(s.activityDate) : '';
    amount.input.value = s?.amount ? formatNumber(s.amount) : '';
    meeting.value = s?.meeting ?? '';
    meetingDate.input.value = s?.meetingDate ? toRoc(s.meetingDate) : '';
    contact.value = s?.contact ?? '';
    email.value = s?.email ?? '';
    reportDue.input.value = s?.reportDue ? toRoc(s.reportDue) : '';
    note.value = s?.note ?? '';
    submit.textContent = s ? '儲存修改' : '新增補助';
    cancel.hidden = !s;
  };
  cancel.addEventListener('click', () => fill(null));

  const form = el('form', { class: 'card', novalidate: '' }, [
    el('h2', { text: '新增或修改補助' }),
    el('div', { class: 'form-grid' }, [
      field('受補助單位', unit), field('活動名稱', activity), field('類別', category), field('活動日期（結束日）', activityDate.input),
      field('核定金額（元）', amount.input), field('核定會議', meeting), field('會議日期', meetingDate.input),
      field('聯絡人', contact), field('聯絡 Email', email), field('結案報告期限', reportDue.input, '空白＝活動後 2 個月')
    ]),
    field('備註', note),
    el('div', { class: 'form-actions' }, [cancel, submit])
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const amt = amount.read();
    const ad = activityDate.read();
    const md = meetingDate.read();
    const rd = reportDue.read();
    if (!unit.value.trim() || !activity.value.trim()) {
      toast('請填受補助單位和活動名稱。', 'error');
      return;
    }
    if (typeof amt !== 'number' || amt <= 0) {
      toast('請填核定金額。', 'error');
      return;
    }
    if (ad === null || md === null || rd === null) {
      toast('日期格式不正確（民國年，例如 116/10/20）。', 'error');
      return;
    }
    /** @type {Subsidy} */
    const s = {
      ...(editing ?? { id: `S${Date.now().toString(36)}`, entryId: '', reportReceivedOn: '', voucherReceivedOn: '', files: [] }),
      year: yearOf(ad || md || today) || rocYearOf(today), category: category.value, unit: unit.value.trim(), activity: activity.value.trim(),
      activityDate: ad, amount: amt, meeting: meeting.value.trim(), meetingDate: md, contact: contact.value.trim(), email: email.value.trim(),
      reportDue: rd, note: note.value.trim()
    };
    const list = editing ? settings.subsidies.map((x) => (x.id === s.id ? s : x)) : [...settings.subsidies, s];
    persist(list, editing ? '修改對外補助' : '新增對外補助').then(() => {
      toast('已儲存。');
      fill(null);
      if (![...yearSel.options].some((o) => o.value === String(s.year))) {
        yearSel.append(el('option', { value: String(s.year), text: `${s.year} 年度` }));
      }
      yearSel.value = String(s.year);
      render();
    }).catch((e) => toast(`儲存失敗：${e?.message ?? e}`, 'error'));
  });

  // ── 清單 ──
  const listBox = el('div');
  const years = () => [...new Set([rocYearOf(today), ...settings.subsidies.map((s) => s.year)])].sort((a, b) => b - a);
  const yearSel = select(years().map((y) => ({ value: String(y), label: `${y} 年度` })), queryParam('year') || String(rocYearOf(today)));

  /**
   * 一筆補助的卡片。
   * @param {Subsidy} s
   * @returns {HTMLElement}
   */
  const card = (s) => {
    const st = subsidyStatus(s, today);
    const due = subsidyDue(s);
    const entry = ledger.find((e) => e.id === s.entryId);
    const update = (/** @type {Partial<Subsidy>} */ patch, /** @type {string} */ label) => persist(settings.subsidies.map((x) => (x.id === s.id ? { ...x, ...patch } : x)), label)
      .then(render).catch((e) => toast(`儲存失敗：${e?.message ?? e}`, 'error'));

    const reportBtn = el('button', { type: 'button', class: 'btn btn-small', text: '下載結案報告書（已預填）' });
    reportBtn.addEventListener('click', () => download(`${s.activity}_結案報告書.doc`, subsidyReportDoc(s, org), 'application/msword'));
    const voucherBtn = el('button', { type: 'button', class: 'btn btn-small', text: '下載領據（已預填）' });
    voucherBtn.addEventListener('click', () => download(`${s.activity}_領據.doc`, subsidyVoucherDoc(s, org), 'application/msword'));

    // 撥款：連結支出
    const candidates = ledger.filter((e) => e.status !== 'void' && e.kind === 'expense' && (e.amount === s.amount || e.id === s.entryId)
      && (!CATEGORY_SUBJECT[/** @type {keyof typeof CATEGORY_SUBJECT} */ (s.category)] || e.subject === CATEGORY_SUBJECT[/** @type {keyof typeof CATEGORY_SUBJECT} */ (s.category)]));
    const entrySel = select([{ value: '', label: '— 選擇撥款的支出 —' }, ...candidates.map((e) => ({ value: e.id, label: `${e.no} ${toRoc(e.date)} ${formatNumber(e.amount)} 元 ${e.summary}` }))], s.entryId);
    entrySel.addEventListener('input', () => update({ entryId: entrySel.value }, '對外補助連結撥款'));
    const subject = CATEGORY_SUBJECT[/** @type {keyof typeof CATEGORY_SUBJECT} */ (s.category)];
    const newPay = el('a', {
      class: 'btn btn-small',
      href: url(`html/entry.html?kind=expense&amount=${s.amount}${subject ? `&subject=${subject}` : ''}&counterparty=${encodeURIComponent(s.unit)}&summary=${encodeURIComponent(`補助${s.unit}辦理${s.activity}`.slice(0, 100))}`),
      text: '新增撥款支出'
    });

    const received = (/** @type {'reportReceivedOn'|'voucherReceivedOn'} */ key, /** @type {string} */ label) => {
      const box = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox', class: 'checkbox' }));
      box.checked = Boolean(s[key]);
      box.addEventListener('change', () => update({ [key]: box.checked ? today : '' }, `${label}${box.checked ? '已收到' : '取消'}`));
      return el('label', { class: 'field-check' }, [box, el('span', { text: s[key] ? `${label}（${toRoc(s[key])} 收到）` : label })]);
    };

    // 檔案連結（對方交回的報告 PDF 等）
    const fileTitle = input({ maxlength: 40, placeholder: '例：結案報告 PDF', 'aria-label': '檔案名稱' });
    const fileUrl = input({ type: 'url', maxlength: 500, placeholder: 'https://…', 'aria-label': '檔案連結' });
    const addFile = el('button', { type: 'button', class: 'btn btn-small', text: '加入' });
    addFile.addEventListener('click', () => {
      if (!isSafeUrl(fileUrl.value.trim())) {
        toast('請貼 https 開頭的網址。', 'error');
        return;
      }
      update({ files: [...s.files, { title: fileTitle.value.trim() || '檔案', url: fileUrl.value.trim() }] }, '對外補助加入檔案');
    });
    const edit = el('button', { type: 'button', class: 'btn btn-small', text: '編輯' });
    edit.addEventListener('click', () => {
      fill(s);
      form.scrollIntoView({ behavior: 'smooth' });
    });
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '刪除' });
    remove.addEventListener('click', async () => {
      if (await confirmDialog(`刪除「${s.activity}」這筆補助紀錄？（撥款的支出不會被刪除）`, { okText: '刪除' })) {
        persist(settings.subsidies.filter((x) => x.id !== s.id), '刪除對外補助').then(render).catch((e) => toast(`刪除失敗：${e?.message ?? e}`, 'error'));
      }
    });

    return el('section', { class: `card subsidy-card${st === '逾期未交' ? ' is-urgent' : ''}` }, [
      el('div', { class: 'section-head' }, [el('h2', { text: s.activity }), statusBadge(st)]),
      el('p', { class: 'hint', text: [s.unit, s.category, s.activityDate ? `活動 ${toRoc(s.activityDate)}` : '', `核定 ${formatNumber(s.amount)} 元`, s.meeting].filter(Boolean).join('｜') }),
      el('dl', { class: 'info-list' }, [
        el('dt', { text: '撥款' }), el('dd', {}, [entry ? el('a', { href: url(`html/entry.html?id=${encodeURIComponent(entry.id)}`), text: `${entry.no}（${toRoc(entry.date)}）` }) : el('span', { text: '尚未撥款' })]),
        el('dt', { text: '結案報告期限' }), el('dd', { text: due ? toRoc(due) : '—' }),
        el('dt', { text: '聯絡人' }), el('dd', { text: [s.contact, s.email].filter(Boolean).join('　') || '—' })
      ]),
      el('div', { class: 'actions no-print' }, [reportBtn, voucherBtn]),
      el('div', { class: 'form-grid no-print' }, [field('撥款支出', entrySel)]),
      entry ? null : el('div', { class: 'actions no-print' }, [newPay]),
      el('div', { class: 'checks' }, [received('reportReceivedOn', '結案報告'), received('voucherReceivedOn', '領據正本')]),
      s.files.length ? el('ul', { class: 'plain-list' }, s.files.map((f) => el('li', {}, [el('a', { href: f.url, target: '_blank', rel: 'noopener', text: f.title })]))) : null,
      el('div', { class: 'form-grid no-print' }, [field('檔案名稱', fileTitle), field('連結', fileUrl)]),
      el('div', { class: 'actions no-print' }, [addFile, edit, remove]),
      s.note ? el('p', { class: 'hint', text: s.note }) : null
    ]);
  };

  const render = () => {
    const y = Number(yearSel.value);
    const list = settings.subsidies.filter((s) => s.year === y).sort((a, b) => (a.activityDate || '9').localeCompare(b.activityDate || '9'));
    const total = list.reduce((t, s) => t + s.amount, 0);
    replace(listBox,
      el('p', { class: 'result-count', text: `${y} 年度：${list.length} 筆，核定合計 ${formatNumber(total)} 元；已結案 ${list.filter((s) => subsidyStatus(s, today) === '已結案').length} 筆。` }),
      ...(list.length ? list.map(card) : [el('p', { class: 'hint', text: '這個年度還沒有對外補助。' })]));
  };
  yearSel.addEventListener('input', render);

  main.append(
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: url('html/grants.html'), text: '← 補助案' })]),
    el('h1', { text: '學會對外補助' }),
    el('p', { class: 'hint', text: '學會補助其他單位辦理的論壇、研討會。流程：理監事會核定 → 登記在這裡 → 撥款（新增支出並連結）→ 寄預填好的結案報告書與領據給對方 → 收到報告與領據正本後勾選，就結案。逾期未交會出現在總覽。' }),
    el('div', { class: 'filters no-print' }, [yearSel]),
    listBox,
    form
  );
  render();
});
