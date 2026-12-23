/**
 * 列印頁：單據（黏存單、支出證明單、領據、代墊款請款單）、年度報表、補助案結報資料、流水帳、活動結算、扣繳清單、移交匯出。
 * 日期一律用民國年。
 * 開啟後用瀏覽器「列印 → 另存為 PDF」。
 */
import { startPage, url } from '../app.js';
import { ORG_NAME, ORG_TAX_ID } from '../firebase-config.js';
import {
  KIND_LABELS, REFUND_ITEM, findSubject, grantStatus, budgetStatement, cashStatement, balanceSheet, accountLedger, compareEntries, toChineseAmount,
  projectSummary, withholdingSummary
} from '../finance.js';
import { receiptYear } from '../receipts.js';
import { rocYearRange, rocYearOf, todayIso, toRoc } from '../dates.js';
import { downloadFile, hasToken, getToken, isDriveConfigured } from '../drive.js';
import { el, $, formatNumber, queryParam, toast } from '../ui.js';

/** @typedef {import('../finance.js').Entry} Entry */
/** @typedef {import('../finance.js').Grant} Grant */

startPage('print', (snapshot) => {
  const { ledger, grants, receipts, settings } = snapshot;
  document.body.classList.add('print-page');
  const main = $('#main');
  const fmtDate = (/** @type {string} */ iso) => toRoc(iso);
  const yearLabel = (/** @type {number} */ y) => `${y} 年`;
  const subjectName = (/** @type {string} */ code) => findSubject(settings.subjects, code)?.name ?? '';

  /** @type {Entry[]} */
  const photoEntries = [];
  const toolbar = el('div', { class: 'print-toolbar no-print' });
  const printButton = el('button', { type: 'button', class: 'btn btn-primary', text: '列印／另存 PDF' });
  printButton.addEventListener('click', () => window.print());
  const back = el('button', { type: 'button', class: 'btn', text: '返回' });
  back.addEventListener('click', () => window.history.back());
  toolbar.append(back, printButton);

  /**
   * 文件頁。
   * @param {string} title
   * @param {(Node|null)[]} children
   * @returns {HTMLElement}
   */
  const page = (title, children) => el('section', { class: 'doc' }, [
    el('p', { class: 'doc-org', text: ORG_NAME }), el('h1', { class: 'doc-title', text: title }), ...children
  ]);

  /**
   * 兩欄資料表。
   * @param {[string, string][]} rows
   * @returns {HTMLElement}
   */
  const kv = (rows) => el('table', { class: 'doc-table doc-kv' }, [el('tbody', {}, rows.map(([k, v]) => el('tr', {}, [el('th', { text: k }), el('td', { text: v })])))]);

  const officerOf = (/** @type {string} */ role) => {
    const o = settings.officers;
    const name = role === '理事長' ? o.chair : role === '秘書長' ? o.secretary : role === '財務長' ? o.treasurer : role === '常務監事' ? o.supervisor : '';
    return name ? `${role}（${name}）` : role;
  };
  /**
   * 簽章欄。
   * @param {string[]} roles
   * @returns {HTMLElement}
   */
  const signs = (roles) => el('table', { class: 'doc-table doc-signs' }, [
    el('thead', {}, [el('tr', {}, roles.map((r) => el('th', { text: officerOf(r) })))]),
    el('tbody', {}, [el('tr', {}, roles.map(() => el('td', { text: '' })))])
  ]);

  /**
   * 一般表格。
   * @param {string[]} headers
   * @param {(string|number)[][]} rows
   * @param {number[]} [numCols]
   * @returns {HTMLElement}
   */
  const grid = (headers, rows, numCols = []) => el('table', { class: 'doc-table' }, [
    el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { text: h })))]),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el('td', { class: numCols.includes(i) ? 'num' : null, text: typeof c === 'number' ? formatNumber(c) : c })))))
  ]);

  /**
   * 憑證縮圖或原圖區。
   * @param {Entry} e
   * @returns {HTMLElement}
   */
  const attachmentsBox = (e) => {
    const box = el('div', { class: 'doc-attachments', 'data-entry': e.id }, e.attachments.map((a) => el('figure', {}, [
      a.thumb ? el('img', { src: a.thumb, alt: a.name, 'data-drive': a.driveId }) : el('span', { class: 'attachment-file', text: a.mime === 'application/pdf' ? `PDF：${a.name}` : a.name }),
      el('figcaption', { text: a.name })
    ])));
    if (e.attachments.length === 0) {
      box.append(el('p', { class: 'doc-paste', text: '憑證黏貼處' }));
    }
    photoEntries.push(e);
    return box;
  };

  /**
   * 收支單據（黏存單／收入憑單／轉帳單）。
   * @param {Entry} e
   * @returns {HTMLElement}
   */
  const voucherDoc = (e) => {
    const g = grants.find((x) => x.id === e.fund);
    const item = g?.items.find((i) => i.code === e.grantItem);
    const title = e.kind === 'expense' ? '支出憑證黏存單' : e.kind === 'income' ? '收入憑單' : e.kind === 'transfer' ? '轉帳單' : '調整單';
    /** @type {[string, string][]} */
    const rows = [
      ['憑證編號', e.no], ['日期', fmtDate(e.date)], ['類別', KIND_LABELS[e.kind]],
      ['科目', e.kind === 'transfer' ? `${e.account} → ${e.toAccount}` : subjectName(e.subject)],
      ['摘要', e.summary], ['金額', `新臺幣 ${toChineseAmount(e.amount)}（${formatNumber(e.amount)} 元）`]
    ];
    if (e.kind !== 'transfer') {
      rows.push(['經費來源', g ? `${g.projectNo ? `${g.projectNo}｜` : ''}${g.name}${item ? `｜${item.group}｜${item.name}` : e.grantItem === REFUND_ITEM ? '｜繳回補助款' : ''}` : '學會經費']);
    }
    if (e.kind === 'expense') {
      rows.push(['經手人', e.handler], ['付款方式', e.advance ? `代墊（${e.advance.by}）${e.advance.repaidOn ? `，${fmtDate(e.advance.repaidOn)} 由${e.advance.repayAccount}還款` : '，尚未還款'}` : `${e.payMethod}｜${e.account}`],
        ['受款人', e.counterparty], ['受款人統編', e.taxId]);
    } else if (e.kind === 'income') {
      rows.push(['繳款人', e.counterparty], ['帳戶', e.account]);
    }
    rows.push(['憑證', [e.voucherType, e.voucherNo].filter(Boolean).join(' ')]);
    if (e.voucherAmount !== null && e.voucherAmount !== e.amount) {
      rows.push(['憑證金額', `${formatNumber(e.voucherAmount)} 元（實支 ${formatNumber(e.amount)} 元，原因：${e.diffReason}）`]);
    }
    if (e.project) {
      rows.push(['專案', e.project]);
    }
    if (e.currency) {
      rows.push(['外幣', `${e.currency} ${e.foreignAmount ?? ''} × 匯率 ${e.rate}`]);
    }
    if (e.withholding) {
      rows.push(['扣繳', `${e.withholding.type}｜給付 ${formatNumber(e.withholding.gross)} 元、扣繳稅額 ${formatNumber(e.withholding.tax)} 元、二代健保 ${formatNumber(e.withholding.nhi)} 元`]);
    }
    if (e.note) {
      rows.push(['備註', e.note]);
    }
    return page(title, [
      e.status === 'void' ? el('p', { class: 'doc-void', text: `已作廢：${e.voidReason}` }) : null,
      kv(rows),
      signs(e.kind === 'expense'
        ? (g ? ['經手人', '驗收／證明', '財務長', '秘書長', `計畫主持人／理事長${g.pi ? `（${g.pi}）` : ''}`] : ['經手人', '驗收／證明', '財務長', '秘書長', '理事長'])
        : ['經手人', '財務長', '秘書長', '理事長']),
      attachmentsBox(e)
    ]);
  };

  /**
   * 支出證明單（取不到收據時用）。
   * @param {Entry} e
   * @returns {HTMLElement}
   */
  const proofDoc = (e) => page('支出證明單', [
    kv([['憑證編號', e.no], ['支付日期', fmtDate(e.date)], ['受款人', e.counterparty], ['用途／事由', e.summary],
      ['金額', `新臺幣 ${toChineseAmount(e.amount)}（${formatNumber(e.amount)} 元）`], ['不能取得單據的原因', ''], ['數量／單價', '']]),
    el('p', { class: 'doc-note', text: '依政府支出憑證處理要點，支出憑證遺失或無法取得時，由經手人開具支出證明單，書明不能取得原因並簽名。' }),
    signs(['經手人', '證明人', '財務長', '理事長'])
  ]);

  /**
   * 領據（講師費、出席費、稿費等，請領款人簽名）。身分證字號與地址由領款人手寫，系統不保存。
   * @param {Entry} e
   * @returns {HTMLElement}
   */
  const payeeDoc = (e) => page('領據', [
    el('p', { class: 'doc-text', text: `茲收到 ${ORG_NAME} 支付「${e.summary}」新臺幣 ${toChineseAmount(e.withholding?.gross ?? e.amount)}（${formatNumber(e.withholding?.gross ?? e.amount)} 元）。` }),
    e.withholding ? kv([['所得類別', e.withholding.type], ['給付總額', `${formatNumber(e.withholding.gross)} 元`], ['扣繳稅額', `${formatNumber(e.withholding.tax)} 元`],
      ['二代健保補充保費', `${formatNumber(e.withholding.nhi)} 元`], ['實付金額', `${formatNumber(e.amount)} 元`]]) : null,
    kv([['領款人姓名', e.counterparty], ['簽章', ''], ['身分證統一編號', ''], ['戶籍地址', ''], ['匯款帳戶（如需匯款）', ''], ['日期', fmtDate(e.date)]]),
    el('p', { class: 'doc-note', text: '此致 中華民國基礎造形學會。所得稅扣繳與二代健保補充保費依當年度規定辦理。' })
  ]);

  /**
   * 代墊款請款單。
   * @param {Entry} e
   * @returns {HTMLElement}
   */
  const advanceDoc = (e) => page('代墊款請款單', [
    kv([['代墊人', e.advance?.by ?? ''], ['代墊日期', fmtDate(e.date)], ['事由', e.summary], ['廠商', e.counterparty],
      ['金額', `新臺幣 ${toChineseAmount(e.amount)}（${formatNumber(e.amount)} 元）`], ['請款日期', ''],
      ['還款', e.advance?.repaidOn ? `${fmtDate(e.advance.repaidOn)} 由${e.advance.repayAccount}支付` : '尚未還款'], ['憑證編號', e.no]]),
    signs(['代墊人', '財務長', '理事長']),
    attachmentsBox(e)
  ]);

  /**
   * 年度報表（收支決算表、現金出納表、資產負債表）。
   * @param {number} year
   * @returns {HTMLElement[]}
   */
  const statements = (year) => {
    const [, end] = rocYearRange(year);
    const asOf = year === rocYearOf(todayIso()) ? todayIso() : end;
    const bs = budgetStatement(settings.subjects, settings.budgets[String(year)] ?? {}, ledger, year);
    const surplus = bs.incomeTotal.actual - bs.expenseTotal.actual;
    const cs = cashStatement(settings.opening, ledger, settings.accounts, year);
    const sheet = balanceSheet(settings.opening, ledger, grants, settings.subjects, settings.accounts, asOf);
    const roles = ['理事長', '秘書長', '財務長', '常務監事'];
    return [
      page(`${yearLabel(year)}度收支決算表`, [
        grid(['項目', '科目', '預算數', '實際數', '差額'], [
          ...bs.income.map((r) => ['收入', r.subject.name, r.budget, r.actual, r.diff]),
          ['', '收入合計', bs.incomeTotal.budget, bs.incomeTotal.actual, bs.incomeTotal.actual - bs.incomeTotal.budget],
          ...bs.expense.map((r) => [r.subject.group, r.subject.name, r.budget, r.actual, r.diff]),
          ['', '支出合計', bs.expenseTotal.budget, bs.expenseTotal.actual, bs.expenseTotal.actual - bs.expenseTotal.budget],
          ['', surplus >= 0 ? '本期賸餘' : '本期短絀', '', Math.abs(surplus), '']
        ], [2, 3, 4]),
        signs(roles)
      ]),
      page(`${yearLabel(year)}度現金出納表`, [
        grid(['帳戶', '年初餘額', '本期收入', '本期支出', '轉入', '轉出', '年底餘額'], cs.map((r) => [r.account, r.opening, r.income, r.expense, r.transferIn, r.transferOut, r.closing]), [1, 2, 3, 4, 5, 6]),
        signs(roles)
      ]),
      page(`資產負債表（${fmtDate(asOf)}）`, [
        grid(['資產', '金額'], [...sheet.assets.map((a) => [a.name, a.amount]), ['資產合計', sheet.assetTotal]], [1]),
        grid(['負債及基金暨餘絀', '金額'], [...sheet.liabilities.map((a) => [a.name, a.amount]), ['負債合計', sheet.liabilityTotal], ['基金暨餘絀', sheet.fund], ['合計', sheet.assetTotal]], [1]),
        settings.properties.length ? grid(['財產名稱', '取得日期', '金額', '存放地點'], settings.properties.map((p) => [p.name, fmtDate(p.date), p.cost, p.location]), [2]) : el('p', { class: 'doc-note', text: '本會無財產（財產清冊空白）。' }),
        signs(roles)
      ])
    ];
  };

  /**
   * 流水帳（某年度，全部帳戶依日期）。
   * @param {number} year
   * @param {boolean} withPhotos
   * @returns {HTMLElement[]}
   */
  const journal = (year, withPhotos) => {
    const [start, end] = rocYearRange(year);
    const entries = ledger.filter((e) => e.date >= start && e.date <= end).sort(compareEntries);
    const pages = [page(`${yearLabel(year)}度收支流水帳`, [
      grid(['編號', '日期', '摘要', '科目', '收入', '支出', '帳戶', '經手人', '狀態'], entries.map((e) => [
        e.no, fmtDate(e.date), e.summary, e.kind === 'transfer' ? '轉帳' : subjectName(e.subject),
        e.kind === 'income' ? e.amount : '', e.kind === 'expense' ? e.amount : '',
        e.kind === 'transfer' ? `${e.account}→${e.toAccount}` : e.advance ? `代墊 ${e.advance.by}` : e.account, e.handler, e.status === 'void' ? '作廢' : ''
      ]), [4, 5]),
      ...settings.accounts.map((a) => {
        const rows = accountLedger(settings.opening, ledger, a).filter((r) => r.entry.date >= start && r.entry.date <= end);
        return rows.length ? el('div', {}, [el('h2', { class: 'doc-sub', text: `${a} 帳戶明細` }), grid(['日期', '編號', '摘要', '收支', '餘額'], rows.map((r) => [fmtDate(r.entry.date), r.entry.no, r.entry.summary, r.change, r.balance]), [3, 4])]) : null;
      })
    ])];
    if (withPhotos) {
      for (const e of entries.filter((x) => x.status === 'normal' && x.attachments.length > 0)) {
        pages.push(voucherDoc(e));
      }
    }
    return pages;
  };

  // 半年結報：只取這段期間的補助案收支（網址參數 since、until，ISO 日期）
  const since = /^\d{4}-\d{2}-\d{2}$/u.test(queryParam('since')) ? queryParam('since') : '';
  const until = /^\d{4}-\d{2}-\d{2}$/u.test(queryParam('until')) ? queryParam('until') : '';
  const grantLedger = since || until ? ledger.filter((e) => !e.fund || ((!since || e.date >= since) && (!until || e.date <= until))) : ledger;
  const rangeText = since || until ? `${since ? fmtDate(since) : '計畫開始'} 至 ${until ? fmtDate(until) : '計畫結束'}` : '';

  /**
   * 補助案收支明細報告表。
   * @param {Grant} g
   * @returns {HTMLElement}
   */
  const grantReport = (g) => {
    const st = grantStatus(g, grantLedger);
    return page('計畫經費收支明細報告表', [
      kv([['補助機關', g.agency], ['計畫名稱', g.name], ['計畫編號', g.projectNo], ['計畫主持人', g.pi], ['核定函文號', g.docNo], ['執行期間', `${fmtDate(g.periodStart)} 至 ${fmtDate(g.periodEnd)}`], ...(/** @type {[string, string][]} */ (rangeText ? [['本次結報期間', rangeText]] : [])),
        ['執行單位', `${ORG_NAME}（統一編號 ${ORG_TAX_ID}）`], ['核定金額', `${formatNumber(g.approvedAmount)} 元`]]),
      grid(['補助項目', '細項', '核定金額', '實支金額', '結餘', '說明'], [
        ...st.items.map((s) => [s.item.group, s.item.name, s.item.approved, s.spent, s.remaining, '']),
        ['合計', '', g.approvedAmount, st.spent, g.approvedAmount - st.spent, st.overApproved ? `超支 ${formatNumber(st.overApproved)} 元由本會自籌` : '']
      ], [2, 3, 4]),
      kv([['已撥款', `${formatNumber(st.disbursed)} 元`], ['應撥（歸墊）金額', `${formatNumber(st.receivable)} 元`], ['應繳回結餘', `${formatNumber(st.surplus)} 元`],
        ['其他機關補助', '（如同一案件有向其他機關申請補助，請列明各機關補助項目及金額）']]),
      signs(['計畫主持人', '財務長', '理事長', '常務監事'])
    ]);
  };

  /**
   * 支用單據清單（依補助項目分類、連續編號，方便裝訂）。
   * @param {Grant} g
   * @returns {HTMLElement}
   */
  const grantList = (g) => {
    const children = [kv([['計畫名稱', g.name], ['執行期間', `${fmtDate(g.periodStart)} 至 ${fmtDate(g.periodEnd)}`], ...(/** @type {[string, string][]} */ (rangeText ? [['本次結報期間', rangeText]] : []))])];
    let seq = 0;
    for (const item of g.items) {
      const list = grantLedger.filter((e) => e.status === 'normal' && e.kind === 'expense' && e.fund === g.id && e.grantItem === item.code).sort(compareEntries);
      if (list.length === 0) {
        continue;
      }
      children.push(el('h2', { class: 'doc-sub', text: `${item.group}｜${item.name}（核定 ${formatNumber(item.approved)} 元）` }));
      children.push(grid(['序號', '日期', '憑證編號', '摘要', '受款人', '金額', '單據'], [
        ...list.map((e) => {
          seq += 1;
          return [seq, fmtDate(e.date), e.no, e.summary, e.counterparty, e.amount, `${e.voucherType} ${e.voucherNo}`.trim()];
        }),
        ['', '', '', '小計', '', list.reduce((s, e) => s + e.amount, 0), '']
      ], [0, 5]));
    }
    return page('支用單據清單', children);
  };

  /**
   * 分類封面（每個補助項目一頁）。
   * @param {Grant} g
   * @returns {HTMLElement[]}
   */
  const grantCovers = (g) => {
    let seq = 0;
    return g.items.map((item) => {
      const list = grantLedger.filter((e) => e.status === 'normal' && e.kind === 'expense' && e.fund === g.id && e.grantItem === item.code);
      const first = seq + 1;
      seq += list.length;
      return page('支用單據分類封面', [kv([
        ['計畫名稱', g.name], ['補助項目', `${item.group}｜${item.name}`], ['核定金額', `${formatNumber(item.approved)} 元`],
        ['本冊單據', `${list.length} 筆（序號 ${list.length ? `${first}～${seq}` : '—'}）`], ['金額合計', `${formatNumber(list.reduce((s, e) => s + e.amount, 0))} 元`]
      ])]);
    });
  };

  /**
   * 領款收據（向補助機關請款）。
   * @param {Grant} g
   * @returns {HTMLElement}
   */
  const grantClaim = (g) => {
    const st = grantStatus(g, grantLedger);
    const amount = g.payMode === '結案歸墊' ? st.receivable : Math.min(st.spent, g.approvedAmount) - st.disbursed;
    return page('領款收據', [
      el('p', { class: 'doc-text', text: `茲收到 ${g.agency} 補助「${g.name}」經費新臺幣 ${toChineseAmount(Math.max(0, amount))}（${formatNumber(Math.max(0, amount))} 元）。` }),
      kv([['受款單位', ORG_NAME], ['統一編號', ORG_TAX_ID], ['匯款帳戶', ''], ['日期', '']]),
      signs(['學會印信', '理事長', '財務長'])
    ]);
  };

  /**
   * 活動結算。
   * @param {number} year
   * @param {string} only 只列這個活動（空白＝全部）
   * @returns {HTMLElement[]}
   */
  const projectDocs = (year, only) => {
    const rows = projectSummary(ledger, year).filter((p) => !only || p.project === only);
    const out = [page(`${yearLabel(year)}度活動結算`, [
      grid(['活動', '收入', '支出', '其中補助款支出', '結餘（收入−支出）'], [
        ...rows.map((p) => [p.project, p.income, p.expense, p.grantExpense, p.net]),
        ['合計', rows.reduce((t, p) => t + p.income, 0), rows.reduce((t, p) => t + p.expense, 0), rows.reduce((t, p) => t + p.grantExpense, 0), rows.reduce((t, p) => t + p.net, 0)]
      ], [1, 2, 3, 4]),
      el('p', { class: 'doc-note', text: '依收支的「專案／活動」欄位彙總；補助款支出由補助案支應，結餘可加回計算學會實際負擔。' })
    ])];
    for (const p of rows) {
      out.push(page(`活動結算：${p.project}`, [
        kv([['收入', `${formatNumber(p.income)} 元`], ['支出', `${formatNumber(p.expense)} 元（其中補助款 ${formatNumber(p.grantExpense)} 元）`], ['結餘', `${formatNumber(p.net)} 元`]]),
        grid(['日期', '編號', '摘要', '對象', '收入', '支出'], [...p.entries].sort(compareEntries).map((e) => [
          fmtDate(e.date), e.no, e.summary, e.counterparty, e.kind === 'income' ? e.amount : '', e.kind === 'expense' ? e.amount : ''
        ]), [4, 5]),
        signs(['承辦人', '財務長', '理事長'])
      ]));
    }
    return out;
  };

  /**
   * 扣繳清單（隔年 1 月申報扣繳憑單用）。
   * @param {number} year
   * @returns {HTMLElement}
   */
  const withholdingDoc = (year) => {
    const rows = withholdingSummary(ledger, year);
    return page(`${yearLabel(year)}度各類所得扣繳清單`, [
      grid(['所得類別', '受款人', '次數', '給付總額', '扣繳稅額', '二代健保', '收支編號'], [
        ...rows.map((r) => [r.type, r.payee, r.count, r.gross, r.tax, r.nhi, r.nos.join('、')]),
        ['合計', '', rows.reduce((t, r) => t + r.count, 0), rows.reduce((t, r) => t + r.gross, 0), rows.reduce((t, r) => t + r.tax, 0), rows.reduce((t, r) => t + r.nhi, 0), '']
      ], [2, 3, 4, 5]),
      el('p', { class: 'doc-note', text: '受款人身分證字號與地址請對照紙本領據填寫扣繳憑單。申報期限與稅率依當年度國稅局公告。' })
    ]);
  };

  /**
   * 收據登記簿（移交用）。
   * @param {number} year
   * @returns {HTMLElement|null}
   */
  const receiptRegister = (year) => {
    const list = receipts.filter((r) => receiptYear(r.no) === year).sort((a, b) => a.no.localeCompare(b.no));
    return list.length ? page(`${yearLabel(year)}度電子收據登記簿`, [
      grid(['收據號碼', '開立日期', '抬頭', '金額', '狀態'], list.map((r) => [r.no, fmtDate(r.date), r.title, r.total, r.status === 'void' ? `作廢：${r.voidReason}` : r.reissues ? `補發 ${r.reissues} 次` : '正常']), [3])
    ]) : null;
  };

  // ── 依參數組合文件 ──
  const docType = queryParam('doc');
  const entry = ledger.find((e) => e.id === queryParam('id'));
  const grant = grants.find((g) => g.id === queryParam('id'));
  /** @type {HTMLElement[]} */
  const docs = [];
  const range = () => {
    const from = Number(queryParam('from')) || rocYearOf(todayIso());
    const to = Number(queryParam('to')) || from;
    return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  };
  if (['voucher', 'proof', 'payee', 'advance'].includes(docType) && entry) {
    docs.push(docType === 'voucher' ? voucherDoc(entry) : docType === 'proof' ? proofDoc(entry) : docType === 'payee' ? payeeDoc(entry) : advanceDoc(entry));
  } else if (docType === 'projects') {
    docs.push(...projectDocs(Number(queryParam('year')) || rocYearOf(todayIso()), queryParam('project')));
  } else if (docType === 'withholding') {
    docs.push(withholdingDoc(Number(queryParam('year')) || rocYearOf(todayIso()) - 1));
  } else if (docType === 'closing') {
    const year = Number(queryParam('year')) || rocYearOf(todayIso()) - 1;
    const [, end] = rocYearRange(year);
    const [, prevEnd] = rocYearRange(year - 1);
    const ap = settings.approvals[String(year)] ?? { board: '', supervisor: '', assembly: '' };
    const asOf = year === rocYearOf(todayIso()) ? todayIso() : end;
    const now = balanceSheet(settings.opening, ledger, grants, settings.subjects, settings.accounts, asOf);
    const before = settings.opening.date <= prevEnd ? balanceSheet(settings.opening, ledger, grants, settings.subjects, settings.accounts, prevEnd) : null;
    const bs = budgetStatement(settings.subjects, settings.budgets[String(year)] ?? {}, ledger, year);
    const surplus = bs.incomeTotal.actual - bs.expenseTotal.actual;
    docs.push(page(`${yearLabel(year)}度決算報告書`, [
      kv([
        ['決算期間', `${fmtDate(rocYearRange(year)[0])}～${fmtDate(asOf)}`],
        ['內容', '一、收支決算表　二、現金出納表　三、資產負債表（含財產目錄）　四、基金收支表　五、監事審核報告'],
        ['理監事會通過', ap.board ? fmtDate(ap.board) : '　　年　　月　　日'],
        ['監事審核', ap.supervisor ? fmtDate(ap.supervisor) : '　　年　　月　　日'],
        ['會員大會通過', ap.assembly ? fmtDate(ap.assembly) : '　　年　　月　　日']
      ]),
      el('p', { class: 'doc-note', text: '依人民團體法令，年度決算應經理事會審議、監事會審核後，提會員大會通過，並報主管機關備查。' }),
      signs(['理事長', '秘書長', '財務長', '常務監事'])
    ]));
    docs.push(...statements(year));
    docs.push(page(`${yearLabel(year)}度基金收支表`, [
      grid(['項目', '金額'], [
        ['上年度基金暨累計餘絀', before ? before.fund : '（系統期初之前，請依上年度決算填寫）'],
        [surplus >= 0 ? '加：本年度賸餘' : '減：本年度短絀', Math.abs(surplus)],
        ['本年度基金暨累計餘絀', now.fund]
      ], [1]),
      before && before.fund + surplus !== now.fund ? el('p', { class: 'doc-note', text: `上年度 ${formatNumber(before.fund)} ＋ 本年度 ${formatNumber(surplus)} 與年底 ${formatNumber(now.fund)} 差 ${formatNumber(now.fund - before.fund - surplus)} 元，可能有期初調整或補助款結餘，請確認。` }) : null,
      signs(['理事長', '秘書長', '財務長', '常務監事'])
    ]));
    docs.push(page(`${yearLabel(year)}度決算監事審核報告`, [
      el('p', { class: 'doc-text', text: `本會 ${yearLabel(year)}度收支決算表、現金出納表、資產負債表、基金收支表及財產目錄，業經本人審核完竣，認為尚無不符，爰依法提出報告。` }),
      el('p', { class: 'doc-text', text: '審核意見：' }),
      el('p', { class: 'doc-paste', text: '' }),
      kv([['審核日期', ap.supervisor ? fmtDate(ap.supervisor) : '　　年　　月　　日']]),
      signs(['常務監事', '監事', '監事'])
    ]));
  } else if (docType === 'statements') {
    docs.push(...statements(Number(queryParam('year')) || rocYearOf(todayIso())));
  } else if (docType === 'journal') {
    for (const y of range()) {
      docs.push(...journal(y, queryParam('photos') === '1'));
    }
  } else if (docType === 'handover') {
    const years = range();
    docs.push(page('財務移交清冊', [
      kv([['移交範圍', `${yearLabel(years[0])}～${yearLabel(years[years.length - 1])}`], ['產生日期', fmtDate(todayIso())],
        ['內容', '各年度收支流水帳、收支決算表、現金出納表、資產負債表、電子收據登記簿、補助案結報資料'], ['憑證照片與收據存根', 'Google 雲端硬碟「學會財務憑證」資料夾（各年度的憑證、電子收據）']]),
      signs(['移交人', '接收人', '監交人'])
    ]));
    for (const y of years) {
      docs.push(...journal(y, queryParam('photos') === '1'), ...statements(y));
      const register = receiptRegister(y);
      if (register) {
        docs.push(register);
      }
      for (const g of grants.filter((x) => rocYearOf(x.periodStart) <= y && rocYearOf(x.periodEnd) >= y)) {
        docs.push(grantReport(g), grantList(g));
      }
    }
  } else if (grant && docType === 'grantReport') {
    docs.push(grantReport(grant), grantReport(grant));
  } else if (grant && docType === 'grantList') {
    docs.push(grantList(grant));
  } else if (grant && docType === 'grantCover') {
    docs.push(...grantCovers(grant));
  } else if (grant && docType === 'grantClaim') {
    docs.push(grantClaim(grant));
  }
  if (docs.length === 0) {
    main.append(el('p', { text: '找不到要列印的資料。' }), el('a', { href: url('index.html'), text: '回總覽' }));
    return;
  }

  // 載入原圖（需要雲端硬碟授權）
  const withImages = photoEntries.some((e) => e.attachments.some((a) => a.mime.startsWith('image/')));
  if (withImages && isDriveConfigured) {
    const loadButton = el('button', { type: 'button', class: 'btn', text: '載入收據原圖（較清楚）' });
    loadButton.addEventListener('click', async () => {
      try {
        if (!hasToken()) {
          await getToken();
        }
        loadButton.setAttribute('disabled', '');
        const imgs = /** @type {HTMLImageElement[]} */ ([...document.querySelectorAll('img[data-drive]')]);
        let n = 0;
        for (const img of imgs) {
          const blob = await downloadFile(img.dataset.drive ?? '');
          img.src = URL.createObjectURL(blob);
          img.classList.add('is-full');
          n += 1;
          loadButton.textContent = `載入中 ${n} / ${imgs.length}`;
        }
        loadButton.textContent = '已載入原圖';
      } catch (error) {
        loadButton.removeAttribute('disabled');
        toast(`載入失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
      }
    });
    toolbar.append(loadButton);
  }
  main.append(toolbar, ...docs);
});
