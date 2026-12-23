/**
 * 全站搜尋：會員、收支、收據、補助案一次找。可以搜尋姓名、號碼、摘要、金額（1500 或 1,500）。
 */
import { startPage, url } from '../app.js';
import { normalizeName } from '../logic.js';
import { findSubject } from '../finance.js';
import { toRoc } from '../dates.js';
import { el, $, formatNumber, replace, queryParam } from '../ui.js';
import { input } from '../forms.js';

const LIMIT = 50;

startPage('search', ({ members, ledger, receipts, grants, settings }) => {
  const box = input({ type: 'search', value: queryParam('q'), placeholder: '姓名、會員證號、摘要、收據號、金額…', 'aria-label': '搜尋', autocomplete: 'off' });
  const out = el('div', { 'aria-live': 'polite' });

  /**
   * 一組結果。
   * @param {string} title
   * @param {{href: string, main: string, sub: string, amount?: string}[]} rows
   * @param {number} total
   * @returns {HTMLElement}
   */
  const group = (title, rows, total) => el('section', { class: 'card search-group' }, [
    el('h2', { text: `${title}（${total}${total > rows.length ? `，只列前 ${rows.length} 筆` : ''}）` }),
    el('ul', { class: 'search-list' }, rows.map((r) => el('li', {}, [
      el('a', { href: r.href }, [el('span', { class: 'search-main', text: r.main }), r.amount ? el('span', { class: 'search-amount', text: r.amount }) : null]),
      el('div', { class: 'hint', text: r.sub })
    ])))
  ]);

  const run = () => {
    const raw = box.value.trim();
    const q = normalizeName(raw).toLowerCase();
    const digits = raw.replace(/[,\s元$]/gu, '');
    const amount = /^\d+$/u.test(digits) ? Number(digits) : null;
    const url2 = new URL(window.location.href);
    url2.searchParams.set('q', raw);
    window.history.replaceState(null, '', url2);
    if (!q) {
      replace(out, el('p', { class: 'hint', text: '輸入關鍵字開始搜尋。金額請輸入數字，例如 1500。' }));
      return;
    }
    const has = (/** @type {string[]} */ parts) => parts.join(' ').toLowerCase().includes(q);
    const m = members.filter((x) => has([normalizeName(x.name), x.memberNo, x.oldNos, x.note ?? '']));
    const l = ledger.filter((e) => (amount !== null && e.amount === amount) || has([e.no, e.summary, e.counterparty, e.handler, e.voucherNo, e.project, e.note]))
      .sort((a, b) => b.date.localeCompare(a.date));
    const r = receipts.filter((x) => (amount !== null && x.total === amount) || has([x.no, x.title, x.payer, x.email]))
      .sort((a, b) => b.no.localeCompare(a.no));
    const g = grants.filter((x) => has([x.name, x.agency, x.projectNo ?? '', x.pi ?? '']));
    const d = settings.documents.filter((x) => has([x.title, x.note, x.category, x.year ? String(x.year) : '']));
    const sub = settings.subsidies.filter((x) => (amount !== null && x.amount === amount) || has([x.unit, x.activity, x.meeting, x.contact]));
    const acts = grants.flatMap((gr) => gr.activities.filter((a) => has([a.name, a.place, a.speakers, a.summary])).map((a) => ({ gr, a })));
    const total = m.length + l.length + r.length + g.length + d.length + sub.length + acts.length;
    replace(out,
      el('p', { class: 'result-count', text: total ? `找到 ${total} 筆` : '沒有找到。可以試試只打姓氏、號碼後幾碼，或金額數字。' }),
      m.length ? group('會員', m.slice(0, LIMIT).map((x) => ({
        href: url(`html/member.html?id=${encodeURIComponent(x.key)}`), main: `${x.name} ${x.memberNo}`, sub: x.category
      })), m.length) : null,
      l.length ? group('收支', l.slice(0, LIMIT).map((e) => ({
        href: url(`html/entry.html?id=${encodeURIComponent(e.id)}`), main: `${toRoc(e.date)} ${e.summary}`,
        sub: `${e.no}｜${findSubject(settings.subjects, e.subject)?.name ?? (e.kind === 'transfer' ? '轉帳' : '')}｜${e.account}${e.status === 'void' ? '｜已作廢' : ''}`,
        amount: `${e.kind === 'income' ? '+' : e.kind === 'expense' ? '−' : ''}${formatNumber(e.amount)}`
      })), l.length) : null,
      r.length ? group('電子收據', r.slice(0, LIMIT).map((x) => ({
        href: url(`html/receipt.html?id=${encodeURIComponent(x.id)}`), main: `${x.no} ${x.title}`,
        sub: `${toRoc(x.date)}${x.status === 'void' ? '｜已作廢' : ''}`, amount: formatNumber(x.total)
      })), r.length) : null,
      d.length ? group('文件櫃', d.slice(0, LIMIT).map((x) => ({
        href: x.url.startsWith('https://') ? x.url : url('html/docs.html'), main: x.title, sub: [x.category, x.year ? `${x.year} 年` : '', x.note].filter(Boolean).join('｜')
      })), d.length) : null,
      sub.length ? group('對外補助', sub.slice(0, LIMIT).map((x) => ({
        href: url(`html/subsidies.html?year=${x.year}`), main: `${x.activity}`, sub: `${x.unit}｜${x.year} 年度`, amount: formatNumber(x.amount)
      })), sub.length) : null,
      acts.length ? group('活動紀錄', acts.slice(0, LIMIT).map(({ gr, a }) => ({
        href: url(`html/activity.html?grant=${encodeURIComponent(gr.id)}&id=${encodeURIComponent(a.id)}`), main: a.name, sub: `${a.date ? toRoc(a.date) : ''}｜${gr.name}`
      })), acts.length) : null,
      g.length ? group('補助案', g.slice(0, LIMIT).map((x) => ({
        href: url(`html/grant.html?id=${encodeURIComponent(x.id)}`), main: x.name, sub: x.agency
      })), g.length) : null
    );
  };
  let timer = 0;
  box.addEventListener('input', () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(run, 150);
  });
  $('#main').append(el('h1', { text: '搜尋' }), el('div', { class: 'card' }, [box]), out);
  run();
  box.focus();
});
