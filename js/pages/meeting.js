/**
 * 會員大會報表：附件二（收支預算與實際執行情形、收支結算比較表、收支明細表）、附件三（預算增減說明、兩年度預算表）。
 * 說明欄自動產生，可以按「編輯說明」修改後儲存（存在設定的 reportNotes）。
 * 輸出：列印／另存 PDF、複製表格貼到 Word、匯出 Excel。日期一律民國。
 */
import { startPage, url } from '../app.js';
import { ORG_NAME } from '../firebase-config.js';
import { meetingReport, budgetChanges, budgetTable, previousBalance, detailBySubject, money, rocText } from '../meeting.js';
import { saveSettings } from '../store.js';
import { downloadXlsx } from '../export.js';
import { rocYearOf, rocYearRange, todayIso, toRoc } from '../dates.js';
import { el, $, replace, toast, queryParam } from '../ui.js';
import { field, select, dateInput, checkbox } from '../forms.js';

/** @typedef {import('../meeting.js').MeetingRow} MeetingRow */

const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二', '十三', '十四', '十五'];

startPage('meeting', ({ ledger, members, settings }) => {
  const thisYear = rocYearOf(todayIso());
  const years = [...new Set([thisYear, ...Object.keys(settings.budgets).map(Number)])].filter((y) => Number.isInteger(y)).sort((a, b) => b - a);
  const yearSelect = select(years.map((y) => ({ value: String(y), label: `${y} 年度` })), queryParam('year') || String(thisYear));
  const defaultCutoff = (/** @type {number} */ y) => (y === thisYear ? todayIso() : rocYearRange(y)[1]);
  const cutoff = dateInput(defaultCutoff(Number(yearSelect.value)));
  const withDetail = checkbox(false);
  const editing = checkbox(false);
  const docs = el('div', { class: 'meeting-docs' });
  const saveButton = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存說明', hidden: '' });
  const printButton = el('button', { type: 'button', class: 'btn', text: '列印／另存 PDF' });
  const copyButton = el('button', { type: 'button', class: 'btn', text: '複製表格（貼到 Word）' });
  const excelButton = el('button', { type: 'button', class: 'btn', text: '匯出 Excel' });

  /** @type {{year: number, key: string, node: HTMLTextAreaElement|HTMLInputElement}[]} */
  let editors = [];
  /** @type {{name: string, rows: (string|number)[][]}[]} */
  let sheets = [];

  /**
   * 可編輯文字：一般顯示文字，編輯模式顯示輸入框。
   * @param {number} year
   * @param {string} key
   * @param {string|string[]} value
   * @param {boolean} [bullets] 多行時用 • 列點
   * @returns {Node}
   */
  const editable = (year, key, value, bullets = true) => {
    const lines = Array.isArray(value) ? value : value ? [value] : [];
    if (editing.checked) {
      const node = /** @type {HTMLTextAreaElement} */ (el('textarea', { class: 'input meeting-edit', rows: String(Math.max(2, lines.length)), 'aria-label': '說明' }));
      node.value = lines.join('\n');
      editors.push({ year, key, node });
      return node;
    }
    if (lines.length <= 1 || !bullets) {
      return document.createTextNode(lines.join('；'));
    }
    return el('ul', { class: 'doc-bullets' }, lines.map((l) => el('li', { text: l })));
  };

  const officers = settings.officers;
  const signs = () => el('p', { class: 'doc-signline' }, [
    `理事長：${officers.chair}`, `秘書長：${officers.secretary}`, `財務長：${officers.treasurer}`, `常務監事：${officers.supervisor}`
  ].map((t) => el('span', { text: t })));
  const made = () => el('p', { class: 'doc-made', text: `製表日期：${toRoc(todayIso())}` });
  const tag = (/** @type {string} */ t) => el('p', { class: 'doc-tag', text: t });
  /**
   * @param {string} cls
   * @param {(string|number|Node)[]} cells
   * @param {number[]} [numCols]
   */
  const tr = (cls, cells, numCols = []) => el('tr', { class: cls || null }, cells.map((c, i) => el('td', { class: numCols.includes(i) ? 'num' : null }, [typeof c === 'number' ? money(c) : c])));
  const head = (/** @type {string[]} */ h) => el('thead', {}, [el('tr', {}, h.map((x) => el('th', { scope: 'col', text: x })))]);

  const render = () => {
    editors = [];
    const year = Number(yearSelect.value);
    const [, yearEnd] = rocYearRange(year);
    const cut = cutoff.read() || (year === thisYear ? todayIso() : yearEnd);
    const r = meetingReport(settings, ledger, members, year, cut);
    const nextYear = year + 1;
    const ch = budgetChanges(settings, nextYear, r.balanceTotal);
    const hasNext = Object.keys(settings.budgets[String(nextYear)] ?? {}).length > 0;

    // ── 附件二之一：說明頁 ──
    const incomeDiffTable = el('table', { class: 'doc-table' }, [
      head(['項目', '預算數', '實際收入', '差額', '差異說明']),
      el('tbody', {}, [
        ...r.income.map((x) => tr('', [x.subject.name, x.budget, x.actual, x.diff, editable(year, `diff:${x.subject.code}`, r.diffNotes[x.subject.code], false)], [1, 2, 3])),
        tr('doc-total', ['合計', r.incomeTotal.budget, r.incomeTotal.actual, r.incomeTotal.actual - r.incomeTotal.budget, ''], [1, 2, 3])
      ])
    ]);
    const overTable = r.overspent.length ? el('table', { class: 'doc-table' }, [
      head(['項目', '預算數', '實際支出', '超支金額', '差異說明']),
      el('tbody', {}, r.overspent.map((x) => tr('', [x.subject.name, x.budget, x.actual, x.actual - x.budget, editable(year, `over:${x.subject.code}`, r.diffNotes[`over:${x.subject.code}`], false)], [1, 2, 3])))
    ]) : el('p', { class: 'doc-text', text: '本年度無超支項目。' });
    const page1 = el('section', { class: 'doc' }, [
      tag('附件二'), made(),
      el('p', { class: 'doc-text' }, [el('strong', { text: '主旨：' }), `本會 ${year} 年度收支預算與實際執行情形`]),
      el('p', { class: 'doc-text' }, [el('strong', { text: '說明：' })]),
      el('p', { class: 'doc-text', text: `一、${r.paragraphs[0]}` }),
      el('p', { class: 'doc-text', text: '二、收入預算與實際執行差額說明如下：' }), incomeDiffTable,
      el('p', { class: 'doc-text', text: `三、${r.overspent.length ? '超支項目及說明如下：' : '超支項目：'}` }), overTable,
      r.paragraphs.length > 2 ? el('p', { class: 'doc-note', text: `＊${r.paragraphs[1]}` }) : null,
      el('p', { class: 'doc-text', text: `四、整體收支執行情形：${r.paragraphs[r.paragraphs.length - 1]}` })
    ]);

    // ── 附件二之二：收支結算比較表 ──
    let n = 0;
    /** @type {(string|number)[][]} */
    const compareRows = [['項目', '名稱', '預算數', '實際數', '說明']];
    const rowsOf = (/** @type {MeetingRow[]} */ list) => {
      /** @type {HTMLElement[]} */
      const out = [];
      let group = '';
      for (const x of list) {
        if (x.subject.kind === 'expense' && x.subject.group !== group) {
          group = x.subject.group;
          const [letter, ...rest] = group.split(' ');
          out.push(tr('doc-group', [letter, rest.join(' ') || group, '', '', '']));
          compareRows.push([letter, rest.join(' ') || group, '', '', '']);
        }
        n += 1;
        out.push(tr('', [String(n), x.subject.name, x.budget, x.actual, editable(year, `note:${x.subject.code}`, x.note)], [2, 3]));
        compareRows.push([n, x.subject.name, x.budget, x.actual, x.note.join('\n')]);
      }
      return out;
    };
    compareRows.push(['壹', '收入項目', r.incomeTotal.budget, r.incomeTotal.actual, '']);
    const incRows = rowsOf(r.income);
    compareRows.push(['貳', '支出項目', r.expenseTotal.budget, r.expenseTotal.actual, '']);
    const expRows = rowsOf(r.expense);
    const endRows = [
      ['收支統計', '收入合計', '', r.incomeTotal.actual, ''], ['', '支出合計', '', r.expenseTotal.actual, ''],
      ['', '本次收支結餘', '', r.net, ''], ...r.balances.map((b) => ['結餘', `${b.account}結餘`, '', b.balance, '']), ['', '總計', '', r.balanceTotal, '']
    ];
    compareRows.push(...endRows);
    const page2 = el('section', { class: 'doc' }, [
      made(),
      el('h1', { class: 'doc-title', text: `${ORG_NAME} ${year} 年收支結算比較表` }),
      el('p', { class: 'doc-center', text: `（自 ${rocText(r.from)}至 ${rocText(r.cutoff)}）` }),
      el('table', { class: 'doc-table doc-compare' }, [
        head(['項目', '名稱', '預算數', '實際數', '說明']),
        el('tbody', {}, [
          tr('doc-group', ['壹', '收入項目', r.incomeTotal.budget, r.incomeTotal.actual, ''], [2, 3]), ...incRows,
          tr('doc-group', ['貳', '支出項目', r.expenseTotal.budget, r.expenseTotal.actual, ''], [2, 3]), ...expRows,
          ...endRows.map((row, i) => tr(i === 2 || i === endRows.length - 1 ? 'doc-total' : '', row, [3]))
        ])
      ]),
      signs()
    ]);

    // ── 附件：收支明細表 ──
    /** @type {HTMLElement|null} */
    let detailPage = null;
    /** @type {(string|number)[][]} */
    const detailRows = [['科目', '日期', '編號', '摘要', '金額']];
    if (withDetail.checked) {
      const groups = detailBySubject(settings.subjects, ledger, members, year, r.cutoff);
      detailPage = el('section', { class: 'doc' }, [
        tag('附件二之附件'),
        el('h1', { class: 'doc-title', text: `${year} 年度收支明細表` }),
        el('p', { class: 'doc-center', text: `（自 ${rocText(r.from)}至 ${rocText(r.cutoff)}；個人姓名不列出）` }),
        ...groups.map((g) => {
          detailRows.push(...g.rows.map((x) => [g.subject.name, toRoc(x.date), x.no, x.text, x.amount]), [g.subject.name, '', '', '小計', g.total]);
          return el('div', { class: 'doc-keep' }, [
            el('h2', { class: 'doc-sub', text: `${g.subject.kind === 'income' ? '收入' : '支出'}｜${g.subject.name}` }),
            el('table', { class: 'doc-table' }, [head(['日期', '編號', '摘要', '金額']), el('tbody', {}, [
              ...g.rows.map((x) => tr('', [toRoc(x.date), x.no, x.text, x.amount], [3])),
              tr('doc-total', ['', '', '小計', g.total], [3])
            ])])
          ]);
        }),
        groups.length ? null : el('p', { class: 'doc-text', text: '這段期間沒有收支紀錄。' })
      ]);
    }

    // ── 附件三之一：預算增減說明 ──
    /** @param {import('../meeting.js').BudgetChange[]} list */
    const changeList = (list) => el('ol', { class: 'doc-cn-list' }, list.map((c, i) => el('li', {}, [
      el('span', { class: 'doc-cn', text: `（${CN[i]}）` }),
      editing.checked ? el('span', {}, [
        el('span', { text: `${c.base}，理由：` }),
        editable(nextYear, `why:${c.subject.code}`, c.reason, false)
      ]) : el('span', { text: c.text })
    ])));
    /** @type {HTMLElement[]} */
    const page3s = [];
    if (hasNext) {
      let p = 0;
      const items = [
        el('p', { class: 'doc-text', text: `${CN[p++]}、本會 ${nextYear} 年度經費預算依年度業務推動需求及預估收支情形編列，預計收入新臺幣 ${money(ch.incomeTotal)} 元，支出新臺幣 ${money(ch.expenseTotal)} 元。` })
      ];
      if (ch.income.length) {
        items.push(el('p', { class: 'doc-text', text: `${CN[p++]}、收入預算調整情形如下：` }), changeList(ch.income));
      }
      if (ch.expense.length) {
        items.push(el('p', { class: 'doc-text', text: `${CN[p++]}、支出預算調整情形如下：` }), changeList(ch.expense));
      }
      if (ch.unchanged.length) {
        items.push(el('p', { class: 'doc-text', text: `${CN[p++]}、其餘預算項目，包括${ch.unchanged.join('、')}等，均維持 ${year} 年度預算額度。` }));
      }
      items.push(el('p', { class: 'doc-text', text: `${CN[p++]}、綜上，${nextYear} 年度預算收支${ch.net >= 0 ? '賸餘' : '短絀'}為 ${money(Math.abs(ch.net))} 元，預估年度結餘為 ${money(ch.projected)} 元。檢附本會 ${nextYear}、${year} 年度收支預算表如下。` }));
      page3s.push(el('section', { class: 'doc' }, [
        tag('附件三'),
        el('p', { class: 'doc-text' }, [el('strong', { text: '主旨：' }), `${nextYear} 年度經費預算增減項目及調整理由`]),
        el('p', { class: 'doc-text' }, [el('strong', { text: '說明：' })]),
        ...items,
        editing.checked ? el('p', { class: 'hint no-print', text: '每一項的輸入框填「調整理由」，例如：依預估會員繳費收入調整編列。' }) : null
      ]));
    }

    // ── 附件三之二：兩年度預算表 ──
    /** @type {(string|number)[][]} */
    const budgetRows = [];
    /**
     * @param {number} y
     * @param {number|null} prev
     * @param {string} prevLabel
     */
    const budgetPage = (y, prev, prevLabel) => {
      const t = budgetTable(settings, y);
      let k = 0;
      let group = '';
      /** @type {HTMLElement[]} */
      const rows = [tr('doc-group', ['壹', '收入項目', t.incomeTotal, '', ''], [2])];
      budgetRows.push([`${y} 年度`], ['項目', '名稱', '收入預算', '支出預算', '說明'], ['壹', '收入項目', t.incomeTotal, '', '']);
      for (const x of t.income) {
        k += 1;
        rows.push(tr('', [String(k), x.subject.name, x.amount, '', editable(y, `bnote:${x.subject.code}`, x.note, false)], [2]));
        budgetRows.push([k, x.subject.name, x.amount, '', x.note]);
      }
      rows.push(tr('doc-group', ['貳', '支出項目', '', t.expenseTotal, ''], [3]));
      budgetRows.push(['貳', '支出項目', '', t.expenseTotal, '']);
      for (const x of t.expense) {
        if (x.subject.group !== group) {
          group = x.subject.group;
          const [letter, ...rest] = group.split(' ');
          rows.push(tr('doc-group', [letter, rest.join(' ') || group, '', '', '']));
          budgetRows.push([letter, rest.join(' ') || group]);
        }
        k += 1;
        rows.push(tr('', [String(k), x.subject.name, '', x.amount, editable(y, `bnote:${x.subject.code}`, x.note, false)], [3]));
        budgetRows.push([k, x.subject.name, '', x.amount, x.note]);
      }
      const net = t.incomeTotal - t.expenseTotal;
      const prevCell = editing.checked && y === year ? editable(y, 'prevBalance', prev === null ? '' : String(prev), false) : prev === null ? '（請按編輯說明填入）' : prev;
      rows.push(
        tr('doc-total', ['參', '上期結餘', '', prevCell, prevLabel], [3]),
        tr('', ['', '年度收支', '', net, ''], [3]),
        tr('doc-total', ['', '年度結餘', '', prev === null ? '' : prev + net, ''], [3])
      );
      budgetRows.push(['參', '上期結餘', '', prev ?? '', prevLabel], ['', '年度收支', '', net, ''], ['', '年度結餘', '', prev === null ? '' : prev + net, ''], []);
      return el('section', { class: 'doc' }, [
        el('h1', { class: 'doc-title', text: `${ORG_NAME} ${y} 年度收支預算表` }),
        t.income.length + t.expense.length === 0 ? el('p', { class: 'doc-text', text: `尚未編列 ${y} 年度預算（到「財務報表 → 預算編列」填寫）。` }) : null,
        el('table', { class: 'doc-table doc-compare' }, [head(['項目', '名稱', '收入預算', '支出預算', '說明']), el('tbody', {}, rows)]),
        signs()
      ]);
    };
    const budgetPages = hasNext ? [budgetPage(nextYear, r.balanceTotal, `${year} 年度結餘（統計至 ${toRoc(r.cutoff)}）`)] : [];
    budgetPages.push(budgetPage(year, previousBalance(settings, ledger, year), `${year - 1} 年度結餘`));

    replace(docs,
      hasNext ? null : el('p', { class: 'notice no-print', text: `還沒有 ${nextYear} 年度預算，附件三只會有 ${year} 年度預算表。請先到「財務報表 → 預算編列」填 ${nextYear} 年度預算。` }),
      page1, page2, detailPage, ...page3s, ...budgetPages);

    sheets = [
      { name: '收支結算比較表', rows: compareRows },
      { name: '收入差額', rows: [['項目', '預算數', '實際收入', '差額', '差異說明'], ...r.income.map((x) => [x.subject.name, x.budget, x.actual, x.diff, r.diffNotes[x.subject.code]])] },
      { name: '預算表', rows: budgetRows },
      ...(withDetail.checked ? [{ name: '收支明細表', rows: detailRows }] : [])
    ];
    saveButton.hidden = !editing.checked;
  };

  saveButton.addEventListener('click', async () => {
    /** @type {Record<string, Record<string, string>>} */
    const reportNotes = structuredClone(settings.reportNotes);
    for (const e of editors) {
      const y = String(e.year);
      reportNotes[y] = reportNotes[y] ?? {};
      const v = e.node.value.trim();
      if (v) {
        reportNotes[y][e.key] = v;
      } else {
        delete reportNotes[y][e.key];
      }
    }
    saveButton.setAttribute('disabled', '');
    try {
      const next = { ...settings, reportNotes };
      await saveSettings(next, '會員大會報表說明');
      Object.assign(settings, next);
      toast('已儲存說明。');
      editing.checked = false;
      render();
    } catch (error) {
      toast(`儲存失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
    } finally {
      saveButton.removeAttribute('disabled');
    }
  });
  printButton.addEventListener('click', () => {
    if (editing.checked) {
      toast('請先儲存說明或取消編輯，再列印。', 'error');
      return;
    }
    window.print();
  });
  copyButton.addEventListener('click', async () => {
    const html = `<div style="font-family:'Noto Sans TC',sans-serif">${[...docs.querySelectorAll('.doc')].map((d) => d.outerHTML).join('<br style="page-break-before:always">')}</div>`
      .replace(/<table class="doc-table[^"]*"/gu, '<table border="1" cellspacing="0" cellpadding="4" style="border-collapse:collapse;width:100%"');
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([docs.innerText], { type: 'text/plain' }) })]);
      toast('已複製，可以直接貼到 Word。');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(docs);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      toast(document.execCommand('copy') ? '已複製，可以直接貼到 Word。' : '瀏覽器不允許複製，請用列印另存 PDF。', 'error');
      sel?.removeAllRanges();
    }
  });
  excelButton.addEventListener('click', () => downloadXlsx(`會員大會報表_${yearSelect.value}年度_${todayIso()}`, sheets));
  for (const c of [cutoff.input, withDetail, editing]) {
    c.addEventListener('input', render);
  }
  yearSelect.addEventListener('input', () => {
    const y = Number(yearSelect.value);
    cutoff.input.value = toRoc(defaultCutoff(y));
    render();
  });

  $('#main').append(
    el('div', { class: 'no-print' }, [
      el('div', { class: 'section-head' }, [el('h1', { text: '會員大會報表' }), el('a', { class: 'btn', href: url('html/reports.html'), text: '財務報表' })]),
      el('section', { class: 'card' }, [
        el('div', { class: 'form-grid' }, [field('決算年度', yearSelect), field('統計截止日', cutoff.input, '通常是製表前一天')]),
        el('div', { class: 'checks' }, [
          el('label', { class: 'field-check' }, [withDetail, el('span', { text: '附上收支明細表（每一筆，依科目分組小計，不列個人姓名）' })]),
          el('label', { class: 'field-check' }, [editing, el('span', { text: '編輯說明（改完按「儲存說明」）' })])
        ]),
        el('div', { class: 'actions' }, [saveButton, printButton, copyButton, excelButton]),
        el('p', { class: 'hint', text: '附件二的說明欄會自動整理：收入只寫人數；支出大筆單列、同類合併、小額併成「其他 N 筆」；講師費等個人所得只寫人數。附件三的預算數在「財務報表 → 預算編列」修改。' })
      ])
    ]),
    docs
  );
  render();
});
