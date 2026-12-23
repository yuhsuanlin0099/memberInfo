/**
 * 收支明細（流水帳）：篩選、各帳戶餘額、匯出、列印。
 */
import { sortable, chipBar } from '../sort.js';
import { startPage, url } from '../app.js';
import { currentRocYear } from '../logic.js';
import { KIND_LABELS, findSubject, accountBalances, accountLedger, compareEntries, cashDate } from '../finance.js';
import { rocYearOf, toRoc, todayIso } from '../dates.js';
import { ledgerRows } from '../reports.js';
import { downloadXlsx, downloadCsv } from '../export.js';
import { el, $, td, statusBadge, formatNumber, replace, queryParam } from '../ui.js';
import { field, select, input, dateInput, moneyInput } from '../forms.js';

startPage('ledger', ({ ledger, grants, settings }) => {
  const year = currentRocYear();
  const years = [...new Set([year, ...ledger.map((e) => rocYearOf(e.date)).filter((y) => Number.isFinite(y))])].sort((a, b) => b - a);
  const subjects = settings.subjects;

  const yearSelect = select([{ value: 'all', label: '全部年度' }, ...years.map((y) => ({ value: String(y), label: `${y} 年` }))], queryParam('year') || String(year));
  const accountSelect = select([{ value: '', label: '全部帳戶' }, ...settings.accounts.map((a) => ({ value: a, label: a }))], queryParam('account'));
  const kindSelect = select([{ value: '', label: '全部' }, ...Object.entries(KIND_LABELS).map(([v, l]) => ({ value: v, label: l }))], '');
  const subjectSelect = select([{ value: '', label: '全部科目' }, ...subjects.map((s) => ({ value: s.code, label: `${s.group}｜${s.name}` }))], '');
  const fundSelect = select([{ value: '*', label: '全部經費' }, { value: '', label: '學會經費' }, ...grants.map((g) => ({ value: g.id, label: g.name }))], queryParam('fund') || '*');
  const statusSelect = select([{ value: 'normal', label: '正常' }, { value: 'void', label: '作廢' }, { value: 'all', label: '全部' }], 'normal');
  const flagSelect = select([
    { value: '', label: '不限' }, { value: 'nophoto', label: '支出沒有照片' }, { value: 'advance', label: '代墊未還' }, { value: 'pending', label: '暫收款（待確認）' }
  ], queryParam('flag'));
  const keyword = input({ type: 'search', placeholder: '摘要、對象、編號、經手人、憑證號碼、專案' });

  const balances = accountBalances(settings.opening, ledger, settings.accounts, todayIso());
  const summary = el('p', { class: 'result-count', 'aria-live': 'polite' });
  const tbody = el('tbody');
  const fromDate = dateInput('');
  const toDate = dateInput('');
  const minAmount = moneyInput(null);
  const maxAmount = moneyInput(null);
  const thisMonth = todayIso().slice(0, 7);
  const chips = chipBar([
    { value: 'month', label: '本月' }, { value: 'income', label: '只看收入' }, { value: 'expense', label: '只看支出' },
    { value: 'fee', label: '會費' }, { value: 'grant', label: '補助款' }, { value: 'nophoto', label: '缺照片' }, { value: 'big', label: '1 萬元以上' }
  ], '', () => render());
  /** @type {import('../sort.js').SortColumn<import('../finance.js').Entry>[]} */
  const baseCols = [
    { label: '編號', value: (e) => e.no }, { label: '日期', value: (e) => e.date }, { label: '摘要', value: (e) => e.summary },
    { label: '科目', value: (e) => findSubject(subjects, e.subject)?.name ?? '' },
    { label: '收入', value: (e) => (e.kind === 'income' ? e.amount : -1) }, { label: '支出', value: (e) => (e.kind === 'expense' ? e.amount : -1) },
    { label: '帳戶', value: (e) => e.account }
  ];
  const sorter = sortable('ledger', baseCols, () => render());
  const thead = sorter.thead;

  /** @returns {import('../finance.js').Entry[]} */
  const filtered = () => {
    const kw = keyword.value.trim().toLowerCase();
    return ledger.filter((e) => {
      if (yearSelect.value !== 'all' && rocYearOf(e.date) !== Number(yearSelect.value)) {
        return false;
      }
      if (accountSelect.value && e.account !== accountSelect.value && e.toAccount !== accountSelect.value && e.advance?.repayAccount !== accountSelect.value) {
        return false;
      }
      if (kindSelect.value && e.kind !== kindSelect.value) {
        return false;
      }
      if (subjectSelect.value && e.subject !== subjectSelect.value) {
        return false;
      }
      if (fundSelect.value !== '*' && e.fund !== fundSelect.value) {
        return false;
      }
      if (statusSelect.value !== 'all' && e.status !== statusSelect.value) {
        return false;
      }
      if (flagSelect.value === 'nophoto' && !(e.kind === 'expense' && e.attachments.length === 0)) {
        return false;
      }
      if (flagSelect.value === 'advance' && !(e.advance && !e.advance.repaidOn)) {
        return false;
      }
      if (flagSelect.value === 'pending' && e.subject !== 'B1') {
        return false;
      }
      const chip = chips.value();
      if ((chip === 'month' && !e.date.startsWith(thisMonth)) || (chip === 'income' && e.kind !== 'income') || (chip === 'expense' && e.kind !== 'expense')
        || (chip === 'fee' && e.subject !== 'I1') || (chip === 'grant' && !e.fund) || (chip === 'nophoto' && !(e.kind === 'expense' && e.attachments.length === 0))
        || (chip === 'big' && e.amount < 10000)) {
        return false;
      }
      const from = fromDate.read();
      const to = toDate.read();
      if ((from && e.date < from) || (to && e.date > to)) {
        return false;
      }
      const lo = minAmount.read();
      const hi = maxAmount.read();
      if ((typeof lo === 'number' && e.amount < lo) || (typeof hi === 'number' && e.amount > hi)) {
        return false;
      }
      if (kw) {
        const hay = [e.no, e.summary, e.counterparty, e.handler, e.voucherNo, e.project, e.note, String(e.amount), formatNumber(e.amount)].join(' ').toLowerCase();
        if (!hay.includes(kw)) {
          return false;
        }
      }
      return true;
    }).sort(compareEntries);
  };
  const sortedList = () => sorter.apply(filtered());

  const render = () => {
    const list = sortedList();
    const acct = accountSelect.value;
    /** @type {Map<string, number>} */
    const running = new Map();
    if (acct) {
      for (const r of accountLedger(settings.opening, ledger, acct)) {
        running.set(r.entry.id, r.balance);
      }
    }
    const income = list.filter((e) => e.kind === 'income' && e.status === 'normal').reduce((s, e) => s + e.amount, 0);
    const expense = list.filter((e) => e.kind === 'expense' && e.status === 'normal').reduce((s, e) => s + e.amount, 0);
    summary.textContent = `共 ${list.length} 筆｜收入 ${formatNumber(income)} 元｜支出 ${formatNumber(expense)} 元`;
    const headers = ['編號', '日期', '摘要', '科目', '收入', '支出', '帳戶', ...(acct ? ['餘額'] : []), '憑證', '狀態'];
    sorter.refresh([...baseCols, ...headers.slice(baseCols.length).map((label) => ({ label }))]);
    replace(tbody, ...list.map((e) => {
      const g = grants.find((x) => x.id === e.fund);
      const link = url(`html/entry.html?id=${encodeURIComponent(e.id)}`);
      const accountText = e.kind === 'transfer' ? `${e.account} → ${e.toAccount}` : e.advance ? `代墊：${e.advance.by}${e.advance.repaidOn ? `（${toRoc(e.advance.repaidOn)} 由${e.advance.repayAccount}還）` : '（未還）'}` : (e.account || '—');
      const tags = [g ? el('span', { class: 'tag', text: g.name }) : null, e.project ? el('span', { class: 'tag', text: e.project }) : null];
      return el('tr', { class: e.status === 'void' ? 'is-void' : null }, [
        td('編號', el('a', { href: link, text: e.no })),
        td('日期', toRoc(cashDate(e) && cashDate(e) !== e.date ? e.date : e.date)),
        td('摘要', el('span', {}, [el('a', { href: link, text: e.summary }), ...tags])),
        td('科目', findSubject(subjects, e.subject)?.name ?? (e.kind === 'transfer' ? '轉帳' : '')),
        td('收入', e.kind === 'income' ? formatNumber(e.amount) : '', 'num'),
        td('支出', e.kind === 'expense' ? formatNumber(e.amount) : '', 'num'),
        td('帳戶', accountText),
        ...(acct ? [td('餘額', running.has(e.id) ? formatNumber(running.get(e.id)) : '', 'num')] : []),
        td('憑證', e.attachments.length ? `📎 ${e.attachments.length}` : (e.kind === 'expense' ? '缺' : ''), 'center'),
        td('狀態', statusBadge(e.status === 'void' ? '作廢' : e.subject === 'B1' ? '待確認' : '正常'))
      ]);
    }));
  };

  const exportName = () => `收支明細_${yearSelect.value === 'all' ? '全部' : `${yearSelect.value}年`}_${todayIso()}`;
  const xlsx = el('button', { type: 'button', class: 'btn', text: '匯出 Excel' });
  const csv = el('button', { type: 'button', class: 'btn', text: '匯出 CSV' });
  const print = el('a', { class: 'btn', href: url(`html/print.html?doc=journal&from=${yearSelect.value === 'all' ? year : yearSelect.value}&to=${yearSelect.value === 'all' ? year : yearSelect.value}`), text: '列印流水帳' });
  xlsx.addEventListener('click', () => downloadXlsx(exportName(), [{ name: '收支明細', rows: ledgerRows(sortedList(), subjects, grants) }]));
  csv.addEventListener('click', () => downloadCsv(exportName(), ledgerRows(sortedList(), subjects, grants)));
  yearSelect.addEventListener('input', () => {
    const y = yearSelect.value === 'all' ? year : yearSelect.value;
    print.setAttribute('href', url(`html/print.html?doc=journal&from=${y}&to=${y}`));
  });
  for (const c of [yearSelect, accountSelect, kindSelect, subjectSelect, fundSelect, statusSelect, flagSelect, keyword, fromDate.input, toDate.input, minAmount.input, maxAmount.input]) {
    c.addEventListener('input', render);
  }

  const advanceOwed = ledger.filter((e) => e.status === 'normal' && e.advance && !e.advance.repaidOn);
  const pendingCount = ledger.filter((e) => e.status === 'normal' && e.subject === 'B1').length;

  $('#main').append(
    el('div', { class: 'section-head' }, [
      el('h1', { text: '收支明細' }),
      el('div', { class: 'actions no-print' }, [
        el('a', { class: 'btn btn-primary', href: url('html/entry.html?kind=expense'), text: '＋ 支出' }),
        el('a', { class: 'btn', href: url('html/inbox.html'), text: '📷 待整理收據' }),
        el('a', { class: 'btn btn-primary', href: url('html/entry.html?kind=income'), text: '＋ 收入' }),
        el('a', { class: 'btn', href: url('html/entry.html?kind=transfer'), text: '帳戶間轉帳' })
      ])
    ]),
    el('section', { class: 'stats' }, [
      ...settings.accounts.map((a) => el('a', { class: 'stat', href: url(`html/ledger.html?account=${encodeURIComponent(a)}`) }, [
        el('span', { class: 'stat-value', text: formatNumber(balances[a]) }), el('span', { class: 'stat-label', text: `${a}（今日餘額）` })
      ])),
      el('div', { class: 'stat' }, [
        el('span', { class: 'stat-value', text: formatNumber(settings.accounts.reduce((s, a) => s + balances[a], 0)) }), el('span', { class: 'stat-label', text: '合計' })
      ]),
      advanceOwed.length ? el('a', { class: 'stat stat-warn', href: url('html/ledger.html?flag=advance&year=all') }, [
        el('span', { class: 'stat-value', text: formatNumber(advanceOwed.reduce((s, e) => s + e.amount, 0)) }), el('span', { class: 'stat-label', text: `代墊未還（${advanceOwed.length} 筆）` })
      ]) : null,
      pendingCount ? el('a', { class: 'stat stat-warn', href: url('html/ledger.html?flag=pending&year=all') }, [
        el('span', { class: 'stat-value', text: String(pendingCount) }), el('span', { class: 'stat-label', text: '暫收款待確認' })
      ]) : null
    ]),
    el('p', { class: 'hint', text: `期初：${toRoc(settings.opening.date)}（只計算這天之後的收支，期初餘額在「設定」修改）。` }),
    el('section', { class: 'card no-print' }, [
      el('div', { class: 'form-grid' }, [
        field('年度', yearSelect), field('帳戶', accountSelect), field('類別', kindSelect), field('科目', subjectSelect),
        field('經費來源', fundSelect), field('狀態', statusSelect), field('篩選', flagSelect), field('搜尋', keyword, '也可以搜尋金額，例如 1500')
      ]),
      el('details', { class: 'more-filters' }, [el('summary', { text: '日期、金額範圍' }), el('div', { class: 'form-grid' }, [
        field('日期從', fromDate.input), field('到', toDate.input), field('金額至少', minAmount.input), field('最多', maxAmount.input)
      ])]),
      chips.node,
      el('p', { class: 'hint', text: '選擇單一帳戶時，會顯示每筆之後的餘額。' })
    ]),
    el('div', { class: 'list-head' }, [summary, sorter.mobile, el('div', { class: 'actions no-print' }, [xlsx, csv, print])]),
    el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [thead, tbody])])
  );
  render();
});
