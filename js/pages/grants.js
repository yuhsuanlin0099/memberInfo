/**
 * 補助案列表與新增。
 */
import { startPage, url } from '../app.js';
import { grantStatus, dueText, NSTC_TEMPLATE, GRANT_CHECKLIST } from '../finance.js';
import { saveGrant, newId } from '../store.js';
import { NSTC_INDICATORS } from '../grantwork.js';
import { todayIso, toRoc, rocYearRange } from '../dates.js';
import { currentRocYear } from '../logic.js';
import { el, $, td, statusBadge, formatNumber, toast } from '../ui.js';
import { field, input, select, dateInput, moneyInput } from '../forms.js';

startPage('grants', ({ ledger, grants }) => {
  const today = todayIso();
  const rows = grants.map((g) => {
    const st = grantStatus(g, ledger);
    const rate = g.approvedAmount > 0 ? Math.round((Math.min(st.spent, g.approvedAmount) / g.approvedAmount) * 100) : 0;
    return el('tr', {}, [
      td('補助案', el('a', { href: url(`html/grant.html?id=${encodeURIComponent(g.id)}`), text: g.name })),
      td('期間', `${toRoc(g.periodStart)}～${toRoc(g.periodEnd)}`),
      td('核定', formatNumber(g.approvedAmount), 'num'),
      td('已支用', formatNumber(st.spent), 'num'),
      td('執行率', `${rate}%`, 'num'),
      td('已撥款', formatNumber(st.disbursed), 'num'),
      td('結報期限', `${toRoc(st.reportDue)}（${dueText(st.reportDue, today)}）`),
      td('狀態', statusBadge(g.status))
    ]);
  });

  const y = currentRocYear() + 1;
  const [start, end] = rocYearRange(y);
  const name = input({ value: `${y} 年度國科會補助全國性學術團體辦理學術推廣業務`, maxlength: 80 });
  const agency = input({ value: '國家科學及技術委員會', maxlength: 40 });
  const approved = moneyInput(null);
  const periodStart = dateInput(start);
  const periodEnd = dateInput(end);
  const payMode = select(['結案歸墊', '先請撥後結報'], '結案歸墊');
  const useTemplate = /** @type {HTMLInputElement} */ (input({ type: 'checkbox', class: 'checkbox', checked: true }));
  const create = el('button', { type: 'submit', class: 'btn btn-primary', text: '建立補助案' });
  const form = el('form', { class: 'card form', novalidate: true }, [
    el('h2', { text: '新增補助案' }),
    el('div', { class: 'form-grid' }, [
      field('名稱', name), field('補助機關', agency), field('核定總額（元）', approved.input),
      field('補助期間開始', periodStart.input), field('補助期間結束', periodEnd.input), field('撥款方式', payMode)
    ]),
    el('label', { class: 'field field-check' }, [useTemplate, el('span', { text: '套用國科會學術推廣業務的補助項目（金額之後再填）' })]),
    el('div', { class: 'form-actions' }, [create])
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const amt = approved.read();
    const ps = periodStart.read();
    const pe = periodEnd.read();
    if (!name.value.trim() || typeof amt !== 'number' || !ps || !pe || pe < ps) {
      toast('請填寫名稱、核定總額與正確的補助期間。', 'error');
      return;
    }
    create.setAttribute('disabled', '');
    const grant = {
      id: newId('G'), name: name.value.trim(), agency: agency.value.trim(), docNo: '', approvedAmount: amt, appliedAmount: 0,
      periodStart: ps, periodEnd: pe, payMode: /** @type {'結案歸墊'|'先請撥後結報'} */ (payMode.value),
      items: useTemplate.checked ? NSTC_TEMPLATE.map((t) => ({ ...t, applied: 0, approved: 0 })) : [],
      projectNo: '', serialNo: '', pi: '', officer: '', reportType: '', checklist: GRANT_CHECKLIST.map((c) => ({ ...c, doneAt: '' })),
      status: /** @type {const} */ ('執行中'), note: '',
      activities: [], indicators: useTemplate.checked ? NSTC_INDICATORS.map((i) => ({ ...i })) : [],
      report: { situation: '', performance: '', difficulty: '', suggestion: '' }, rev: 0
    };
    saveGrant(grant, { isNew: true })
      .then((saved) => window.location.assign(url(`html/grant.html?id=${encodeURIComponent(saved.id)}`)))
      .catch((error) => {
        create.removeAttribute('disabled');
        toast(`建立失敗：${error?.message ?? error}`, 'error');
      });
  });

  $('#main').append(
    el('div', { class: 'section-head' }, [el('h1', { text: '補助案' }), el('div', { class: 'actions no-print' }, [
      el('a', { class: 'btn', href: url('html/subsidies.html'), text: '學會對外補助（受補助單位）' }),
      el('a', { class: 'btn', href: url('html/docs.html?category=' + encodeURIComponent('國科會補助案')), text: '補助案文件' })
    ])]),
    rows.length
      ? el('div', { class: 'table-wrap' }, [el('table', { class: 'table table-cards' }, [
        el('thead', {}, [el('tr', {}, ['補助案', '期間', '核定', '已支用', '執行率', '已撥款', '結報期限', '狀態'].map((h) => el('th', { scope: 'col', text: h })))]),
        el('tbody', {}, rows)
      ])])
      : el('p', { class: 'hint', text: '還沒有補助案。' }),
    el('div', { class: 'spacer' }),
    form
  );
});
