/**
 * 會員大會報表：附件二（收支預算與實際執行情形、收支結算比較表）、附件三（預算增減說明、兩年度預算表）。
 * 只做計算與產生文字，畫面在 js/pages/meeting.js。日期一律民國。
 *
 * 說明欄的寫法：
 * - 收入只寫人數／筆數，不寫姓名。
 * - 支出：大筆單獨一行，同類合併成「名稱 N 次」，小額合併成「其他 N 筆」。
 * - 扣繳所得（講師費、審查費等付給個人的）只寫「（N 位）」，不寫姓名。
 * - 自動文字都可以在畫面上改，改過的存在 settings.reportNotes[年度]。
 */
import { budgetStatement, accountBalances } from './finance.js';
import { rocYearRange, rocYearOf, isValidIso } from './dates.js';

/** @typedef {import('./finance.js').Entry} Entry */
/** @typedef {import('./finance.js').Subject} Subject */
/** @typedef {import('./finance.js').BudgetRow} BudgetRow */

/** 說明欄最多幾行（其餘併入「其他」）。 */
export const MAX_NOTE_LINES = 6;

/**
 * 千分位。
 * @param {number} n
 * @returns {string}
 */
export function money(n) {
  return n.toLocaleString('en-US');
}

/**
 * 民國日期文字：115 年 11 月 10 日。
 * @param {string} iso
 * @returns {string}
 */
export function rocText(iso) {
  if (!isValidIso(iso)) {
    return '';
  }
  const [y, m, d] = iso.split('-').map(Number);
  return `${y - 1911} 年 ${m} 月 ${d} 日`;
}

/**
 * 摘要去掉個人姓名（會員姓名、扣繳受款人）。
 * @param {string} text
 * @param {readonly string[]} names
 * @returns {string}
 */
export function stripNames(text, names) {
  let out = text;
  for (const n of [...names].filter((x) => x && x.length >= 2).sort((a, b) => b.length - a.length)) {
    out = out.split(n).join('');
  }
  return out.replace(/[（(]\s*[)）]/gu, '').replace(/\s{2,}/gu, ' ').replace(/^[\s、，,：:－-]+|[\s、，,：:－-]+$/gu, '').trim();
}

/**
 * 某科目在期間內的有效收支。
 * @param {readonly Entry[]} entries
 * @param {string} code
 * @param {string} fromIso
 * @param {string} toIso
 * @returns {Entry[]}
 */
export function subjectEntries(entries, code, fromIso, toIso) {
  return entries.filter((e) => e.status !== 'void' && e.subject === code && e.date >= fromIso && e.date <= toIso && (e.kind === 'income' || e.kind === 'expense'));
}

/**
 * 自動產生某科目的說明欄（陣列，每項一行）。
 * @param {Subject} subject
 * @param {readonly Entry[]} list 這個科目的收支
 * @param {readonly string[]} names 要去掉的姓名
 * @returns {string[]}
 */
export function autoNote(subject, list, names) {
  if (list.length === 0) {
    return [];
  }
  if (subject.kind === 'income') {
    const payers = new Set(list.map((e) => e.memberKey || e.counterparty || e.id));
    if (subject.code === 'I2') {
      return [`利息入帳 ${list.length} 次`];
    }
    if (subject.code === 'I1') {
      return [`${payers.size} 位會員繳費（${list.length} 筆）`];
    }
    return [payers.size === list.length ? `共 ${list.length} 筆` : `${payers.size} 位／單位，共 ${list.length} 筆`];
  }
  const total = list.reduce((s, e) => s + e.amount, 0);
  /** @type {Map<string, {label: string, amount: number, count: number, payees: Set<string>, personal: boolean}>} */
  const groups = new Map();
  for (const e of list) {
    const personal = Boolean(e.withholding);
    const hide = personal ? [...names, e.counterparty] : names;
    const label = stripNames(e.summary, hide) || (personal ? '個人所得' : '支出');
    const key = `${personal ? 'P' : 'N'}|${label}`;
    const g = groups.get(key) ?? { label, amount: 0, count: 0, payees: new Set(), personal };
    g.amount += e.amount;
    g.count += 1;
    g.payees.add(e.counterparty || e.id);
    groups.set(key, g);
  }
  const sorted = [...groups.values()].sort((a, b) => b.amount - a.amount);
  const threshold = Math.max(1000, total * 0.05);
  const shown = [];
  let restAmount = 0;
  let restCount = 0;
  for (const g of sorted) {
    if (shown.length < MAX_NOTE_LINES - 1 && (g.amount >= threshold || sorted.length <= MAX_NOTE_LINES)) {
      shown.push(g);
    } else {
      restAmount += g.amount;
      restCount += g.count;
    }
  }
  const lines = shown.map((g) => {
    if (g.personal) {
      return `${g.label}（${g.payees.size} 位）${money(g.amount)}`;
    }
    return g.count > 1 ? `${g.label} ${g.count} 次，${money(g.amount)}` : `${g.label} ${money(g.amount)}`;
  });
  if (restCount > 0) {
    lines.push(`其他 ${restCount} 筆，${money(restAmount)}`);
  }
  return lines;
}

