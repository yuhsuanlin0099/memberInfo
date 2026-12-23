/**
 * 收據登記簿：電子收據清單、號碼連續檢查、還沒開收據的收入、紙本收據號、匯出。
 */
import { sortable } from '../sort.js';
import { startPage, url } from '../app.js';
import { unreceiptedIncome, receiptYear } from '../receipts.js';
import { downloadXlsx } from '../export.js';
import { rocYearOf, todayIso, toRoc, formatTimestamp, rocYearRange } from '../dates.js';
import { el, $, td, formatNumber, statusBadge, replace, queryParam, toast } from '../ui.js';
import { input, select, checkbox } from '../forms.js';

startPage('receipts', ({ ledger, receipts, settings }) => {
  const main = $('#main');
  const thisYear = rocYearOf(todayIso());
  const years = [...new Set([thisYear, ...receipts.map((r) => receiptYear(r.no))])].filter(Boolean).sort((a, b) => b - a);
  const yearSelect = select(years.map((y) => ({ value: String(y), label: `${y} 年` })), queryParam('year') || String(thisYear));
  const statusSelect = select([{ value: '', label: '全部狀態' }, { value: 'issued', label: '正常' }, { value: 'void', label: '作廢' }, { value: 'unsent', label: '尚未寄出' }], '');
  const search = input({ type: 'search', placeholder: '搜尋抬頭、繳款人、號碼', 'aria-label': '搜尋收據' });
  const body = el('tbody');
  const summary = el('p', { class: 'hint' });
  const gapBox = el('div');

  /** @type {import('../sort.js').SortColumn<import('../receipts.js').Receipt>[]} */
  const cols = [
    { label: '號碼', value: (r) => r.no }, { label: '開立日', value: (r) => r.date }, { label: '抬頭', value: (r) => r.title },
    { label: '金額', value: (r) => r.total }, { label: '對應收支' }, { label: '狀態', value: (r) => r.status }, { label: '寄出', value: (r) => r.sentAt }
  ];
  const sorter = sortable('receipts', cols, () => render());
  const render = () => {
    const y = Number(yearSelect.value);
    const q = search.value.trim();
    let list = receipts
      .filter((r) => receiptYear(r.no) === y)
      .filter((r) => !statusSelect.value || (statusSelect.value === 'unsent' ? r.status === 'issued' && !r.sentAt : r.status === statusSelect.value))
      .filter((r) => !q || `${r.no} ${r.title} ${r.payer} ${r.email} ${r.total}`.includes(q.replace(/,/gu, '')))
      .sort((a, b) => b.no.localeCompare(a.no));
    list = sorter.apply(list);
    replace(body, ...list.map((r) => {
      const nos = r.entryIds.map((id) => ledger.find((e) => e.id === id)?.no ?? '?').join('、');
      return el('tr', {}, [
        td('號碼', el('a', { href: url(`html/receipt.html?id=${encodeURIComponent(r.id)}`), text: r.no })),
        td('開立日', toRoc(r.date)),
        td('抬頭', `${r.title}${r.payer ? `（${r.payer}）` : ''}`),
        td('金額', formatNumber(r.total), 'num'),
        td('對應收支', nos),
        td('狀態', statusBadge(r.status === 'void' ? '作廢' : r.reissues ? '補發' : '正常')),
        td('寄出', r.sentAt ? formatTimestamp(r.sentAt).slice(0, 9) : '—')
      ]);
    }));
    const valid = receipts.filter((r) => receiptYear(r.no) === y && r.status === 'issued');
    summary.textContent = `${y} 年：${receipts.filter((r) => receiptYear(r.no) === y).length} 張（有效 ${valid.length} 張，合計 ${formatNumber(valid.reduce((s, r) => s + r.total, 0))} 元）`;
    // 號碼連續檢查
    const nums = receipts.filter((r) => receiptYear(r.no) === y).map((r) => Number(r.no.split('-')[1])).sort((a, b) => a - b);
    const gaps = [];
    for (let i = 1; i <= (nums.at(-1) ?? 0); i += 1) {
      if (!nums.includes(i)) {
        gaps.push(`E${y}-${String(i).padStart(4, '0')}`);
      }
    }
    replace(gapBox, gaps.length ? el('div', { class: 'notice notice-danger', text: `號碼不連續，缺少：${gaps.join('、')}。請確認資料是否完整（可能是匯入或還原不完整）。` }) : null);
  };
  for (const n of [yearSelect, statusSelect, search]) {
    n.addEventListener('input', render);
  }

  // 還沒開收據的收入
  const open = unreceiptedIncome(ledger, receipts, settings.opening.date);
  /** @type {Map<string, HTMLInputElement>} */
  const picks = new Map();
  const openBody = el('tbody', {}, open.map(({ entry, remaining }) => {
    const box = checkbox(false);
    box.setAttribute('aria-label', `選取 ${entry.no}`);
    picks.set(entry.id, box);
    return el('tr', {}, [
      td('選取', box),
      td('日期', toRoc(entry.date)),
      td('收支', el('a', { href: url(`html/entry.html?id=${encodeURIComponent(entry.id)}`), text: entry.no })),
      td('繳款人', entry.counterparty || '—'),
      td('摘要', entry.summary),
      td('未開金額', formatNumber(remaining), 'num'),
      td('紙本收據', entry.voucherType === '收據' && entry.voucherNo ? entry.voucherNo : '—'),
      td('操作', el('a', { class: 'btn btn-small', href: url(`html/receipt.html?entries=${encodeURIComponent(entry.id)}`), text: '開收據' }))
    ]);
  }));
  const batchButton = el('button', { type: 'button', class: 'btn btn-primary', text: '勾選的收入批次開立' });
  batchButton.addEventListener('click', () => {
    const ids = [...picks].filter(([, b]) => b.checked).map(([id]) => id);
    if (ids.length === 0) {
      toast('請先勾選收入。', 'error');
      return;
    }
    window.location.assign(url(`html/receipt-batch.html?entries=${encodeURIComponent(ids.join(','))}`));
  });

  const exportButton = el('button', { type: 'button', class: 'btn', text: '匯出收據登記簿（Excel）' });
  exportButton.addEventListener('click', () => {
    const y = Number(yearSelect.value);
    const [start, end] = rocYearRange(y);
    const paper = ledger.filter((e) => e.kind === 'income' && e.voucherType === '收據' && e.voucherNo && e.date >= start && e.date <= end && e.status === 'normal');
    downloadXlsx(`收據登記簿_${y}年`, [
      {
        name: '電子收據',
        rows: [['收據號碼', '開立日期', '抬頭', '抬頭統編', '繳款人', '品項', '金額', '對應收支', '狀態', '作廢原因', '補發次數', '寄出時間', '寄給', '驗證碼'],
          ...receipts.filter((r) => receiptYear(r.no) === y).sort((a, b) => a.no.localeCompare(b.no)).map((r) => [
            r.no, toRoc(r.date), r.title, r.titleTaxId, r.payer, r.items.map((i) => `${i.cat === '其他' ? i.text : i.cat}${i.text && i.cat !== '其他' ? `（${i.text}）` : ''} ${i.amount}`).join('；'),
            r.total, r.entryIds.map((id) => ledger.find((e) => e.id === id)?.no ?? '').join('、'), r.status === 'void' ? '作廢' : '正常', r.voidReason, r.reissues,
            r.sentAt ? formatTimestamp(r.sentAt) : '', r.sentTo, r.verify
          ])]
      },
      {
        name: '紙本收據',
        rows: [['紙本收據號', '日期', '收支編號', '繳款人', '摘要', '金額'], ...paper.map((e) => [e.voucherNo, toRoc(e.date), e.no, e.counterparty, e.summary, e.amount])]
      }
    ]);
  });

  main.append(
    el('div', { class: 'section-head' }, [el('h1', { text: '收據' }), el('div', { class: 'actions' }, [
      el('a', { class: 'btn btn-primary', href: url('html/receipt.html'), text: '開立收據' }),
      el('a', { class: 'btn', href: url('html/receipt-batch.html'), text: '批次開立' })
    ])]),
    el('section', { class: 'card' }, [
      el('h2', { text: `還沒開收據的收入（${open.length} 筆）` }),
      el('p', { class: 'hint', text: '期初日以後、學會自有經費的收入（不含補助款、暫收款、代收代付）。紙本收據號在收入的「憑證類型：收據」填寫。' }),
      open.length ? el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
        el('thead', {}, [el('tr', {}, ['', '日期', '收支', '繳款人', '摘要', '未開金額', '紙本收據', ''].map((h) => el('th', { text: h })))]), openBody
      ])]) : el('p', { text: '都開好了。' }),
      open.length ? batchButton : null
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '收據登記簿' }),
      el('div', { class: 'filters' }, [yearSelect, statusSelect, search, sorter.mobile, exportButton]),
      summary, gapBox,
      el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
        sorter.thead, body
      ])])
    ])
  );
  render();
});
