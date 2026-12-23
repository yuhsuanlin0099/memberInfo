/**
 * 財務摘要：給理事長、秘書長看的一頁。只有總數，沒有個人資料。
 * 可以列印／另存 PDF，或複製文字貼到 LINE（LINE 是你自己的帳號，由你貼上傳送）。
 */
import { startPage } from '../app.js';
import { ORG_NAME } from '../firebase-config.js';
import { paymentStatus } from '../logic.js';
import { financeSummary, summaryText, money, rocText } from '../meeting.js';
import { rocYearOf, todayIso } from '../dates.js';
import { el, $, replace, toast } from '../ui.js';
import { field, dateInput } from '../forms.js';

startPage('summary', ({ members, ledger, grants, settings }) => {
  const asOf = dateInput(todayIso());
  const out = el('div');
  const textBox = /** @type {HTMLTextAreaElement} */ (el('textarea', { class: 'input summary-text', rows: '14', readonly: '', 'aria-label': '摘要文字' }));
  const copy = el('button', { type: 'button', class: 'btn btn-primary', text: '複製文字（貼到 LINE）' });
  const share = el('button', { type: 'button', class: 'btn', text: '分享…' });
  const print = el('button', { type: 'button', class: 'btn', text: '列印／另存 PDF' });
  if (typeof navigator.share !== 'function') {
    share.hidden = true;
  }

  const render = () => {
    const iso = asOf.read() || todayIso();
    const year = rocYearOf(iso);
    const statuses = members.map((m) => paymentStatus(m, year));
    const s = financeSummary(settings, ledger, grants, iso, {
      active: statuses.filter((x) => x === '有效' || x === '待續繳').length,
      unpaid: statuses.filter((x) => x === '待續繳').length
    });
    textBox.value = summaryText(s, ORG_NAME);
    const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
    replace(out, el('section', { class: 'doc' }, [
      el('p', { class: 'doc-org', text: ORG_NAME }),
      el('h1', { class: 'doc-title', text: '財務摘要' }),
      el('p', { class: 'doc-center', text: `截至 ${rocText(iso)}` }),
      el('table', { class: 'doc-table' }, [el('tbody', {}, [
        ...s.balances.map((b) => el('tr', {}, [el('th', { text: `${b.account}餘額` }), el('td', { class: 'num', text: money(b.balance) })])),
        el('tr', { class: 'doc-total' }, [el('th', { text: '帳戶合計' }), el('td', { class: 'num', text: money(s.balanceTotal) })])
      ])]),
      el('h2', { class: 'doc-sub', text: `${s.year} 年度累計` }),
      el('table', { class: 'doc-table' }, [
        el('thead', {}, [el('tr', {}, ['', '實際', '預算', '執行率'].map((h) => el('th', { text: h })))]),
        el('tbody', {}, [
          el('tr', {}, [el('th', { text: '收入' }), el('td', { class: 'num', text: money(s.income) }), el('td', { class: 'num', text: money(s.incomeBudget) }), el('td', { class: 'num', text: pct(s.income, s.incomeBudget) })]),
          el('tr', {}, [el('th', { text: '支出' }), el('td', { class: 'num', text: money(s.expense) }), el('td', { class: 'num', text: money(s.expenseBudget) }), el('td', { class: 'num', text: pct(s.expense, s.expenseBudget) })]),
          el('tr', { class: 'doc-total' }, [el('th', { text: s.income - s.expense >= 0 ? '賸餘' : '短絀' }), el('td', { class: 'num', text: money(Math.abs(s.income - s.expense)) }), el('td', { text: '' }), el('td', { text: '' })]),
          el('tr', {}, [el('th', { text: '本月' }), el('td', { colspan: '3', text: `收入 ${money(s.monthIncome)}、支出 ${money(s.monthExpense)}` })])
        ])
      ]),
      s.topExpense.length ? el('h2', { class: 'doc-sub', text: '主要支出科目' }) : null,
      s.topExpense.length ? el('table', { class: 'doc-table' }, [el('tbody', {}, s.topExpense.map((t) => el('tr', {}, [el('th', { text: t.name }), el('td', { class: 'num', text: money(t.amount) })])))]) : null,
      s.grants.length ? el('h2', { class: 'doc-sub', text: '補助案' }) : null,
      s.grants.length ? el('table', { class: 'doc-table' }, [
        el('thead', {}, [el('tr', {}, ['計畫', '核定', '已支用', '執行率'].map((h) => el('th', { text: h })))]),
        el('tbody', {}, s.grants.map((g) => el('tr', {}, [el('td', { text: g.name }), el('td', { class: 'num', text: money(g.approved) }), el('td', { class: 'num', text: money(g.spent) }), el('td', { class: 'num', text: pct(g.spent, g.approved) })])))
      ]) : null,
      el('p', { class: 'doc-text', text: `會員：有效 ${s.memberStats.active} 位，${s.year} 年尚未繳費 ${s.memberStats.unpaid} 位。` }),
      el('p', { class: 'doc-note', text: `財務長 ${settings.officers.treasurer}　製表 ${rocText(todayIso())}` })
    ]));
  };
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(textBox.value);
      toast('已複製，可以貼到 LINE。');
    } catch {
      textBox.select();
      toast(document.execCommand('copy') ? '已複製，可以貼到 LINE。' : '請手動選取文字複製。', 'error');
    }
  });
  share.addEventListener('click', () => {
    navigator.share({ title: '財務摘要', text: textBox.value }).catch(() => undefined);
  });
  print.addEventListener('click', () => window.print());
  asOf.input.addEventListener('input', render);

  $('#main').append(
    el('div', { class: 'no-print' }, [
      el('h1', { text: '財務摘要' }),
      el('section', { class: 'card' }, [
        el('div', { class: 'form-grid' }, [field('截至', asOf.input)]),
        el('p', { class: 'hint', text: '給理事長、秘書長的報告：只有總數，沒有會員姓名與帳號。正式文件請用 PDF；平常聯絡可以複製文字貼到 LINE。' }),
        field('LINE 文字', textBox),
        el('div', { class: 'actions' }, [copy, share, print])
      ])
    ]),
    out
  );
  render();
});