/**
 * @typedef {Object} MeetingRow
 * @property {Subject} subject
 * @property {number} budget
 * @property {number} actual
 * @property {number} diff 實際 − 預算
 * @property {string[]} auto 自動說明
 * @property {string[]} note 實際用的說明（有手動就用手動）
 * @property {boolean} edited
 */

/**
 * @typedef {Object} MeetingReport
 * @property {number} year
 * @property {string} from
 * @property {string} cutoff
 * @property {MeetingRow[]} income
 * @property {MeetingRow[]} expense
 * @property {{budget: number, actual: number}} incomeTotal
 * @property {{budget: number, actual: number}} expenseTotal
 * @property {number} net 收支結餘（負數為短絀）
 * @property {{account: string, balance: number}[]} balances
 * @property {number} balanceTotal
 * @property {MeetingRow[]} overspent
 * @property {Record<string, string>} diffNotes 收入差額、超支項目的差異說明
 * @property {string[]} paragraphs 附件二之一的說明段落
 */

/**
 * 手動說明（換行分隔）→ 陣列；空白回傳 null。
 * @param {Record<string, string>} notes
 * @param {string} key
 * @returns {string[]|null}
 */
function manual(notes, key) {
  const v = notes[key];
  return typeof v === 'string' && v.trim() ? v.split('\n').map((x) => x.trim()).filter(Boolean) : null;
}

/**
 * 會員大會「收支結算比較表」與說明。
 * @param {{subjects: readonly Subject[], budgets: Record<string, Record<string, number>>, opening: import('./finance.js').Opening, accounts: readonly string[], reportNotes: Record<string, Record<string, string>>}} settings
 * @param {readonly Entry[]} ledger
 * @param {readonly {name: string}[]} members
 * @param {number} year 民國年
 * @param {string} cutoffIso 統計截止日
 * @returns {MeetingReport}
 */
