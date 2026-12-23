/**
 * 財務報表：每月對帳、收支決算表、預算編列、現金出納表、資產負債表、財產清冊、會費對帳、活動結算、扣繳清單、年度結帳、移交匯出。
 */
import { startPage, url } from '../app.js';
import { currentRocYear } from '../logic.js';
import { budgetStatement, cashStatement, balanceSheet, subjectTotals, accountBalances, projectSummary, withholdingSummary, daysSinceReconcile, feeSummary } from '../finance.js';
import { saveSettings } from '../store.js';
import { rocYearRange, rocYearOf, todayIso, toRoc } from '../dates.js';
import { ledgerRows, memberRows, paymentRows } from '../reports.js';
import { downloadXlsx } from '../export.js';
import { el, $, td, formatNumber, toast, confirmDialog, replace, queryParam } from '../ui.js';
import { field, input, select, moneyInput, textarea, dateInput } from '../forms.js';

startPage('reports', (snapshot) => {
  const { members, ledger, grants, settings } = snapshot;
  const thisYear = currentRocYear();
  const years = [...new Set([thisYear, thisYear + 1, ...ledger.map((e) => rocYearOf(e.date)), ...Object.keys(settings.budgets).map(Number)])]
    .filter((y) => Number.isFinite(y)).sort((a, b) => b - a);
  const yearSelect = select(years.map((y) => ({ value: String(y), label: `${y} 年度` })), queryParam('year') || String(thisYear));
  const content = el('div');

  /**
   * 表格。
   * @param {string[]} headers
   * @param {(string|Node)[][]} rows
   * @param {string[]} [numCols] 數字欄名
   * @returns {HTMLElement}
   */
  const table = (headers, rows, numCols = []) => el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
    el('thead', {}, [el('tr', {}, headers.map((h) => el('th', { scope: 'col', text: h })))]),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => td(headers[i], c, numCols.includes(headers[i]) ? 'num' : undefined)))))
  ])]);

  const render = () => {
    const year = Number(yearSelect.value);
    const [start, end] = rocYearRange(year);
    const asOf = year === thisYear ? todayIso() : end;
    const closed = settings.closedYears.includes(year);
    const budget = settings.budgets[String(year)] ?? {};

    // 收支決算表
    const bs = budgetStatement(settings.subjects, budget, ledger, year);
    const bsRows = (/** @type {import('../finance.js').BudgetRow[]} */ list) => list.map((r) => [
      r.subject.group, r.subject.name, formatNumber(r.budget), formatNumber(r.actual), formatNumber(r.diff)
    ]);
    const surplus = bs.incomeTotal.actual - bs.expenseTotal.actual;
    const budgetSection = el('section', { class: 'card' }, [
      el('div', { class: 'section-head' }, [el('h2', { text: `${year} 年度收支決算表` }),
        el('a', { class: 'btn no-print', href: url(`html/print.html?doc=statements&year=${year}`), text: '列印報表' })]),
      el('h3', { text: '收入' }),
      table(['分組', '科目', '預算數', '實際數', '差額'], [...bsRows(bs.income), ['', '收入合計', formatNumber(bs.incomeTotal.budget), formatNumber(bs.incomeTotal.actual), formatNumber(bs.incomeTotal.actual - bs.incomeTotal.budget)]], ['預算數', '實際數', '差額']),
      el('h3', { text: '支出' }),
      table(['分組', '科目', '預算數', '實際數', '差額'], [...bsRows(bs.expense), ['', '支出合計', formatNumber(bs.expenseTotal.budget), formatNumber(bs.expenseTotal.actual), formatNumber(bs.expenseTotal.actual - bs.expenseTotal.budget)]], ['預算數', '實際數', '差額']),
      el('p', { class: 'result-count', text: `本期${surplus >= 0 ? '賸餘' : '短絀'}：${formatNumber(Math.abs(surplus))} 元` }),
      el('p', { class: 'hint', text: '依實際交易日期歸屬年度；作廢、轉帳、暫收等非收支科目不列入。' }),
      settings.budgetNotes[String(year)] ? el('p', { class: 'hint', text: `預算附註：${settings.budgetNotes[String(year)]}` }) : null
    ]);

    // 現金出納表
    const cs = cashStatement(settings.opening, ledger, settings.accounts, year);
    const total = cs.reduce((acc, r) => ({
      opening: acc.opening + r.opening, income: acc.income + r.income, expense: acc.expense + r.expense,
      transferIn: acc.transferIn + r.transferIn, transferOut: acc.transferOut + r.transferOut, closing: acc.closing + r.closing
    }), { opening: 0, income: 0, expense: 0, transferIn: 0, transferOut: 0, closing: 0 });
    const cashSection = el('section', { class: 'card' }, [
      el('h2', { text: `${year} 年度現金出納表` }),
      table(['帳戶', '年初餘額', '本期收入', '本期支出', '轉入', '轉出', '年底餘額'],
        [...cs.map((r) => [r.account, formatNumber(r.opening), formatNumber(r.income), formatNumber(r.expense), formatNumber(r.transferIn), formatNumber(r.transferOut), formatNumber(r.closing)]),
          ['合計', formatNumber(total.opening), formatNumber(total.income), formatNumber(total.expense), formatNumber(total.transferIn), formatNumber(total.transferOut), formatNumber(total.closing)]],
        ['年初餘額', '本期收入', '本期支出', '轉入', '轉出', '年底餘額']),
      el('p', { class: 'hint', text: `年初餘額由期初設定（${toRoc(settings.opening.date)}）推算。代墊款在還款日才計入現金支出。` })
    ]);

    // 資產負債表
    const sheet = balanceSheet(settings.opening, ledger, grants, settings.subjects, settings.accounts, asOf);
    const sheetSection = el('section', { class: 'card' }, [
      el('h2', { text: `資產負債表（${toRoc(asOf)}）` }),
      el('div', { class: 'two-col' }, [
        el('div', {}, [el('h3', { text: '資產' }), table(['項目', '金額'], [...sheet.assets.map((a) => [a.name, formatNumber(a.amount)]), ['資產合計', formatNumber(sheet.assetTotal)]], ['金額'])]),
        el('div', {}, [el('h3', { text: '負債及基金暨餘絀' }), table(['項目', '金額'], [
          ...sheet.liabilities.map((a) => [a.name, formatNumber(a.amount)]), ['負債合計', formatNumber(sheet.liabilityTotal)],
          ['基金暨餘絀', formatNumber(sheet.fund)], ['負債及基金暨餘絀合計', formatNumber(sheet.assetTotal)]
        ], ['金額'])])
      ]),
      settings.opening.assets.length ? el('ul', { class: 'plain-list hint' }, settings.opening.assets.map((a) => el('li', { text: `${a.key}：期初 ${formatNumber(a.amount)} 元。${a.note}` }))) : null
    ]);

    // 會費對帳
    const feeLedger = subjectTotals(ledger, year).I1 ?? 0;
    const feeMembers = members.flatMap((m) => m.payments).filter((p) => p.paidOn && rocYearOf(p.paidOn) === year && typeof p.amount === 'number').reduce((s, p) => s + /** @type {number} */ (p.amount), 0);
    const feeMembersByYear = members.flatMap((m) => m.payments).filter((p) => p.year === year && typeof p.amount === 'number').reduce((s, p) => s + /** @type {number} */ (p.amount), 0);
    const feeSection = el('section', { class: 'card' }, [
      el('h2', { text: '會費對帳' }),
      table(['項目', '金額'], [
        ['收支明細「入會費、年費」收入', formatNumber(feeLedger)],
        [`會員繳費紀錄（繳費日期在 ${year} 年）`, formatNumber(feeMembers)],
        [`會員繳費紀錄（會費所屬年度為 ${year} 年，含預繳、補繳）`, formatNumber(feeMembersByYear)],
        ['差額（收支 − 繳費日期在本年）', formatNumber(feeLedger - feeMembers)]
      ], ['金額']),
      el('p', { class: 'hint', text: '差額不為 0 時，表示有會費進帳但會員名冊沒登記，或名冊登記了但沒有入帳。在會員頁登記繳費時勾選「同時記入收支」，兩邊就會一致。' })
    ]);

    // 預算編列
    const budgetInputs = settings.subjects.filter((s) => s.kind !== 'balance').map((s) => ({ s, m: moneyInput(budget[s.code] ?? null) }));
    const budgetNote = textarea(settings.budgetNotes[String(year)] ?? '', 3);
    const saveBudget = el('button', { type: 'submit', class: 'btn btn-primary', text: `儲存 ${year} 年度預算` });
    const budgetForm = el('form', { class: 'card form', novalidate: true }, [
      el('h2', { text: `${year} 年度預算編列` }),
      el('div', { class: 'form-grid' }, budgetInputs.map(({ s, m }) => field(`${s.group}｜${s.name}`, m.input))),
      field('預算附註（例如：會員大會通過日期、未列入的補助案）', budgetNote),
      el('div', { class: 'form-actions' }, [saveBudget])
    ]);
    budgetForm.addEventListener('submit', (event) => {
      event.preventDefault();
      /** @type {Record<string, number>} */
      const next = {};
      for (const { s, m } of budgetInputs) {
        const v = m.read();
        if (v === undefined) {
          toast(`「${s.name}」金額格式不正確。`, 'error');
          return;
        }
        if (v) {
          next[s.code] = v;
        }
      }
      const updated = {
        ...settings, budgets: { ...settings.budgets, [String(year)]: next },
        budgetNotes: { ...settings.budgetNotes, [String(year)]: budgetNote.value.trim() }
      };
      saveSettings(updated, `${year} 年度預算`).then(() => {
        Object.assign(settings, updated);
        toast('已儲存預算。');
        render();
      }).catch((error) => toast(`儲存失敗：${error?.message ?? error}`, 'error'));
    });

    // 財產清冊
    const propBody = el('tbody');
    /** @type {{name: HTMLInputElement, date: ReturnType<typeof dateInput>, cost: ReturnType<typeof moneyInput>, location: HTMLInputElement, note: HTMLInputElement, tr: HTMLElement}[]} */
    let propRows = [];
    const addProp = (/** @type {import('../store.js').Property} */ p) => {
      const row = {
        name: input({ value: p.name, maxlength: 60, 'aria-label': '名稱' }), date: dateInput(p.date), cost: moneyInput(p.cost || null),
        location: input({ value: p.location, maxlength: 60, 'aria-label': '存放地點' }), note: input({ value: p.note, maxlength: 100, 'aria-label': '備註' }), tr: el('tr')
      };
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
      remove.addEventListener('click', () => {
        propRows = propRows.filter((r) => r !== row);
        row.tr.remove();
      });
      replace(row.tr, el('td', { 'data-label': '名稱' }, [row.name]), el('td', { 'data-label': '取得日期' }, [row.date.input]),
        el('td', { 'data-label': '金額' }, [row.cost.input]), el('td', { 'data-label': '存放地點' }, [row.location]),
        el('td', { 'data-label': '備註' }, [row.note]), el('td', { 'data-label': '操作' }, [remove]));
      propRows.push(row);
      propBody.append(row.tr);
    };
    settings.properties.forEach(addProp);
    const addPropButton = el('button', { type: 'button', class: 'btn', text: '新增財產' });
    addPropButton.addEventListener('click', () => addProp({ name: '', date: '', cost: 0, location: '', note: '' }));
    const saveProps = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存財產清冊' });
    saveProps.addEventListener('click', () => {
      const props = propRows.map((r) => ({ name: r.name.value.trim(), date: r.date.read() ?? '', cost: r.cost.read() ?? 0, location: r.location.value.trim(), note: r.note.value.trim() })).filter((p) => p.name);
      const updated = { ...settings, properties: props };
      saveSettings(updated, '財產清冊').then(() => {
        Object.assign(settings, updated);
        toast('已儲存財產清冊。');
      }).catch((error) => toast(`儲存失敗：${error?.message ?? error}`, 'error'));
    });
    const propSection = el('section', { class: 'card' }, [
      el('h2', { text: '財產清冊' }),
      el('p', { class: 'hint', text: '學會購置的設備（例如電腦、投影機）。依財務處理辦法，有財產者應置財產登記簿；沒有財產可以空著。' }),
      el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards table-inputs' }, [
        el('thead', {}, [el('tr', {}, ['名稱', '取得日期', '金額', '存放地點', '備註', '操作'].map((h) => el('th', { scope: 'col', text: h })))]),
        propBody
      ])]),
      el('div', { class: 'form-actions' }, [addPropButton, saveProps])
    ]);

    // 年度結帳
    const closeButton = el('button', { type: 'button', class: closed ? 'btn' : 'btn btn-danger', text: closed ? `取消 ${year} 年度結帳` : `${year} 年度結帳（鎖定）` });
    closeButton.addEventListener('click', () => {
      const reason = window.prompt(closed ? '取消結帳的原因：' : '結帳依據（例如：116/11/20 會員大會通過決算）：', '');
      if (!reason || !reason.trim()) {
        return;
      }
      void confirmDialog(closed ? `取消後 ${year} 年度的收支可以再修改。確定嗎？` : `結帳後 ${year} 年度的收支會鎖定，修改要填寫解鎖原因。確定嗎？`, { okText: '確定', danger: !closed }).then((ok) => {
        if (!ok) {
          return;
        }
        const updated = { ...settings, closedYears: closed ? settings.closedYears.filter((y) => y !== year) : [...settings.closedYears, year] };
        saveSettings(updated, `${closed ? '取消' : ''}${year} 年度結帳：${reason.trim()}`).then(() => {
          Object.assign(settings, updated);
          toast('已更新。');
          render();
        }).catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
      });
    });
    const ap = settings.approvals[String(year)] ?? { board: '', supervisor: '', assembly: '' };
    const apBoard = dateInput(ap.board);
    const apSup = dateInput(ap.supervisor);
    const apAsm = dateInput(ap.assembly);
    const apSave = el('button', { type: 'button', class: 'btn', text: '儲存審核日期' });
    apSave.addEventListener('click', () => {
      const v = { board: apBoard.read(), supervisor: apSup.read(), assembly: apAsm.read() };
      if (v.board === null || v.supervisor === null || v.assembly === null) {
        toast('日期格式不正確（民國年，例如 116/11/20）。', 'error');
        return;
      }
      const next = { ...settings, approvals: { ...settings.approvals, [String(year)]: /** @type {{board: string, supervisor: string, assembly: string}} */ (v) } };
      saveSettings(next, '決算審核日期').then(() => {
        Object.assign(settings, next);
        toast('已儲存審核日期，會印在決算報告書封面。');
      }).catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
    });
    const closeSection = el('section', { class: 'card no-print' }, [
      el('h2', { text: '年度結帳' }),
      el('div', { class: 'form-grid' }, [field('理監事會通過', apBoard.input), field('監事審核', apSup.input), field('會員大會通過', apAsm.input)]),
      el('div', { class: 'form-actions' }, [apSave]),
      el('p', { class: 'hint', text: closed ? `${year} 年度已結帳鎖定。` : '決算經會員大會通過後，建議把該年度結帳，避免之後被修改。' }),
      closeButton
    ]);

    // 移交匯出
    const from = select(years.map((y) => String(y)), String(Math.min(...years.filter((y) => y <= thisYear))));
    const to = select(years.map((y) => String(y)), String(thisYear));
    const photos = /** @type {HTMLInputElement} */ (input({ type: 'checkbox', class: 'checkbox' }));
    const printHandover = el('button', { type: 'button', class: 'btn btn-primary', text: '產生移交 PDF（列印頁面）' });
    printHandover.addEventListener('click', () => {
      window.location.assign(url(`html/print.html?doc=handover&from=${from.value}&to=${to.value}${photos.checked ? '&photos=1' : ''}`));
    });
    const excelHandover = el('button', { type: 'button', class: 'btn', text: '匯出移交 Excel' });
    excelHandover.addEventListener('click', () => {
      const f = Number(from.value);
      const t = Number(to.value);
      const inRange = ledger.filter((e) => rocYearOf(e.date) >= f && rocYearOf(e.date) <= t).sort((a, b) => a.date.localeCompare(b.date) || a.no.localeCompare(b.no));
      downloadXlsx(`移交資料_${f}-${t}年_${todayIso()}`, [
        { name: '收支明細', rows: ledgerRows(inRange, settings.subjects, grants) },
        { name: '會員名冊', rows: memberRows(members, thisYear, [thisYear - 4, thisYear - 3, thisYear - 2, thisYear - 1, thisYear]) },
        { name: '會員繳費紀錄', rows: paymentRows(members) }
      ]);
    });
    const handoverSection = el('section', { class: 'card no-print' }, [
      el('h2', { text: '移交匯出' }),
      el('p', { class: 'hint', text: '交給下一屆財務：每個年度包含流水帳、收支決算表、現金出納表、資產負債表與補助案結報資料。勾選附照片時，每筆支出後面會接著收據圖片（要連結雲端硬碟，檔案較大）。' }),
      el('div', { class: 'form-grid' }, [field('從', from), field('到', to), el('label', { class: 'field field-check' }, [photos, el('span', { text: '附收據照片' })])]),
      el('div', { class: 'actions' }, [printHandover, excelHandover]),
      el('p', { class: 'hint', text: '列印頁面開啟後，用瀏覽器的「列印 → 另存為 PDF」。收據照片資料夾可直接在雲端硬碟分享或下載。' })
    ]);

    // 活動結算
    const projects = projectSummary(ledger, year);
    const projectSection = el('section', { class: 'card' }, [
      el('div', { class: 'section-head' }, [el('h2', { text: '活動結算' }),
        el('a', { class: 'btn no-print', href: url(`html/print.html?doc=projects&year=${year}`), text: '列印活動結算' })]),
      el('p', { class: 'hint', text: '依收支的「專案／活動」欄位彙總。輸入收支時同一個活動請用相同名稱（會自動提示）。' }),
      projects.length ? table(['活動', '收入', '支出', '其中補助款', '結餘'], projects.map((p) => [
        el('a', { href: url(`html/print.html?doc=projects&year=${year}&project=${encodeURIComponent(p.project)}`), text: p.project }),
        formatNumber(p.income), formatNumber(p.expense), formatNumber(p.grantExpense), formatNumber(p.net)
      ]), ['收入', '支出', '其中補助款', '結餘']) : el('p', { class: 'hint', text: '這個年度還沒有標記活動的收支。' })
    ]);

    // 扣繳清單
    const wh = withholdingSummary(ledger, year);
    const whExcel = el('button', { type: 'button', class: 'btn no-print', text: '匯出 Excel' });
    whExcel.addEventListener('click', () => downloadXlsx(`扣繳清單_${year}年`, [{
      name: '扣繳清單',
      rows: [['所得類別', '受款人', '次數', '給付總額', '扣繳稅額', '二代健保', '收支編號'], ...wh.map((r) => [r.type, r.payee, r.count, r.gross, r.tax, r.nhi, r.nos.join('、')])]
    }]));
    const whSection = el('section', { class: 'card', id: 'withholding' }, [
      el('div', { class: 'section-head' }, [el('h2', { text: `${year} 年度扣繳清單` }), el('div', { class: 'actions no-print' }, [
        el('a', { class: 'btn', href: url(`html/print.html?doc=withholding&year=${year}`), text: '列印' }), whExcel
      ])]),
      el('p', { class: 'hint', text: `隔年 1 月申報扣繳憑單用（${year + 1} 年 1 月）。受款人身分證字號與地址請對照紙本領據。期限與稅率依國稅局當年公告。` }),
      wh.length ? table(['所得類別', '受款人', '次數', '給付總額', '扣繳稅額', '二代健保'], wh.map((r) => [r.type, r.payee, String(r.count), formatNumber(r.gross), formatNumber(r.tax), formatNumber(r.nhi)]), ['次數', '給付總額', '扣繳稅額', '二代健保'])
        : el('p', { class: 'hint', text: '這個年度沒有扣繳紀錄。' })
    ]);

    // 手續費
    const fees = feeSummary(ledger, year);
    const feeTotal = fees.reduce((t, r) => t + r.amount, 0);
    const bankFeeSection = el('section', { class: 'card', id: 'fees' }, [
      el('h2', { text: `${year} 年度手續費` }),
      fees.length ? table(['類型', '筆數', '金額'], [...fees.map((r) => [r.type === '未分類' ? '未標類型（摘要含手續費）' : `${r.type}手續費`, String(r.count), formatNumber(r.amount)]), ['合計', String(fees.reduce((t, r) => t + r.count, 0)), formatNumber(feeTotal)]], ['筆數', '金額'])
        : el('p', { class: 'hint', text: '這個年度沒有手續費支出。' }),
      el('p', { class: 'hint', text: '收款被扣的手續費：匯入明細時若入帳比會費少 10～100 元，會提示拆成「收入全額＋手續費支出」。可在會費通知寫「請自行負擔匯費」或改推薦郵局無摺／ATM 同行轉帳減少。' })
    ]);

    replace(content, reconcileSection(), budgetSection, cashSection, sheetSection, feeSection, projectSection, whSection, bankFeeSection, budgetForm, propSection, closeSection, handoverSection);
    void start;
  };
  /**
   * 每月對帳：輸入實際餘額，和帳面比對。
   * @returns {HTMLElement}
   */
  const reconcileSection = () => {
    const today = todayIso();
    const date = dateInput(today);
    const inputs = settings.accounts.map((a) => ({ a, m: moneyInput(null) }));
    const note = input({ maxlength: 100, placeholder: '例：存簿補登到 1/31' });
    const result = el('div', { 'aria-live': 'polite' });
    const book = (/** @type {string} */ iso) => accountBalances(settings.opening, ledger, settings.accounts, iso);
    const save = el('button', { type: 'button', class: 'btn btn-primary', text: '比對並記錄' });
    save.addEventListener('click', () => {
      const d = date.read();
      if (!d) {
        toast('請填對帳日期。', 'error');
        return;
      }
      const b = book(d);
      const at = new Date().toISOString();
      const records = [];
      for (const { a, m } of inputs) {
        const v = m.read();
        if (v === undefined) {
          toast(`${a} 金額格式不正確。`, 'error');
          return;
        }
        if (v !== null) {
          records.push({ date: d, account: a, actual: v, book: b[a], note: note.value.trim(), at });
        }
      }
      if (records.length === 0) {
        toast('請至少填一個帳戶的實際餘額。', 'error');
        return;
      }
      replace(result, ...records.map((r) => el('p', { class: r.actual === r.book ? 'check check-ok' : 'check check-error',
        text: r.actual === r.book ? `✓ ${r.account}：${formatNumber(r.actual)} 元，和帳面一致。` : `✕ ${r.account}：實際 ${formatNumber(r.actual)} 元、帳面 ${formatNumber(r.book)} 元，差 ${formatNumber(r.actual - r.book)} 元。請檢查是否漏記、重複記帳或日期錯誤。` })));
      const next = { ...settings, reconciliations: [...settings.reconciliations, ...records].slice(-400) };
      saveSettings(next, '每月對帳').then(() => {
        Object.assign(settings, next);
        toast('已記錄。');
      }).catch((error) => toast(`記錄失敗：${error?.message ?? error}`, 'error'));
    });
    const days = daysSinceReconcile(settings.reconciliations, today);
    const recent = [...settings.reconciliations].sort((x, y) => y.at.localeCompare(x.at) || x.account.localeCompare(y.account)).slice(0, 12);
    return el('section', { class: 'card no-print', id: 'reconcile' }, [
      el('h2', { text: '每月對帳' }),
      el('p', { class: 'hint', text: `每月補登存簿、看劃撥對帳單、點一次現金袋，把實際餘額填進來，和帳面比對。${Number.isFinite(days) ? `上次對帳是 ${days} 天前。` : '還沒有對帳紀錄。'}` }),
      el('div', { class: 'form-grid' }, [field('對帳日期', date.input), ...inputs.map(({ a, m }) => field(`${a}實際餘額`, m.input, `帳面 ${formatNumber(book(today)[a])} 元（今天）`)), field('附註', note)]),
      el('div', { class: 'form-actions' }, [save]),
      result,
      recent.length ? table(['對帳日', '帳戶', '實際', '帳面', '差額', '附註'], recent.map((r) => [toRoc(r.date), r.account, formatNumber(r.actual), formatNumber(r.book), formatNumber(r.actual - r.book), r.note]), ['實際', '帳面', '差額']) : null
    ]);
  };
  yearSelect.addEventListener('input', () => {
    render();
    $('#closing-link')?.setAttribute('href', url(`html/print.html?doc=closing&year=${yearSelect.value}`));
  });

  $('#main').append(
    el('div', { class: 'section-head' }, [el('h1', { text: '財務報表' }), el('div', { class: 'no-print' }, [field('年度', yearSelect)])]),
    el('div', { class: 'actions no-print' }, [
      el('a', { class: 'btn btn-primary', href: url('html/meeting.html'), text: '會員大會報表（附件二、三）' }),
      el('a', { class: 'btn', href: url('html/summary.html'), text: '財務摘要（給理事長、秘書長）' }),
      el('a', { class: 'btn', id: 'closing-link', href: url(`html/print.html?doc=closing&year=${yearSelect.value}`), text: '決算報告書整包' })
    ]),
    content
  );
  render();
});
