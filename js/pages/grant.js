/**
 * 補助案詳細：基本資料、核定清單、執行情形、撥款、結報資料、狀態（送件後鎖定）。
 */
import { startPage, url } from '../app.js';
import { grantStatus, dueText, compareEntries, NSTC_TEMPLATE, REFUND_ITEM, GRANT_CHECKLIST } from '../finance.js';
import { saveGrant, ConflictError } from '../store.js';
import { todayIso, toRoc, addMonths } from '../dates.js';
import { addDays } from '../finance.js';
import { ledgerRows } from '../reports.js';
import { downloadXlsx } from '../export.js';
import { el, $, td, statusBadge, formatNumber, toast, confirmDialog, replace, queryParam } from '../ui.js';
import { field, input, select, dateInput, moneyInput, textarea } from '../forms.js';
import { indicatorProgress, NSTC_INDICATORS, MEASURES, activityDateText, overdueRecords, isSafeUrl } from '../grantwork.js';

/** @typedef {import('../finance.js').GrantItem} GrantItem */

startPage('grants', ({ ledger, grants, settings }) => {
  const main = $('#main');
  const found = grants.find((g) => g.id === queryParam('id'));
  if (!found) {
    main.append(el('h1', { text: '找不到補助案' }), el('a', { href: url('html/grants.html'), text: '回補助案列表' }));
    return;
  }
  const grant = structuredClone(found);
  const st = grantStatus(grant, ledger);
  const today = todayIso();
  const related = ledger.filter((e) => e.fund === grant.id).sort(compareEntries);

  // ── 執行情形 ──
  const execRows = st.items.map((s) => el('tr', {}, [
    td('大項', s.item.group), td('細項', s.item.name),
    td('核定', formatNumber(s.item.approved), 'num'), td('已支用', formatNumber(s.spent), 'num'),
    td('剩餘', formatNumber(s.remaining), s.remaining < 0 ? 'num text-danger' : 'num'),
    td('執行率', el('span', { class: 'meter' }, [
      el('meter', { min: 0, max: 1, low: 0.5, high: 1, optimum: 0.9, value: Math.min(1, s.rate) }),
      el('span', { text: ` ${Math.round(s.rate * 100)}%` })
    ]))
  ]));
  const execSection = el('section', { class: 'card' }, [
    el('h2', { text: '執行情形' }),
    el('div', { class: 'stats' }, [
      stat('核定總額', grant.approvedAmount), stat('已支用', st.spent), stat('已撥款', st.disbursed),
      grant.payMode === '結案歸墊' ? stat('應收補助款（學會代墊中）', st.receivable, 'stat-warn') : stat('結餘（應繳回）', st.surplus, st.surplus ? 'stat-warn' : ''),
      stat('超過核定、學會自付', st.overApproved, st.overApproved ? 'stat-warn' : '')
    ]),
    el('ul', { class: 'plain-list' }, [
      grant.payMode === '結案歸墊' && grant.periodStart && addMonths(grant.periodStart, 6) < grant.periodEnd
        ? el('li', { text: `上半年結報：${toRoc(addMonths(grant.periodStart, 6))} 起可就上半年支出辦理結報歸墊（補助合約第一條），學會可提早拿回代墊款。` })
        : null,
      el('li', { text: `成果報告期限：${toRoc(st.resultDue)}（期滿後 2 個月內，${dueText(st.resultDue, today)}）` }),
      el('li', { text: `經費結報期限：${toRoc(st.reportDue)}（期滿後 3 個月內，${dueText(st.reportDue, today)}）` }),
      st.unassigned ? el('li', { class: 'text-danger', text: `有 ${formatNumber(st.unassigned)} 元的支出沒有選補助項目，請補上。` }) : null,
      st.refunded ? el('li', { text: `已繳回 ${formatNumber(st.refunded)} 元。` }) : null
    ]),
    el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
      el('thead', {}, [el('tr', {}, ['大項', '細項', '核定', '已支用', '剩餘', '執行率'].map((h) => el('th', { scope: 'col', text: h })))]),
      el('tbody', {}, execRows)
    ])]),
    el('p', { class: 'hint', text: '依作業要點，可在核定經費項目的額度內自行調配使用，但須依政府規定核實報支；補助經費如有結餘應如數繳回。' })
  ]);

  // ── 檢查清單 ──
  const checklist = GRANT_CHECKLIST.map((c) => grant.checklist.find((x) => x.key === c.key) ?? { ...c, doneAt: '' });
  const checklistSection = el('section', { class: 'card' }, [
    el('h2', { text: '檢查清單' }),
    el('ul', { class: 'plain-list checklist' }, checklist.map((c) => {
      const box = /** @type {HTMLInputElement} */ (el('input', { type: 'checkbox', class: 'checkbox' }));
      box.checked = Boolean(c.doneAt);
      box.addEventListener('change', () => {
        const next = { ...grant, checklist: checklist.map((x) => (x.key === c.key ? { ...x, doneAt: box.checked ? todayIso() : '' } : x)) };
        saveGrant(next, { action: '檢查清單', reason: `${c.label}：${box.checked ? '完成' : '取消'}` })
          .then(() => window.location.reload())
          .catch((error) => {
            box.checked = !box.checked;
            toast(`儲存失敗：${error?.message ?? error}`, 'error');
          });
      });
      return el('li', {}, [el('label', { class: 'check-label' }, [box, el('span', { text: `${c.label}${c.doneAt ? `（${toRoc(c.doneAt)} 完成）` : ''}` })])]);
    })),
    el('p', { class: 'hint', text: '結餘與孳息繳回：公庫匯款，解款行中央銀行國庫局（0000022），戶名「行政院國家科學技術發展基金」，帳號依補助合約第二條。' })
  ]);

  // ── 結報資料 ──
  const xlsx = el('button', { type: 'button', class: 'btn', text: '支出明細 Excel' });
  xlsx.addEventListener('click', () => {
    const expenses = related.filter((e) => e.kind === 'expense' && e.status === 'normal' && e.grantItem !== REFUND_ITEM);
    const order = grant.items.map((i) => i.code);
    expenses.sort((a, b) => order.indexOf(a.grantItem) - order.indexOf(b.grantItem) || compareEntries(a, b));
    downloadXlsx(`${grant.name}_支出明細_${today}`, [{ name: '支出明細', rows: ledgerRows(expenses, settings.subjects, grants) }]);
  });
  const reportSection = el('section', { class: 'card' }, [
    el('h2', { text: '結報資料' }),
    el('p', { class: 'hint', text: '依作業要點第十三點：計畫執行期滿後三個月內辦理結報，檢附支用單據（按補助項目分類裝訂並附經費核定清單）、計畫經費收支明細報告表二份、領款收據一份。' }),
    el('div', { class: 'actions' }, [
      el('a', { class: 'btn', href: url(`html/print.html?doc=grantReport&id=${encodeURIComponent(grant.id)}`), text: '收支明細報告表' }),
      el('a', { class: 'btn', href: url(`html/print.html?doc=grantList&id=${encodeURIComponent(grant.id)}`), text: '支用單據清單（依項目分類編號）' }),
      el('a', { class: 'btn', href: url(`html/print.html?doc=grantCover&id=${encodeURIComponent(grant.id)}`), text: '分類封面' }),
      el('a', { class: 'btn', href: url(`html/print.html?doc=grantClaim&id=${encodeURIComponent(grant.id)}`), text: '領款收據' }),
      xlsx
    ]),
    halfYearBox(),
    el('p', { class: 'hint', text: '支用單據正本請依政府支出憑證處理要點妥善保存，國科會得派員實地查核，不可銷毀。' })
  ]);

  /**
   * 分期結報（例如上半年）：選期間後產生該期間的報告表、單據清單、領款收據。
   * @returns {HTMLElement}
   */
  function halfYearBox() {
    const half = grant.periodStart ? addMonths(grant.periodStart, 6) : '';
    const fromIn = dateInput(grant.periodStart);
    const toIn = dateInput(half ? addDays(half, -1) : grant.periodEnd);
    const links = el('div', { class: 'actions' });
    const draw = () => {
      const q = `id=${encodeURIComponent(grant.id)}&since=${fromIn.read() || ''}&until=${toIn.read() || ''}`;
      replace(links,
        el('a', { class: 'btn', href: url(`html/print.html?doc=grantReport&${q}`), text: '本期收支明細報告表' }),
        el('a', { class: 'btn', href: url(`html/print.html?doc=grantList&${q}`), text: '本期支用單據清單' }),
        el('a', { class: 'btn', href: url(`html/print.html?doc=grantClaim&${q}`), text: '本期領款收據' }));
    };
    fromIn.input.addEventListener('input', draw);
    toIn.input.addEventListener('input', draw);
    draw();
    return el('details', { class: 'more-filters' }, [
      el('summary', { text: '分期結報（例如每半年）' }),
      el('p', { class: 'hint', text: '結案歸墊的補助案可每半年結報一次，提早拿回代墊款，年底的單據也只剩一半。' }),
      el('div', { class: 'form-grid' }, [field('期間從', fromIn.input), field('到', toIn.input)]),
      links
    ]);
  }

  // ── 績效指標與活動紀錄（邊做邊寫） ──
  const progress = indicatorProgress(grant.indicators, grant.activities);
  const late = new Set(overdueRecords(grant.activities, today).map((a) => a.id));
  const applyIndicators = el('button', { type: 'button', class: 'btn', text: '套用計畫書表 4 的指標' });
  applyIndicators.addEventListener('click', () => {
    saveGrant({ ...grant, indicators: NSTC_INDICATORS.map((i) => ({ ...i })) }, { action: '設定績效指標' })
      .then(() => window.location.reload())
      .catch((error) => toast(`儲存失敗：${error?.message ?? error}`, 'error'));
  });
  const activityLink = (/** @type {string} */ id) => url(`html/activity.html?grant=${encodeURIComponent(grant.id)}${id ? `&id=${encodeURIComponent(id)}` : ''}`);
  const workSection = el('section', { class: 'card', id: 'activities' }, [
    el('div', { class: 'section-head' }, [el('h2', { text: '績效指標與活動紀錄' }), el('div', { class: 'actions no-print' }, [
      el('a', { class: 'btn btn-primary', href: activityLink(''), text: '＋ 新增活動紀錄' }),
      el('a', { class: 'btn', href: url(`html/grant-report.html?id=${encodeURIComponent(grant.id)}`), text: '期末報告草稿' })
    ])]),
    el('p', { class: 'hint', text: '每辦完一場活動，一週內填好紀錄（人數、照片、辦理情形），年底就能一鍵產生期末報告。' }),
    progress.length
      ? el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
        el('thead', {}, [el('tr', {}, ['執行指標', '目標', '目前', '達成率'].map((h) => el('th', { scope: 'col', text: h })))]),
        el('tbody', {}, progress.map((p) => el('tr', {}, [
          td('執行指標', p.indicator.name), td('目標', `${p.indicator.target} ${p.indicator.unit}`, 'num'), td('目前', `${p.actual} ${p.indicator.unit}`, 'num'),
          td('達成率', el('span', { class: 'meter' }, [
            el('meter', { min: 0, max: 1, low: 0.5, high: 1, optimum: 1, value: Math.min(1, p.rate) }),
            el('span', { text: ` ${Math.round(p.rate * 100)}%` })
          ]))
        ])))
      ])])
      : el('div', {}, [el('p', { class: 'hint', text: '還沒有設定績效指標。國科會計畫可直接套用計畫書表 4 的年度指標，之後可在下方「編輯補助案」修改。' }), applyIndicators]),
    progress.length ? indicatorEditor() : null,
    el('h3', { text: `活動紀錄（${grant.activities.length}）` }),
    grant.activities.length
      ? el('ul', { class: 'activity-list' }, [...grant.activities].sort((a, b) => a.date.localeCompare(b.date)).map((a) => el('li', {}, [
        el('a', { href: activityLink(a.id), text: `${activityDateText(a) || '日期未定'}｜${a.name || '（未命名）'}` }),
        el('span', { class: 'hint', text: ` ${a.type}${a.people.total ? `｜${a.people.total} 人` : ''}${a.photos.length ? `｜📷 ${a.photos.length}` : ''}` }),
        late.has(a.id) ? el('span', { class: 'tag tag-warn', text: '紀錄還沒填完' }) : a.done ? el('span', { class: 'tag', text: '已完成' }) : null
      ])))
      : el('p', { class: 'hint', text: '還沒有活動紀錄。活動確定日期後就可以先建立，辦完再補人數和照片。' })
  ]);

  /**
   * 編輯績效指標。
   * @returns {HTMLElement}
   */
  function indicatorEditor() {
    const body = el('tbody');
    /** @type {{key: string, name: HTMLInputElement, target: HTMLInputElement, unit: HTMLInputElement, measure: HTMLSelectElement, tr: HTMLElement}[]} */
    let rows = [];
    const add = (/** @type {import('../grantwork.js').Indicator} */ i) => {
      const r = {
        key: i.key, name: input({ value: i.name, maxlength: 60, 'aria-label': '指標名稱' }), target: input({ value: String(i.target), inputmode: 'numeric', maxlength: 5, 'aria-label': '目標' }),
        unit: input({ value: i.unit, maxlength: 4, 'aria-label': '單位' }), measure: select(MEASURES.map((m) => ({ value: m.value, label: m.label })), i.measure), tr: el('tr')
      };
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
      remove.addEventListener('click', () => {
        rows = rows.filter((x) => x !== r);
        r.tr.remove();
      });
      replace(r.tr, td('指標', r.name), td('目標', r.target), td('單位', r.unit), td('怎麼算', r.measure), td('', remove));
      rows.push(r);
      body.append(r.tr);
    };
    grant.indicators.forEach(add);
    const addBtn = el('button', { type: 'button', class: 'btn', text: '新增指標' });
    addBtn.addEventListener('click', () => add({ key: `K${Date.now().toString(36)}`, name: '', target: 1, unit: '場', measure: 'count' }));
    const saveBtn = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存指標' });
    saveBtn.addEventListener('click', () => {
      const indicators = rows.map((r) => ({ key: r.key, name: r.name.value.trim(), target: Number(r.target.value) || 0, unit: r.unit.value.trim(), measure: r.measure.value })).filter((i) => i.name);
      saveGrant({ ...grant, indicators }, { action: '修改績效指標' }).then(() => window.location.reload())
        .catch((error) => toast(`儲存失敗：${error?.message ?? error}`, 'error'));
    });
    return el('details', { class: 'more-filters no-print' }, [
      el('summary', { text: '編輯指標' }),
      el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards table-inputs' }, [
        el('thead', {}, [el('tr', {}, ['指標', '目標', '單位', '怎麼算', ''].map((h) => el('th', { scope: 'col', text: h })))]), body
      ])]),
      el('div', { class: 'form-actions' }, [addBtn, saveBtn])
    ]);
  }

  // ── 相關文件 ──
  const docs = settings.documents.filter((d) => d.grantId === grant.id);
  const docsSection = el('section', { class: 'card' }, [
    el('div', { class: 'section-head' }, [el('h2', { text: '相關文件' }), el('a', { class: 'btn no-print', href: url(`html/docs.html?grant=${encodeURIComponent(grant.id)}`), text: '＋ 加入文件' })]),
    docs.length
      ? el('ul', { class: 'plain-list' }, docs.map((d) => el('li', {}, [
        isSafeUrl(d.url) ? el('a', { href: d.url, target: '_blank', rel: 'noopener', text: d.title }) : el('span', { text: d.title }),
        d.note ? el('span', { class: 'hint', text: `　${d.note}` }) : null
      ])))
      : el('p', { class: 'hint', text: '把計畫申請書、核定函、補助合約書放在雲端硬碟，再到文件櫃加入連結，這裡就會出現。' })
  ]);

  // ── 相關收支 ──
  const relatedSection = el('section', { class: 'card' }, [
    el('div', { class: 'section-head' }, [
      el('h2', { text: '相關收支' }),
      el('div', { class: 'actions no-print' }, [
        el('a', { class: 'btn btn-primary', href: url(`html/entry.html?kind=expense&fund=${encodeURIComponent(grant.id)}&subject=E13`), text: '＋ 補助案支出' }),
        el('a', { class: 'btn', href: url(`html/entry.html?kind=income&fund=${encodeURIComponent(grant.id)}&subject=I5&summary=${encodeURIComponent(`${grant.name}撥款`)}`), text: '登記撥款' })
      ])
    ]),
    related.length
      ? el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
        el('thead', {}, [el('tr', {}, ['編號', '日期', '摘要', '補助項目', '收入', '支出', '憑證', '狀態'].map((h) => el('th', { scope: 'col', text: h })))]),
        el('tbody', {}, related.map((e) => {
          const item = grant.items.find((i) => i.code === e.grantItem);
          return el('tr', { class: e.status === 'void' ? 'is-void' : null }, [
            td('編號', el('a', { href: url(`html/entry.html?id=${encodeURIComponent(e.id)}`), text: e.no })),
            td('日期', toRoc(e.date)), td('摘要', e.summary),
            td('補助項目', item ? `${item.group}｜${item.name}` : e.grantItem === REFUND_ITEM ? '繳回補助款' : (e.kind === 'income' ? '撥款' : '未選')),
            td('收入', e.kind === 'income' ? formatNumber(e.amount) : '', 'num'),
            td('支出', e.kind === 'expense' ? formatNumber(e.amount) : '', 'num'),
            td('憑證', e.attachments.length ? `📎 ${e.attachments.length}` : '缺', 'center'),
            td('狀態', statusBadge(e.status === 'void' ? '作廢' : '正常'))
          ]);
        }))
      ])])
      : el('p', { class: 'hint', text: '還沒有相關收支。' })
  ]);

  // ── 基本資料與核定清單（編輯） ──
  const name = input({ value: grant.name, maxlength: 80 });
  const agency = input({ value: grant.agency, maxlength: 40 });
  const docNo = input({ value: grant.docNo, maxlength: 60, placeholder: '例：科會綜字第…號' });
  const projectNo = input({ value: grant.projectNo, maxlength: 60, placeholder: '例：NSTC 116-2740-H-A88-001' });
  const serialNo = input({ value: grant.serialNo, maxlength: 30 });
  const pi = input({ value: grant.pi, maxlength: 30 });
  const officer = input({ value: grant.officer, maxlength: 60, placeholder: '姓名、電話' });
  const reportType = input({ value: grant.reportType, maxlength: 30, placeholder: '例：期末報告' });
  const applied = moneyInput(grant.appliedAmount || null);
  const approved = moneyInput(grant.approvedAmount);
  const ps = dateInput(grant.periodStart);
  const pe = dateInput(grant.periodEnd);
  const payMode = select(['結案歸墊', '先請撥後結報'], grant.payMode);
  const status = select(['執行中', '已送件', '已結案'], grant.status);
  const note = textarea(grant.note, 3);
  const itemBody = el('tbody');
  /** @type {{code: HTMLInputElement, group: HTMLInputElement, name: HTMLInputElement, applied: ReturnType<typeof moneyInput>, approved: ReturnType<typeof moneyInput>, tr: HTMLElement}[]} */
  let itemRows = [];
  const itemTotal = el('p', { class: 'hint', 'aria-live': 'polite' });
  const updateTotal = () => {
    const sum = itemRows.reduce((s, r) => s + (r.approved.read() ?? 0), 0);
    const target = approved.read() ?? 0;
    itemTotal.textContent = `各項核定金額合計 ${formatNumber(sum)} 元${sum !== target ? `，與核定總額 ${formatNumber(target)} 元不一致` : '，與核定總額一致 ✓'}`;
    itemTotal.className = sum !== target ? 'hint text-danger' : 'hint';
  };
  /** @param {GrantItem} item */
  const addItemRow = (item) => {
    const row = {
      code: input({ value: item.code, maxlength: 10, 'aria-label': '代碼' }),
      group: input({ value: item.group, maxlength: 40, 'aria-label': '大項' }),
      name: input({ value: item.name, maxlength: 40, 'aria-label': '細項' }),
      applied: moneyInput(item.applied || null),
      approved: moneyInput(item.approved || null),
      tr: el('tr')
    };
    const used = ledger.some((e) => e.fund === grant.id && e.grantItem === item.code);
    const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除', disabled: used });
    remove.addEventListener('click', () => {
      itemRows = itemRows.filter((r) => r !== row);
      row.tr.remove();
      updateTotal();
    });
    if (used) {
      row.code.readOnly = true;
    }
    row.approved.input.addEventListener('input', updateTotal);
    replace(row.tr,
      el('td', { 'data-label': '代碼' }, [row.code]), el('td', { 'data-label': '大項' }, [row.group]), el('td', { 'data-label': '細項' }, [row.name]),
      el('td', { 'data-label': '申請金額' }, [row.applied.input]), el('td', { 'data-label': '核定金額' }, [row.approved.input]),
      el('td', { 'data-label': '操作' }, [remove]));
    itemRows.push(row);
    itemBody.append(row.tr);
  };
  for (const item of grant.items) {
    addItemRow(item);
  }
  const addItem = el('button', { type: 'button', class: 'btn', text: '新增項目' });
  addItem.addEventListener('click', () => addItemRow({ code: `X${itemRows.length + 1}`, group: '', name: '', applied: 0, approved: 0 }));
  const addTemplate = el('button', { type: 'button', class: 'btn', text: '補上國科會範本項目' });
  addTemplate.addEventListener('click', () => {
    for (const t of NSTC_TEMPLATE) {
      if (!itemRows.some((r) => r.code.value === t.code)) {
        addItemRow({ ...t, applied: 0, approved: 0 });
      }
    }
  });
  approved.input.addEventListener('input', updateTotal);

  const save = el('button', { type: 'submit', class: 'btn btn-primary', text: '儲存補助案' });
  const editForm = el('form', { class: 'card form', novalidate: true }, [
    el('h2', { text: '基本資料與核定清單' }),
    el('div', { class: 'form-grid' }, [
      field('名稱', name), field('補助機關', agency), field('核定函文號', docNo),
      field('計畫編號', projectNo), field('流水號', serialNo), field('計畫主持人', pi),
      field('補助機關承辦人', officer), field('應繳報告', reportType),
      field('申請總額（元）', applied.input), field('核定總額（元）', approved.input), field('撥款方式', payMode),
      field('補助期間開始', ps.input), field('補助期間結束', pe.input), field('狀態', status, '改成「已送件」後，相關收支會鎖定')
    ]),
    el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards table-inputs' }, [
      el('thead', {}, [el('tr', {}, ['代碼', '大項', '細項', '申請金額', '核定金額', '操作'].map((h) => el('th', { scope: 'col', text: h })))]),
      itemBody
    ])]),
    itemTotal,
    el('div', { class: 'actions' }, [addItem, addTemplate]),
    field('備註', note),
    el('div', { class: 'form-actions' }, [save])
  ]);
  editForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const items = itemRows.map((r) => ({
      code: r.code.value.trim(), group: r.group.value.trim(), name: r.name.value.trim(),
      applied: r.applied.read() ?? 0, approved: r.approved.read() ?? 0
    }));
    const codes = items.map((i) => i.code);
    const amt = approved.read();
    const start = ps.read();
    const end = pe.read();
    if (!name.value.trim() || typeof amt !== 'number' || !start || !end || end < start) {
      toast('請填寫名稱、核定總額與正確的補助期間。', 'error');
      return;
    }
    if (items.some((i) => !i.code || !i.name || Number.isNaN(i.approved)) || new Set(codes).size !== codes.length) {
      toast('補助項目的代碼與細項不能空白，代碼不能重複。', 'error');
      return;
    }
    const next = {
      ...grant, name: name.value.trim(), agency: agency.value.trim(), docNo: docNo.value.trim(),
      projectNo: projectNo.value.trim(), serialNo: serialNo.value.trim(), pi: pi.value.trim(), officer: officer.value.trim(), reportType: reportType.value.trim(),
      appliedAmount: applied.read() ?? 0, approvedAmount: amt, periodStart: start, periodEnd: end,
      payMode: /** @type {'結案歸墊'|'先請撥後結報'} */ (payMode.value), status: /** @type {'執行中'|'已送件'|'已結案'} */ (status.value),
      items, note: note.value.trim()
    };
    const statusChanged = next.status !== grant.status;
    const go = () => saveGrant(next, { action: statusChanged ? `狀態改為${next.status}` : '修改' })
      .then(() => {
        toast('已儲存。');
        window.location.reload();
      })
      .catch((error) => toast(error instanceof ConflictError ? error.message : `儲存失敗：${error?.message ?? error}`, 'error'));
    if (statusChanged && next.status !== '執行中') {
      void confirmDialog(`狀態改成「${next.status}」後，這個補助案的所有收支會鎖定，之後要修改必須填寫解鎖原因。確定嗎？`, { okText: '確定' }).then((ok) => {
        if (ok) {
          void go();
        }
      });
    } else {
      void go();
    }
  });

  main.append(
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: url('html/grants.html'), text: '← 補助案' })]),
    el('div', { class: 'section-head' }, [el('h1', { text: grant.name }), statusBadge(grant.status)]),
    el('p', { class: 'hint', text: [grant.agency, grant.projectNo, grant.pi ? `主持人 ${grant.pi}` : '', `${toRoc(grant.periodStart)}～${toRoc(grant.periodEnd)}`, grant.payMode, grant.docNo, grant.officer ? `承辦 ${grant.officer}` : ''].filter(Boolean).join('｜') }),
    execSection, workSection, checklistSection, reportSection, docsSection, relatedSection, editForm
  );
  updateTotal();
});

/**
 * 統計卡。
 * @param {string} label
 * @param {number} value
 * @param {string} [kind]
 * @returns {HTMLElement}
 */
function stat(label, value, kind = '') {
  return el('div', { class: `stat ${kind}` }, [el('span', { class: 'stat-value', text: formatNumber(value) }), el('span', { class: 'stat-label', text: label })]);
}