export function meetingReport(settings, ledger, members, year, cutoffIso) {
  const [from, end] = rocYearRange(year);
  const cutoff = cutoffIso && cutoffIso < end ? cutoffIso : end;
  const inRange = ledger.filter((e) => e.date <= cutoff);
  const bs = budgetStatement(settings.subjects, settings.budgets[String(year)] ?? {}, inRange, year);
  const notes = settings.reportNotes[String(year)] ?? {};
  const names = members.map((m) => m.name);
  const toRow = (/** @type {BudgetRow} */ r) => {
    const auto = autoNote(r.subject, subjectEntries(ledger, r.subject.code, from, cutoff), names);
    const m = manual(notes, `note:${r.subject.code}`);
    return { ...r, auto, note: m ?? auto, edited: Boolean(m) };
  };
  const income = bs.income.map(toRow);
  const expense = bs.expense.map(toRow);
  const net = bs.incomeTotal.actual - bs.expenseTotal.actual;
  const bal = accountBalances(settings.opening, ledger, [...settings.accounts], cutoff);
  const balances = settings.accounts.map((a) => ({ account: a, balance: bal[a] ?? 0 }));
  const balanceTotal = balances.reduce((s, b) => s + b.balance, 0);
  const overspent = expense.filter((r) => r.actual > r.budget);
  const early = cutoff < end;

  /** @type {Record<string, string>} */
  const diffNotes = {};
  for (const r of income) {
    const m = notes[`diff:${r.subject.code}`];
    diffNotes[r.subject.code] = m && m.trim() ? m.trim()
      : r.diff < 0 && early ? `統計至 ${rocText(cutoff)}，款項陸續入帳中。` : '';
  }
  for (const r of overspent) {
    const m = notes[`over:${r.subject.code}`];
    diffNotes[`over:${r.subject.code}`] = m && m.trim() ? m.trim() : r.auto.length ? `主要為${r.auto[0]}元。` : '';
  }

  const cmp = (/** @type {number} */ d, /** @type {string} */ more, /** @type {string} */ less) => (d === 0 ? '與預算相同' : `${d > 0 ? more : less} ${money(Math.abs(d))} 元`);
  const incDiff = bs.incomeTotal.actual - bs.incomeTotal.budget;
  const expDiff = bs.expenseTotal.actual - bs.expenseTotal.budget;
  const paragraphs = [
    `本會 ${year} 年度原編列收入預算新臺幣 ${money(bs.incomeTotal.budget)} 元、支出預算 ${money(bs.expenseTotal.budget)} 元。截至 ${rocText(cutoff)}止，實際收入為 ${money(bs.incomeTotal.actual)} 元，實際支出為 ${money(bs.expenseTotal.actual)} 元，收入${cmp(incDiff, '較預算增加', '較預算減少')}，支出${cmp(expDiff, '較預算增加', '較預算減少')}。`,
    `截至 ${rocText(cutoff)}止，實際收入合計 ${money(bs.incomeTotal.actual)} 元，實際支出合計 ${money(bs.expenseTotal.actual)} 元，本期收支${net >= 0 ? '賸餘' : '短絀'} ${money(Math.abs(net))} 元。${balances.map((b) => `帳列${b.account}結餘 ${money(b.balance)} 元`).join('、')}，合計結餘 ${money(balanceTotal)} 元。`
  ];
  if (overspent.length && expDiff < 0) {
    paragraphs.splice(1, 0, `以上 ${overspent.length} 項超支，但其他項目支出低於預算，因此整體實際支出較原編列預算減少 ${money(Math.abs(expDiff))} 元。`);
  }
  return {
    year, from, cutoff, income, expense, incomeTotal: bs.incomeTotal, expenseTotal: bs.expenseTotal, net,
    balances, balanceTotal, overspent, diffNotes, paragraphs
  };
}

/**
 * @typedef {Object} BudgetChange
 * @property {Subject} subject
 * @property {number} from 上年度預算
 * @property {number} to 本年度預算
 * @property {string} reason
 * @property {string} base 不含理由的句子
 * @property {string} text 完整一句
 */

/**
 * 附件三之一：預算增減說明。
 * @param {{subjects: readonly Subject[], budgets: Record<string, Record<string, number>>, reportNotes: Record<string, Record<string, string>>}} settings
 * @param {number} year 新預算年度（民國）
 * @param {number} lastBalance 上期結餘（通常是會員大會時的帳戶合計）
 * @returns {{year: number, incomeTotal: number, expenseTotal: number, income: BudgetChange[], expense: BudgetChange[], unchanged: string[], net: number, projected: number, lastBalance: number}}
 */
export function budgetChanges(settings, year, lastBalance) {
  const next = settings.budgets[String(year)] ?? {};
  const prev = settings.budgets[String(year - 1)] ?? {};
  const notes = settings.reportNotes[String(year)] ?? {};
  /** @param {'income'|'expense'} kind */
  const list = (kind) => settings.subjects.filter((s) => s.kind === kind)
    .map((s) => ({ s, a: prev[s.code] ?? 0, b: next[s.code] ?? 0 }))
    .filter((x) => x.a !== x.b)
    .map(({ s, a, b }) => {
      const reason = (notes[`why:${s.code}`] ?? '').trim();
      const tail = reason ? `，${reason.replace(/[。．.]$/u, '')}。` : '。';
      const base = a === 0 ? `${s.name}：新增編列 ${money(b)} 元`
        : b === 0 ? `${s.name}：原編列 ${money(a)} 元，${year} 年度未再單獨編列，減列 ${money(a)} 元`
          : `${s.name}：由 ${money(a)} 元調整為 ${money(b)} 元，${b > a ? '增列' : '減列'} ${money(Math.abs(b - a))} 元`;
      return { subject: s, from: a, to: b, reason, base, text: `${base}${tail}` };
    });
  const unchanged = settings.subjects.filter((s) => (s.kind === 'income' || s.kind === 'expense') && (prev[s.code] ?? 0) === (next[s.code] ?? 0) && (next[s.code] ?? 0) !== 0).map((s) => s.name);
  const sum = (/** @type {'income'|'expense'} */ kind) => settings.subjects.filter((s) => s.kind === kind).reduce((t, s) => t + (next[s.code] ?? 0), 0);
  const incomeTotal = sum('income');
  const expenseTotal = sum('expense');
  const net = incomeTotal - expenseTotal;
  return { year, incomeTotal, expenseTotal, income: list('income'), expense: list('expense'), unchanged, net, projected: lastBalance + net, lastBalance };
}

