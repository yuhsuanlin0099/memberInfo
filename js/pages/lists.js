/**
 * 查詢與名單：有效會員查詢（可存常用條件）、待續繳、新進會員、會籍異動、年度統計、全部繳費紀錄。
 */
import { startPage, url } from '../app.js';
import {
  currentRocYear, isCovered, isValidMember, lastPaidYear, paymentStatus, compareMembers, yearStats
} from '../logic.js';
import { saveSettings } from '../store.js';
import { memberRows, paymentRows } from '../reports.js';
import { downloadXlsx, downloadCsv, todayString } from '../export.js';
import { el, $, td, statusBadge, toast, confirmDialog, formatNumber, parseIntOrNull, replace } from '../ui.js';

/** @typedef {import('../logic.js').Member} Member */
/** @typedef {import('../export.js').Row} Row */

const MODES = Object.freeze([
  { id: 'valid', label: '有效會員查詢' },
  { id: 'due', label: '待續繳名單' },
  { id: 'new', label: '新進會員' },
  { id: 'status', label: '會籍異動（退會、除籍、歿）' },
  { id: 'pending', label: '待確認與入會審核中' },
  { id: 'stats', label: '年度統計' },
  { id: 'payments', label: '全部繳費紀錄' }
]);

startPage('lists', ({ members, settings }) => {
  const year = currentRocYear();
  const input = (/** @type {Object<string, string|number|boolean>} */ attrs) => /** @type {HTMLInputElement} */ (el('input', { class: 'input', autocomplete: 'off', ...attrs }));
  const field = (/** @type {string} */ label, /** @type {HTMLElement} */ control) => el('label', { class: 'field' }, [el('span', { text: label }), control]);
  const check = (/** @type {string} */ label, /** @type {HTMLInputElement} */ control) => el('label', { class: 'field field-check' }, [control, el('span', { text: label })]);

  const mode = /** @type {HTMLSelectElement} */ (el('select', { class: 'input' }, MODES.map((m) => el('option', { value: m.id, text: m.label }))));
  const queryYear = input({ value: String(year), inputmode: 'numeric', maxlength: 3 });
  const prevYears = /** @type {HTMLSelectElement} */ (el('select', { class: 'input' }, [0, 1, 2, 3, 4, 5]
    .map((n) => el('option', { value: String(n), text: n === 0 ? '不看前幾年' : `前 ${n} 年都要繳` }))));
  prevYears.value = '2';
  const includeCurrent = input({ type: 'checkbox', class: 'checkbox' });
  const fromJoin = input({ type: 'checkbox', class: 'checkbox', checked: true });
  const category = /** @type {HTMLSelectElement} */ (el('select', { class: 'input' }, ['全部', '個人會員', '學生會員']
    .map((v) => el('option', { value: v, text: v }))));
  const saved = /** @type {HTMLSelectElement} */ (el('select', { class: 'input' }));
  const saveButton = el('button', { type: 'button', class: 'btn btn-small', text: '儲存目前條件' });
  const deleteButton = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '刪除此常用條件' });

  const validPanel = el('div', { class: 'form-grid' }, [
    field('常用條件', saved),
    field('前幾年', prevYears),
    check('查詢年度本身也要已繳', includeCurrent),
    check('新會員從入會年度起算', fromJoin),
    el('div', { class: 'actions' }, [saveButton, deleteButton])
  ]);
  const summary = el('p', { class: 'result-count', 'aria-live': 'polite' });
  const rule = el('p', { class: 'hint' });
  const output = el('div', { class: 'table-wrap' });
  const xlsxButton = el('button', { type: 'button', class: 'btn', text: '匯出 Excel' });
  const csvButton = el('button', { type: 'button', class: 'btn', text: '匯出 CSV' });
  const printButton = el('button', { type: 'button', class: 'btn', text: '列印／PDF' });

  const renderSaved = () => {
    replace(saved,
      el('option', { value: '', text: '（自訂）' }),
      ...settings.savedQueries.map((q, i) => el('option', { value: String(i), text: q.name })));
  };

  /** @type {{name: string, rows: Row[]}} */
  let current = { name: '', rows: [] };

  /**
   * 畫表格並記下匯出內容。
   * @param {string} name
   * @param {string[]} headers
   * @param {HTMLElement[]} bodyRows
   * @param {Row[]} exportRows
   */
  const showTable = (name, headers, bodyRows, exportRows) => {
    current = { name, rows: exportRows };
    replace(output, el('table', { class: 'table table-cards' }, [
      el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { scope: 'col', text: h })))]),
      el('tbody', {}, bodyRows)
    ]));
  };

  /**
   * 一般名單表格。
   * @param {string} name
   * @param {Member[]} list
   * @param {number[]} years
   * @param {number} statusYear
   */
  const showMembers = (name, list, years, statusYear) => {
    const sorted = [...list].sort(compareMembers);
    summary.textContent = `共 ${sorted.length} 人`;
    showTable(name,
      ['會員證號碼', '姓名', '類別', '入會年度', ...years.map((y) => `${y}年`), '最後繳費', '狀態'],
      sorted.map((m) => el('tr', {}, [
        td('會員證號碼', el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: m.memberNo || '（無編號）' })),
        td('姓名', m.name),
        td('類別', m.category),
        td('入會年度', String(m.joinYear ?? '—'), 'center'),
        ...years.map((y) => td(`${y}年`, isCovered(m, y) ? '✓' : '', 'center')),
        td('最後繳費', String(lastPaidYear(m) ?? '—'), 'center'),
        td('狀態', statusBadge(paymentStatus(m, statusYear)))
      ])),
      memberRows(sorted, statusYear, years));
  };

  const byCategory = (/** @type {Member} */ m) => category.value === '全部' || m.category === category.value;

  const render = () => {
    const y = parseIntOrNull(queryYear.value) ?? year;
    validPanel.hidden = mode.value !== 'valid';
    rule.textContent = '';
    if (mode.value === 'valid') {
      const r = { prevYears: Number(prevYears.value), includeCurrent: includeCurrent.checked, fromJoin: fromJoin.checked };
      const years = [];
      for (let i = y - r.prevYears; i <= y; i += 1) {
        years.push(i);
      }
      const need = [];
      if (r.prevYears > 0) {
        need.push(`${y - r.prevYears}–${y - 1} 年都有繳`);
      }
      if (r.includeCurrent || r.prevYears === 0) {
        need.push(`${y} 年有繳`);
      }
      rule.textContent = `條件：會籍正常，且${need.join('、')}${r.fromJoin ? '；入會較晚者從入會年度起算（當年入會者看當年是否已繳）' : ''}。`;
      showMembers(`有效會員_${y}年`, members.filter(byCategory).filter((m) => isValidMember(m, y, r)), years, y);
    } else if (mode.value === 'due') {
      rule.textContent = `${y - 1} 年有繳、${y} 年還沒繳，且會籍正常。`;
      showMembers(`待續繳_${y}年`, members.filter(byCategory).filter((m) => m.status === '正常' && isCovered(m, y - 1) && !isCovered(m, y) && !isCovered(m, y + 1)), [y - 2, y - 1, y], y);
    } else if (mode.value === 'new') {
      rule.textContent = `${y} 年繳了入會費的會員（含重新入會）。`;
      showMembers(`新進會員_${y}年`, members.filter(byCategory).filter((m) => m.payments.some((p) => p.year === y && p.item === '入會費')), [y, y + 1], y);
    } else if (mode.value === 'status') {
      const list = members.filter(byCategory).filter((m) => m.status !== '正常').sort(compareMembers);
      summary.textContent = `共 ${list.length} 人`;
      /** @type {Row[]} */
      const rows = [['系統編號', '會員證號碼', '姓名', '類別', '會籍狀態', '變更年度', '最後繳費年度', '備註']];
      showTable('會籍異動', ['會員證號碼', '姓名', '類別', '會籍狀態', '變更年度', '最後繳費'], list.map((m) => {
        rows.push([m.key, m.memberNo, m.name, m.category, m.status, m.statusYear, lastPaidYear(m), m.note]);
        return el('tr', {}, [
          td('會員證號碼', el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: m.memberNo || '（無編號）' })),
          td('姓名', m.name), td('類別', m.category), td('會籍狀態', statusBadge(m.status)),
          td('變更年度', String(m.statusYear ?? '—'), 'center'), td('最後繳費', String(lastPaidYear(m) ?? '—'), 'center')
        ]);
      }), rows);
    } else if (mode.value === 'pending') {
      const list = members.filter(byCategory).filter((m) => m.pending || m.applyStatus === '申請中').sort(compareMembers);
      summary.textContent = `共 ${list.length} 人`;
      /** @type {Row[]} */
      const rows = [['系統編號', '會員證號碼', '姓名', '類別', '入會審核', '待確認事項']];
      showTable('待確認', ['會員證號碼', '姓名', '類別', '入會審核', '待確認事項'], list.map((m) => {
        rows.push([m.key, m.memberNo, m.name, m.category, m.applyStatus ?? '正式', m.pending ?? '']);
        return el('tr', {}, [
          td('會員證號碼', el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: m.memberNo || '（無編號）' })),
          td('姓名', m.name), td('類別', m.category), td('入會審核', statusBadge(m.applyStatus ?? '正式')), td('待確認事項', m.pending ?? '')
        ]);
      }), rows);
    } else if (mode.value === 'stats') {
      const years = new Set([year, year + 1]);
      for (const m of members) {
        for (const p of m.payments) {
          years.add(p.year);
        }
      }
      const sortedYears = [...years].sort((a, b) => b - a);
      summary.textContent = `共 ${sortedYears.length} 個年度`;
      /** @type {Row[]} */
      const rows = [['年度', '繳費人數（個人）', '繳費人數（學生）', '繳費人數（合計）', '新進會員（個人）', '新進會員（學生）', '會費收入（元）']];
      showTable('年度統計', rows[0].map(String), sortedYears.map((yy) => {
        const s = yearStats(members, yy);
        const total = s.paid.個人會員 + s.paid.學生會員;
        rows.push([yy, s.paid.個人會員, s.paid.學生會員, total, s.joined.個人會員, s.joined.學生會員, s.income]);
        return el('tr', {}, [
          td('年度', String(yy)),
          td('繳費（個人）', formatNumber(s.paid.個人會員), 'num'), td('繳費（學生）', formatNumber(s.paid.學生會員), 'num'),
          td('繳費（合計）', formatNumber(total), 'num'),
          td('新進（個人）', formatNumber(s.joined.個人會員), 'num'), td('新進（學生）', formatNumber(s.joined.學生會員), 'num'),
          td('收入（元）', formatNumber(s.income), 'num')
        ]);
      }), rows);
      rule.textContent = '收入只計算有記錄金額的繳費（依會費所屬年度）。';
    } else {
      const rows = paymentRows(members.filter(byCategory));
      summary.textContent = `共 ${rows.length - 1} 筆繳費紀錄（畫面只顯示前 200 筆，匯出為全部）`;
      showTable('繳費紀錄', rows[0].map(String), rows.slice(1, 201).map((r) => el('tr', {},
        r.map((v, i) => td(String(rows[0][i]), v === null || v === undefined ? '' : String(v))))), rows);
    }
  };

  saved.addEventListener('input', () => {
    const q = settings.savedQueries[Number(saved.value)];
    if (saved.value !== '' && q) {
      prevYears.value = String(q.prevYears);
      includeCurrent.checked = q.includeCurrent;
      fromJoin.checked = q.fromJoin;
    }
    render();
  });
  for (const control of [prevYears, includeCurrent, fromJoin]) {
    control.addEventListener('input', () => {
      saved.value = '';
      render();
    });
  }
  for (const control of [mode, queryYear, category]) {
    control.addEventListener('input', render);
  }
  saveButton.addEventListener('click', () => {
    const name = window.prompt('常用條件名稱（例如：理監事選舉資格）', '');
    if (!name || name.trim() === '') {
      return;
    }
    const next = {
      ...settings,
      savedQueries: [...settings.savedQueries, {
        name: name.trim().slice(0, 50), prevYears: Number(prevYears.value), includeCurrent: includeCurrent.checked, fromJoin: fromJoin.checked
      }]
    };
    saveSettings(next).then(() => {
      settings.savedQueries = next.savedQueries;
      renderSaved();
      saved.value = String(settings.savedQueries.length - 1);
      toast('已儲存常用條件。');
    }).catch((error) => toast(`儲存失敗：${error?.message ?? error}`, 'error'));
  });
  deleteButton.addEventListener('click', () => {
    const index = Number(saved.value);
    if (saved.value === '' || !settings.savedQueries[index]) {
      toast('請先選擇要刪除的常用條件。', 'error');
      return;
    }
    void confirmDialog(`確定刪除常用條件「${settings.savedQueries[index].name}」？`, { okText: '刪除', danger: true }).then((ok) => {
      if (!ok) {
        return;
      }
      const next = { ...settings, savedQueries: settings.savedQueries.filter((_, i) => i !== index) };
      saveSettings(next).then(() => {
        settings.savedQueries = next.savedQueries;
        renderSaved();
        render();
        toast('已刪除。');
      }).catch((error) => toast(`刪除失敗：${error?.message ?? error}`, 'error'));
    });
  });
  const filename = () => `${current.name}_${todayString()}`;
  xlsxButton.addEventListener('click', () => downloadXlsx(filename(), [{ name: current.name, rows: current.rows }]));
  csvButton.addEventListener('click', () => downloadCsv(filename(), current.rows));
  printButton.addEventListener('click', () => window.print());

  $('#main').append(
    el('div', { class: 'section-head' }, [el('h1', { text: '查詢與名單' }), el('a', { class: 'btn btn-primary no-print', href: url('html/remind.html'), text: '會費催繳' })]),
    el('section', { class: 'card no-print' }, [
      el('div', { class: 'form-grid' }, [field('名單', mode), field('年度（民國）', queryYear), field('類別', category)]),
      validPanel
    ]),
    rule,
    el('div', { class: 'list-head' }, [summary, el('div', { class: 'actions no-print' }, [xlsxButton, csvButton, printButton])]),
    output
  );
  renderSaved();
  if (settings.savedQueries.length > 0) {
    saved.value = '0';
    saved.dispatchEvent(new Event('input'));
  } else {
    render();
  }
});
