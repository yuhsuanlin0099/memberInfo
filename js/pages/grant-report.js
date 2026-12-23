/**
 * 補助案期末（成果）報告草稿：依國科會要求的四部分（辦理情形、績效評估、遭遇困難問題、未來建議），
 * 由活動紀錄、績效指標、經費執行自動整理。可修改後儲存、逐段複製貼到國科會網站、下載 Word。
 */
import { startPage, url } from '../app.js';
import { ORG_NAME } from '../firebase-config.js';
import { saveGrant } from '../store.js';
import { finalReportDraft, finalReportDoc, overdueRecords } from '../grantwork.js';
import { download } from '../export.js';
import { todayIso, toRoc } from '../dates.js';
import { el, $, toast, queryParam, formatNumber, append } from '../ui.js';

/** @type {readonly {key: 'situation'|'performance'|'difficulty'|'suggestion', title: string, hint: string}[]} */
const PARTS = Object.freeze([
  { key: 'situation', title: '一、辦理情形', hint: '由每筆活動紀錄的「辦理情形」、人數、講者整理。' },
  { key: 'performance', title: '二、績效評估', hint: '由績效指標達成情形、經費執行率、活動「成效」整理。' },
  { key: 'difficulty', title: '三、遭遇困難問題', hint: '由活動紀錄的「遭遇困難」整理。' },
  { key: 'suggestion', title: '四、未來政策或計畫相關建議', hint: '這段需要你自己寫。' }
]);

startPage('grants', ({ grants, ledger }) => {
  const main = $('#main');
  const grant = grants.find((g) => g.id === queryParam('id'));
  if (!grant) {
    main.append(el('h1', { text: '找不到補助案' }), el('a', { href: url('html/grants.html'), text: '回補助案列表' }));
    return;
  }
  const draft = finalReportDraft(grant, ledger);
  const back = url(`html/grant.html?id=${encodeURIComponent(grant.id)}`);
  const late = overdueRecords(grant.activities, todayIso());

  /** @type {Record<string, HTMLTextAreaElement>} */
  const boxes = {};
  const sections = PARTS.map((p) => {
    const box = /** @type {HTMLTextAreaElement} */ (el('textarea', { class: 'input report-text', rows: '10', 'aria-label': p.title }));
    box.value = draft[p.key];
    boxes[p.key] = box;
    const copy = el('button', { type: 'button', class: 'btn btn-small', text: '複製這段' });
    copy.addEventListener('click', () => {
      navigator.clipboard.writeText(box.value).then(() => toast('已複製，可以貼到國科會網站。'))
        .catch(() => {
          box.select();
          toast('請手動複製（已選取）。', 'error');
        });
    });
    const reset = el('button', { type: 'button', class: 'btn btn-small', text: '改回自動產生' });
    reset.addEventListener('click', () => {
      box.value = draft.auto[p.key];
    });
    return el('section', { class: 'card' }, [
      el('div', { class: 'section-head' }, [el('h2', { text: p.title }), el('div', { class: 'actions no-print' }, [copy, reset])]),
      el('p', { class: 'hint', text: `${p.hint}${grant.report[p.key]?.trim() ? '（目前是你修改過的版本）' : ''}` }),
      box
    ]);
  });

  const indicatorTable = el('table', { class: 'table' }, [
    el('thead', {}, [el('tr', {}, ['執行指標', '目標', '實際', '達成率'].map((h) => el('th', { scope: 'col', text: h })))]),
    el('tbody', {}, draft.indicatorRows.map((r) => el('tr', {}, [el('td', { text: r.name }), el('td', { class: 'num', text: r.target }), el('td', { class: 'num', text: r.actual }), el('td', { class: 'num', text: r.rate })])))
  ]);
  const budgetTable = el('table', { class: 'table' }, [
    el('thead', {}, [el('tr', {}, ['補助項目', '核定', '實際支用', '執行率'].map((h) => el('th', { scope: 'col', text: h })))]),
    el('tbody', {}, draft.budgetRows.map((r) => el('tr', {}, [el('td', { text: r.name }), el('td', { class: 'num', text: formatNumber(r.approved) }), el('td', { class: 'num', text: formatNumber(r.spent) }), el('td', { class: 'num', text: r.rate })])))
  ]);

  const save = el('button', { type: 'button', class: 'btn btn-primary', text: '儲存修改' });
  save.addEventListener('click', async () => {
    /** @type {import('../grantwork.js').ReportText} */
    const report = { situation: '', performance: '', difficulty: '', suggestion: '' };
    for (const p of PARTS) {
      const v = boxes[p.key].value.trim();
      // 和自動產生的一樣就不存，之後活動紀錄更新時才會跟著變
      report[p.key] = v === draft.auto[p.key].trim() ? '' : v;
    }
    save.setAttribute('disabled', '');
    try {
      await saveGrant({ ...grant, report }, { action: '修改期末報告草稿' });
      toast('已儲存。');
    } catch (error) {
      toast(`儲存失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
    } finally {
      save.removeAttribute('disabled');
    }
  });
  const word = el('button', { type: 'button', class: 'btn', text: '下載 Word' });
  word.addEventListener('click', () => {
    const current = { ...draft };
    for (const p of PARTS) {
      current[p.key] = boxes[p.key].value;
    }
    download(`${grant.name}_期末報告草稿_${toRoc(todayIso()).replace(/\//gu, '')}.doc`, finalReportDoc(grant, current, ORG_NAME), 'application/msword');
  });

  append(main,
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: back, text: `← ${grant.name}` })]),
    el('h1', { text: '期末（成果）報告草稿' }),
    el('p', { class: 'hint', text: `計畫期滿後 2 個月內到國科會網站線上繳交（${toRoc(grant.periodEnd)} 期滿）。內容依補助合約：辦理情形、績效評估、遭遇困難問題及未來政策或計畫相關建議。` }),
    late.length ? el('p', { class: 'notice', text: `還有 ${late.length} 場活動的紀錄沒填完：${late.map((a) => a.name).join('、')}。` }) : null,
    el('div', { class: 'actions no-print' }, [save, word]),
    ...sections,
    el('section', { class: 'card' }, [el('h2', { text: '績效指標達成情形' }), el('div', { class: 'table-wrap' }, [indicatorTable])]),
    el('section', { class: 'card' }, [el('h2', { text: '經費執行情形' }), el('div', { class: 'table-wrap' }, [budgetTable])])
  );
});