/**
 * 附件三之二：某年度收支預算表的列。
 * @param {{subjects: readonly Subject[], budgets: Record<string, Record<string, number>>, reportNotes: Record<string, Record<string, string>>}} settings
 * @param {number} year
 * @returns {{income: {subject: Subject, amount: number, note: string}[], expense: {subject: Subject, amount: number, note: string}[], incomeTotal: number, expenseTotal: number}}
 */
export function budgetTable(settings, year) {
  const b = settings.budgets[String(year)] ?? {};
  const notes = settings.reportNotes[String(year)] ?? {};
  /** @param {'income'|'expense'} kind */
  const rows = (kind) => settings.subjects.filter((s) => s.kind === kind && (b[s.code] ?? 0) !== 0)
    .map((s) => ({ subject: s, amount: b[s.code] ?? 0, note: (notes[`bnote:${s.code}`] ?? '').trim() }));
  const income = rows('income');
  const expense = rows('expense');
  return { income, expense, incomeTotal: income.reduce((t, r) => t + r.amount, 0), expenseTotal: expense.reduce((t, r) => t + r.amount, 0) };
}

/**
 * 某年度的上期結餘：系統內有資料就用前一年底的帳戶合計，否則用手動填的數字。
 * @param {{opening: import('./finance.js').Opening, accounts: readonly string[], reportNotes: Record<string, Record<string, string>>}} settings
 * @param {readonly Entry[]} ledger
 * @param {number} year
 * @returns {number|null}
 */
export function previousBalance(settings, ledger, year) {
  const manualValue = (settings.reportNotes[String(year)] ?? {}).prevBalance;
  if (manualValue && /^-?\d+$/u.test(manualValue.replace(/,/gu, ''))) {
    return Number(manualValue.replace(/,/gu, ''));
  }
  const [, prevEnd] = rocYearRange(year - 1);
  if (settings.opening.date > prevEnd) {
    return null;
  }
  const bal = accountBalances(settings.opening, ledger, [...settings.accounts], prevEnd);
  return settings.accounts.reduce((s, a) => s + (bal[a] ?? 0), 0);
}

/**
 * 附件：收支明細表（依科目分組、小計）。付給個人的扣繳所得只寫人數，不寫姓名；收入不寫姓名。
 * @param {readonly Subject[]} subjects
 * @param {readonly Entry[]} ledger
 * @param {readonly {name: string}[]} members
 * @param {number} year
 * @param {string} cutoffIso
 * @returns {{subject: Subject, rows: {date: string, no: string, text: string, amount: number}[], total: number}[]}
 */
export function detailBySubject(subjects, ledger, members, year, cutoffIso) {
  const [from, end] = rocYearRange(year);
  const cutoff = cutoffIso && cutoffIso < end ? cutoffIso : end;
  const names = members.map((m) => m.name);
  return subjects.filter((s) => s.kind === 'income' || s.kind === 'expense').map((s) => {
    const list = subjectEntries(ledger, s.code, from, cutoff).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
    const label = (/** @type {Entry} */ e) => {
      const hide = e.withholding || e.kind === 'income' ? [...names, e.counterparty] : names;
      return stripNames(e.summary, hide) || (e.kind === 'income' ? '收入' : '支出');
    };
    // 以前年度收到、屬於今年的預收款
    const carried = ledger.filter((e) => e.status !== 'void' && e.subject === s.code && e.date < from && (e.deferrals ?? []).some((d) => d.year === year))
      .map((e) => ({ date: from, no: e.no, text: `${label(e)}（${rocYearOf(e.date)} 年預收轉入）`, amount: (e.deferrals ?? []).filter((d) => d.year === year).reduce((t, d) => t + d.amount, 0) }));
    const rows = [...carried, ...list.map((e) => {
      const later = (e.deferrals ?? []).filter((d) => d.year > year);
      const laterSum = later.reduce((t, d) => t + d.amount, 0);
      const base = label(e);
      const text = e.withholding ? `${base}（1 位）` : laterSum ? `${base}（收 ${money(e.amount)}，其中 ${money(laterSum)} 元為 ${later.map((d) => d.year).join('、')} 年度預收）` : base;
      return { date: e.date, no: e.no, text, amount: e.amount - laterSum };
    }).filter((r) => r.amount !== 0)];
    return { subject: s, rows, total: rows.reduce((t, r) => t + r.amount, 0) };
  }).filter((g) => g.rows.length > 0);
}

