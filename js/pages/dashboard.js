/**
 * 總覽：待處理事項、近期行事曆、會員狀態、帳戶餘額、補助案期限與執行率、各年度統計。
 */
import { startPage, url } from '../app.js';
import { currentRocYear, paymentStatus, yearStats } from '../logic.js';
import { accountBalances, grantStatus, dueText, daysLeft, yearDeadlines, icsCalendar, daysSinceReconcile } from '../finance.js';
import { unreceiptedIncome } from '../receipts.js';
import { pendingActivityRecords, subsidyStatus, subsidyDue } from '../grantwork.js';
import { download } from '../export.js';
import { todayIso, toRoc, daysBetween } from '../dates.js';
import { el, $, td, formatNumber, append } from '../ui.js';

const STATS_YEARS = 8;

startPage('dashboard', ({ members, ledger, grants, receipts, inbox, settings }) => {
  const year = currentRocYear();
  const today = todayIso();
  const counts = { 有效: 0, 待續繳: 0, 停繳: 0 };
  for (const m of members) {
    const s = paymentStatus(m, year);
    if (s === '有效' || s === '待續繳' || s === '停繳') {
      counts[s] += 1;
    }
  }
  const balances = accountBalances(settings.opening, ledger, settings.accounts, today);
  const totalCash = settings.accounts.reduce((s, a) => s + balances[a], 0);

  /**
   * @param {string} label
   * @param {number|string} value
   * @param {string} [href]
   * @param {string} [kind]
   */
  const stat = (label, value, href, kind = '') => {
    const body = [el('span', { class: 'stat-value', text: typeof value === 'number' ? formatNumber(value) : value }), el('span', { class: 'stat-label', text: label })];
    return href ? el('a', { class: `stat ${kind}`, href }, body) : el('div', { class: `stat ${kind}` }, body);
  };

  // 待處理
  /** @type {[string, string][]} */
  const todos = [];
  const noPhoto = ledger.filter((e) => e.status === 'normal' && e.kind === 'expense' && e.attachments.length === 0).length;
  const owed = ledger.filter((e) => e.status === 'normal' && e.advance && !e.advance.repaidOn).length;
  const tempIncome = ledger.filter((e) => e.status === 'normal' && e.subject === 'B1').length;
  const pendingMembers = members.filter((m) => m.pending || m.applyStatus === '申請中').length;
  if (noPhoto) {
    todos.push([`${noPhoto} 筆支出還沒有憑證照片`, url('html/ledger.html?flag=nophoto&year=all')]);
  }
  if (owed) {
    todos.push([`${owed} 筆代墊款還沒還`, url('html/ledger.html?flag=advance&year=all')]);
  }
  if (tempIncome) {
    todos.push([`${tempIncome} 筆暫收款待確認`, url('html/ledger.html?flag=pending&year=all')]);
  }
  const noReceipt = unreceiptedIncome(ledger, receipts, settings.opening.date).length;
  const inboxOpen = inbox.filter((x) => x.status === 'open').length;
  const reconcileDays = daysSinceReconcile(settings.reconciliations, today);
  if (inboxOpen) {
    todos.push([`${inboxOpen} 張待整理收據`, url('html/inbox.html')]);
  }
  if (noReceipt) {
    todos.push([`${noReceipt} 筆收入還沒開收據`, url('html/receipts.html')]);
  }
  if (reconcileDays > 35) {
    todos.push([Number.isFinite(reconcileDays) ? `已經 ${reconcileDays} 天沒有對帳` : '還沒有做過每月對帳', url('html/reports.html#reconcile')]);
  }
  if (pendingMembers) {
    todos.push([`${pendingMembers} 位會員待確認或入會審核中`, url('html/members.html?status=待確認')]);
  }
  for (const { grant: g, activity: a } of pendingActivityRecords(grants, todayIso())) {
    todos.push([`活動紀錄還沒填完：${a.name}（${g.name.slice(0, 12)}）`, url(`html/activity.html?grant=${encodeURIComponent(g.id)}&id=${encodeURIComponent(a.id)}`)]);
  }
  const lateSubsidies = settings.subsidies.filter((s) => subsidyStatus(s, todayIso()) === '逾期未交');
  if (lateSubsidies.length) {
    todos.push([`${lateSubsidies.length} 筆對外補助的結案報告逾期未交`, url('html/subsidies.html')]);
  }

  const grantCards = grants.filter((g) => g.status !== '已結案').map((g) => {
    const st = grantStatus(g, ledger);
    const rate = g.approvedAmount > 0 ? Math.min(1, st.spent / g.approvedAmount) : 0;
    const urgent = st.reportDue && daysLeft(st.reportDue, today) <= 30;
    return el('a', { class: `grant-card ${urgent ? 'is-urgent' : ''}`, href: url(`html/grant.html?id=${encodeURIComponent(g.id)}`) }, [
      el('strong', { text: g.name }),
      el('span', { text: `執行 ${formatNumber(st.spent)} / ${formatNumber(g.approvedAmount)} 元（${Math.round(rate * 100)}%）` }),
      el('meter', { min: 0, max: 1, value: rate }),
      el('span', { class: 'hint', text: `成果報告 ${toRoc(st.resultDue)}（${dueText(st.resultDue, today)}）｜結報 ${toRoc(st.reportDue)}（${dueText(st.reportDue, today)}）` }),
      g.payMode === '結案歸墊' && st.receivable ? el('span', { class: 'hint', text: `學會代墊中：${formatNumber(st.receivable)} 元` }) : null
    ]);
  });

  // 近期行事曆（今天起 60 天內，加上已過期 14 天內）
  const subsidyDeadlines = settings.subsidies
    .filter((s) => !s.reportReceivedOn && subsidyDue(s))
    .map((s) => ({ date: subsidyDue(s), title: `${s.unit}「${s.activity}」結案報告期限`, href: 'html/subsidies.html' }));
  const deadlines = [...yearDeadlines(grants, settings.calendar, year), ...yearDeadlines(grants, [], year + 1), ...subsidyDeadlines]
    .filter((d, i, arr) => arr.findIndex((x) => x.date === d.date && x.title === d.title) === i)
    .sort((x, y) => x.date.localeCompare(y.date));
  const soon = deadlines.filter((d) => {
    const n = daysBetween(today, d.date);
    return n >= -14 && n <= 60;
  });
  const icsButton = el('button', { type: 'button', class: 'btn btn-small', text: '加入 Google 日曆（下載 .ics）' });
  icsButton.addEventListener('click', () => {
    const stamp = `${new Date().toISOString().replace(/[-:]/gu, '').slice(0, 15)}Z`;
    download(`學會行事曆_${year}.ics`, icsCalendar(deadlines.filter((d) => d.date >= today), stamp), 'text/calendar');
  });
  const calendarSection = el('section', { class: 'card' }, [
    el('div', { class: 'section-head' }, [el('h2', { text: '近期期限' }), icsButton]),
    soon.length ? el('ul', { class: 'plain-list' }, soon.map((d) => {
      const n = daysBetween(today, d.date);
      const text = `${toRoc(d.date)}｜${d.title}（${n < 0 ? `已過 ${-n} 天` : n === 0 ? '今天' : `還有 ${n} 天`}）`;
      return el('li', { class: n < 0 ? 'text-danger' : null }, [d.href ? el('a', { href: url(d.href), text }) : el('span', { text })]);
    })) : el('p', { class: 'hint', text: '60 天內沒有期限。' }),
    el('p', { class: 'hint', text: '下載的 .ics 檔在 Google 日曆「設定 → 匯入」，每個事項前 7 天提醒。自訂事項在「設定 → 行事曆」新增。' })
  ]);

  const rows = [];
  for (let y = year; y > year - STATS_YEARS; y -= 1) {
    const s = yearStats(members, y);
    rows.push(el('tr', {}, [
      td('年度', String(y)), td('繳費（個人）', formatNumber(s.paid.個人會員), 'num'), td('繳費（學生）', formatNumber(s.paid.學生會員), 'num'),
      td('新進（個人）', formatNumber(s.joined.個人會員), 'num'), td('新進（學生）', formatNumber(s.joined.學生會員), 'num'), td('會費（元）', formatNumber(s.income), 'num')
    ]));
  }

  append($('#main'),
    el('h1', { text: `總覽（${year} 年）` }),
    el('div', { class: 'actions no-print quick-actions' }, [
      el('a', { class: 'btn btn-primary btn-large', href: url('html/inbox.html'), text: '📷 先拍收據' }),
      el('a', { class: 'btn btn-large', href: url('html/receipt.html'), text: '開收據' }),
      el('a', { class: 'btn btn-large', href: url('html/summary.html'), text: '財務摘要' })
    ]),
    todos.length ? el('section', { class: 'card card-todo' }, [el('h2', { text: '待處理' }), el('ul', { class: 'plain-list' }, todos.map(([t, h]) => el('li', {}, [el('a', { href: h, text: t })])))]) : null,
    calendarSection,
    el('h2', { text: '會員' }),
    el('section', { class: 'stats' }, [
      stat('有效', counts.有效, url('html/members.html?status=有效'), 'stat-ok'),
      stat('待續繳', counts.待續繳, url('html/members.html?status=待續繳'), 'stat-warn'),
      stat('停繳', counts.停繳, url('html/members.html?status=停繳')),
      stat('會員總數', members.length, url('html/members.html'))
    ]),
    el('h2', { text: '財務' }),
    el('section', { class: 'stats' }, [
      ...settings.accounts.map((a) => stat(a, balances[a], url(`html/ledger.html?account=${encodeURIComponent(a)}`))),
      stat('現金合計', totalCash, url('html/reports.html'))
    ]),
    grantCards.length ? el('section', { class: 'grant-cards' }, grantCards) : null,
    el('div', { class: 'actions no-print' }, [
      el('a', { class: 'btn btn-primary', href: url('html/entry.html?kind=expense'), text: '＋ 支出' }),
      el('a', { class: 'btn btn-primary', href: url('html/entry.html?kind=income'), text: '＋ 收入' }),
      el('a', { class: 'btn', href: url('html/import.html'), text: '匯入郵局明細' }),
      el('a', { class: 'btn', href: url('html/add-member.html'), text: '＋ 新增會員' })
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: '各年度會費統計（依會員繳費紀錄）' }),
      el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
        el('thead', {}, [el('tr', {}, ['年度', '繳費（個人）', '繳費（學生）', '新進（個人）', '新進（學生）', '會費（元）'].map((h) => el('th', { scope: 'col', text: h })))]),
        el('tbody', {}, rows)
      ])])
    ])
  );
});
