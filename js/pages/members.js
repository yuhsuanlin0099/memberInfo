/**
 * 會員列表：搜尋、篩選、匯出。
 */
import { sortable, chipBar } from '../sort.js';
import { startPage, url } from '../app.js';
import { currentRocYear, isCovered, lastPaidYear, paymentStatus, compareMembers, normalizeName } from '../logic.js';
import { memberRows } from '../reports.js';
import { downloadXlsx, downloadCsv, todayString } from '../export.js';
import { el, $, td, statusBadge, queryParam, replace } from '../ui.js';

const SHOW_YEARS = 5;

startPage('members', ({ members }) => {
  const year = currentRocYear();
  const years = Array.from({ length: SHOW_YEARS }, (_, i) => year - SHOW_YEARS + 1 + i);

  const search = el('input', {
    type: 'search', class: 'input', id: 'search', placeholder: '輸入姓名或會員證號碼', autocomplete: 'off'
  });
  const category = el('select', { class: 'input', id: 'category' }, ['全部', '個人會員', '學生會員']
    .map((v) => el('option', { value: v, text: v })));
  const status = el('select', { class: 'input', id: 'status' }, ['全部', '有效', '待續繳', '停繳', '申請中', '退會', '除籍', '歿', '待確認']
    .map((v) => el('option', { value: v, text: v })));
  const initialStatus = queryParam('status');
  if (initialStatus) {
    /** @type {HTMLSelectElement} */ (status).value = initialStatus;
  }
  const count = el('p', { class: 'result-count', 'aria-live': 'polite' });
  const tbody = el('tbody');
  /** @type {import('../sort.js').SortColumn<import('../logic.js').Member>[]} */
  const cols = [
    { label: '會員證號碼', value: (m) => m.memberNo }, { label: '姓名', value: (m) => m.name }, { label: '類別', value: (m) => m.category },
    ...years.map((y) => ({ label: `${y}年` })), { label: '最後繳費', value: (/** @type {import('../logic.js').Member} */ m) => lastPaidYear(m) ?? 0 },
    { label: '狀態', value: (/** @type {import('../logic.js').Member} */ m) => paymentStatus(m, year) }
  ];
  const sorter = sortable('members', cols, () => render());
  const unpaidYears = (/** @type {import('../logic.js').Member} */ m) => year - (lastPaidYear(m) ?? year);
  const chips = chipBar([
    { value: 'due', label: `${year} 年未繳` }, { value: 'two', label: '欠繳 2 年以上' }, { value: 'new', label: `${year} 年新入會` }, { value: 'student', label: '學生會員' }
  ], '', () => render());
  const xlsxButton = el('button', { type: 'button', class: 'btn', text: '匯出 Excel' });
  const csvButton = el('button', { type: 'button', class: 'btn', text: '匯出 CSV' });
  const printButton = el('button', { type: 'button', class: 'btn', text: '列印／PDF' });

  /** @returns {import('../logic.js').Member[]} */
  const filtered = () => {
    const keyword = normalizeName(/** @type {HTMLInputElement} */ (search).value).toLowerCase();
    const cat = /** @type {HTMLSelectElement} */ (category).value;
    const st = /** @type {HTMLSelectElement} */ (status).value;
    return members
      .filter((m) => (cat === '全部' || m.category === cat))
      .filter((m) => (st === '全部' || (st === '待確認' ? Boolean(m.pending) : paymentStatus(m, year) === st)))
      .filter((m) => keyword === ''
        || normalizeName(m.name).toLowerCase().includes(keyword)
        || m.memberNo.toLowerCase().includes(keyword)
        || m.oldNos.toLowerCase().includes(keyword))
      .filter((m) => {
        const c = chips.value();
        const st2 = paymentStatus(m, year);
        return !c || (c === 'due' && st2 === '待續繳') || (c === 'two' && ['待續繳', '停繳'].includes(st2) && unpaidYears(m) >= 2)
          || (c === 'new' && m.payments.some((p) => p.item === '入會費' && p.year === year)) || (c === 'student' && m.category === '學生會員');
      })
      .sort(compareMembers);
  };

  const render = () => {
    const list = sorter.apply(filtered());
    count.textContent = `共 ${list.length} 人`;
    replace(tbody, ...list.map((m) => el('tr', {}, [
      td('會員證號碼', el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: m.memberNo || '（無編號）' })),
      td('姓名', el('span', {}, [
        el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: m.name }),
        m.pending ? el('span', { class: 'tag tag-warn', title: m.pending, text: '待確認' }) : null
      ])),
      td('類別', m.category),
      ...years.map((y) => td(`${y}年`, isCovered(m, y) ? '✓' : '', 'center')),
      td('最後繳費', String(lastPaidYear(m) ?? '—'), 'center'),
      td('狀態', statusBadge(paymentStatus(m, year)))
    ])));
  };

  const filename = () => `會員名單_${todayString()}`;
  xlsxButton.addEventListener('click', () => {
    downloadXlsx(filename(), [{ name: '會員名單', rows: memberRows(sorter.apply(filtered()), year, years) }]);
  });
  csvButton.addEventListener('click', () => downloadCsv(filename(), memberRows(sorter.apply(filtered()), year, years)));
  printButton.addEventListener('click', () => window.print());
  for (const control of [search, category, status]) {
    control.addEventListener('input', render);
  }

  $('#main').append(
    el('div', { class: 'section-head' }, [
      el('h1', { text: '會員列表' }),
      el('a', { class: 'btn btn-primary no-print', href: url('html/add-member.html'), text: '＋ 新增會員' })
    ]),
    el('section', { class: 'toolbar no-print' }, [
      el('label', { class: 'field field-grow' }, [el('span', { text: '搜尋' }), search]),
      el('label', { class: 'field' }, [el('span', { text: '類別' }), category]),
      el('label', { class: 'field' }, [el('span', { text: `${year} 年狀態` }), status])
    ]),
    chips.node,
    el('div', { class: 'list-head' }, [count, sorter.mobile, el('div', { class: 'actions no-print' }, [xlsxButton, csvButton, printButton])]),
    el('div', { class: 'table-wrap' }, [
      el('table', { class: 'table table-cards' }, [
        sorter.thead,
        tbody
      ])
    ])
  );
  render();
  search.focus();
});