/**
 * 給理事長、秘書長的一頁財務摘要（只有總數，沒有個人資料）。
 * @param {{subjects: readonly Subject[], budgets: Record<string, Record<string, number>>, opening: import('./finance.js').Opening, accounts: readonly string[]}} settings
 * @param {readonly Entry[]} ledger
 * @param {readonly import('./finance.js').Grant[]} grants
 * @param {string} asOfIso
 * @param {{unpaid: number, active: number}} memberStats
 * @returns {{year: number, asOf: string, balances: {account: string, balance: number}[], balanceTotal: number, income: number, expense: number, incomeBudget: number, expenseBudget: number, monthIncome: number, monthExpense: number, topExpense: {name: string, amount: number}[], grants: {name: string, approved: number, spent: number}[], memberStats: {unpaid: number, active: number}}}
 */
export function financeSummary(settings, ledger, grants, asOfIso, memberStats) {
  const year = rocYearOf(asOfIso);
  const [from] = rocYearRange(year);
  const upTo = ledger.filter((e) => e.date <= asOfIso);
  const bs = budgetStatement(settings.subjects, settings.budgets[String(year)] ?? {}, upTo, year);
  const bal = accountBalances(settings.opening, ledger, [...settings.accounts], asOfIso);
  const balances = settings.accounts.map((a) => ({ account: a, balance: bal[a] ?? 0 }));
  const month = asOfIso.slice(0, 7);
  const valid = upTo.filter((e) => e.status !== 'void' && e.date >= from);
  const inMonth = valid.filter((e) => e.date.startsWith(month));
  return {
    year, asOf: asOfIso, balances, balanceTotal: balances.reduce((s, b) => s + b.balance, 0),
    income: bs.incomeTotal.actual, expense: bs.expenseTotal.actual, incomeBudget: bs.incomeTotal.budget, expenseBudget: bs.expenseTotal.budget,
    monthIncome: inMonth.filter((e) => e.kind === 'income').reduce((s, e) => s + e.amount, 0),
    monthExpense: inMonth.filter((e) => e.kind === 'expense').reduce((s, e) => s + e.amount, 0),
    topExpense: bs.expense.filter((r) => r.actual > 0).sort((a, b) => b.actual - a.actual).slice(0, 5).map((r) => ({ name: r.subject.name, amount: r.actual })),
    grants: grants.filter((g) => g.periodEnd >= from && g.periodStart <= asOfIso).map((g) => ({
      name: g.name, approved: g.approvedAmount,
      spent: ledger.filter((e) => e.status !== 'void' && e.fund === g.id && e.kind === 'expense').reduce((s, e) => s + e.amount, 0)
    })),
    memberStats
  };
}

/**
 * 財務摘要的純文字版（貼到 LINE）。
 * @param {ReturnType<typeof financeSummary>} s
 * @param {string} orgName
 * @returns {string}
 */
export function summaryText(s, orgName) {
  const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b > 0 ? `（預算 ${Math.round((a / b) * 100)}%）` : '');
  return [
    `【${orgName} 財務摘要】`,
    `截至 ${rocText(s.asOf)}`,
    '',
    `■ 帳戶餘額合計 ${money(s.balanceTotal)} 元`,
    ...s.balances.map((b) => `　${b.account} ${money(b.balance)}`),
    '',
    `■ ${s.year} 年度累計`,
    `　收入 ${money(s.income)}${pct(s.income, s.incomeBudget)}`,
    `　支出 ${money(s.expense)}${pct(s.expense, s.expenseBudget)}`,
    `　${s.income - s.expense >= 0 ? '賸餘' : '短絀'} ${money(Math.abs(s.income - s.expense))}`,
    `　本月收入 ${money(s.monthIncome)}、支出 ${money(s.monthExpense)}`,
    ...(s.topExpense.length ? ['', '■ 主要支出', ...s.topExpense.map((t) => `　${t.name} ${money(t.amount)}`)] : []),
    ...(s.grants.length ? ['', '■ 補助案', ...s.grants.map((g) => `　${g.name}：核定 ${money(g.approved)}，已支用 ${money(g.spent)}`)] : []),
    '',
    `■ 會員：有效 ${s.memberStats.active} 位，今年尚未繳費 ${s.memberStats.unpaid} 位`
  ].join('\n');
}
