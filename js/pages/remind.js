/**
 * 會費催繳：依對象分群、套用訊息範本、一鍵複製、記錄提醒、看成效。
 */
import { startPage, url } from '../app.js';
import { ORG_NAME } from '../firebase-config.js';
import { currentRocYear, lastPaidYear, compareMembers } from '../logic.js';
import { REMIND_GROUPS, DEFAULT_TEMPLATES, TEMPLATE_LABELS, remindGroup, renderTemplate, remindStats } from '../remind.js';
import { saveMember, saveSettings } from '../store.js';
import { downloadXlsx } from '../export.js';
import { formatTimestamp } from '../dates.js';
import { el, $, toast, replace, append } from '../ui.js';
import { field, select, textarea } from '../forms.js';

/** @typedef {import('../logic.js').Member} Member */

const CHANNELS = Object.freeze(['Email', 'LINE', '理監事私下', '電話', '其他']);

startPage('lists', ({ members, settings }) => {
  const main = $('#main');
  const year = currentRocYear();
  const ctx = { org: ORG_NAME, giroAccount: settings.giroAccount, giroName: settings.giroName, fees: settings.fees };
  const groupSelect = select(REMIND_GROUPS.map((g) => ({ value: g.id, label: g.label })), 'due');
  const templateSelect = select(Object.entries(TEMPLATE_LABELS).map(([v, l]) => ({ value: v, label: l })), 'notice');
  const templateText = textarea('', 7);
  const channel = select([...CHANNELS], 'Email');
  const listBox = el('div');
  const countText = el('p', { class: 'result-count', 'aria-live': 'polite' });
  const statsBox = el('div');

  const loadTemplate = () => {
    const key = templateSelect.value;
    templateText.value = settings.remindTemplates[key] || DEFAULT_TEMPLATES[/** @type {keyof typeof DEFAULT_TEMPLATES} */ (key)];
  };
  groupSelect.addEventListener('input', () => {
    templateSelect.value = REMIND_GROUPS.find((g) => g.id === groupSelect.value)?.template ?? 'notice';
    loadTemplate();
    render();
  });
  templateSelect.addEventListener('input', () => {
    loadTemplate();
    render();
  });
  templateText.addEventListener('input', () => render());

  const saveTemplate = el('button', { type: 'button', class: 'btn btn-small', text: '儲存這個範本' });
  saveTemplate.addEventListener('click', () => {
    const next = { ...settings, remindTemplates: { ...settings.remindTemplates, [templateSelect.value]: templateText.value } };
    saveSettings(next, '催繳範本').then(() => {
      Object.assign(settings, next);
      toast('已儲存範本。');
    }).catch((error) => toast(`儲存失敗：${error?.message ?? error}`, 'error'));
  });
  const resetTemplate = el('button', { type: 'button', class: 'btn btn-small', text: '恢復預設' });
  resetTemplate.addEventListener('click', () => {
    templateText.value = DEFAULT_TEMPLATES[/** @type {keyof typeof DEFAULT_TEMPLATES} */ (templateSelect.value)];
    render();
  });

  /** @returns {Member[]} */
  const targets = () => members.filter((m) => remindGroup(m, year) === groupSelect.value).sort(compareMembers);

  const renderStats = () => {
    const st = remindStats(members, year);
    replace(statsBox,
      el('p', { text: `${year} 年已提醒 ${st.reminded} 人，其中 ${st.paidAfter} 人之後繳費（${st.reminded ? Math.round(st.paidAfter / st.reminded * 100) : 0}%）。` }),
      Object.keys(st.byChannel).length ? el('ul', { class: 'plain-list' }, Object.entries(st.byChannel).map(([ch, c]) => el('li', { text: `${ch}：提醒 ${c.reminded} 人、繳費 ${c.paidAfter} 人` }))) : null);
  };

  const render = () => {
    const list = targets();
    countText.textContent = `共 ${list.length} 人`;
    replace(listBox, ...list.map((m) => {
      const message = renderTemplate(templateText.value, m, year, ctx);
      const last = (m.reminders ?? []).filter((r) => r.year === year).at(-1);
      const copy = el('button', { type: 'button', class: 'btn btn-small', text: '複製訊息' });
      copy.addEventListener('click', () => {
        navigator.clipboard.writeText(message).then(() => toast(`已複製給 ${m.name} 的訊息。`)).catch(() => toast('無法複製。', 'error'));
      });
      const mark = el('button', { type: 'button', class: 'btn btn-small', text: `標記已用 ${channel.value} 提醒` });
      mark.addEventListener('click', () => {
        const next = { ...m, reminders: [...(m.reminders ?? []), { at: new Date().toISOString(), year, channel: channel.value, template: templateSelect.value }].slice(-50) };
        saveMember(next, { reason: `催繳：${channel.value}` }).then((saved) => {
          Object.assign(m, saved);
          toast(`已記錄：${m.name}`);
          render();
          renderStats();
        }).catch((error) => toast(`記錄失敗：${error?.message ?? error}`, 'error'));
      });
      return el('article', { class: 'remind-item' }, [
        el('div', { class: 'section-head' }, [
          el('a', { href: url(`html/member.html?id=${encodeURIComponent(m.key)}`), text: `${m.name}（${m.memberNo || m.key}）` }),
          el('span', { class: 'hint', text: `${m.category}｜上次繳到 ${lastPaidYear(m) ?? '—'} 年${last ? `｜${formatTimestamp(last.at).slice(0, 9)} 已用 ${last.channel} 提醒` : ''}` })
        ]),
        el('pre', { class: 'remind-message', text: message }),
        el('div', { class: 'actions' }, [copy, mark])
      ]);
    }));
  };
  channel.addEventListener('input', render);

  const exportButton = el('button', { type: 'button', class: 'btn', text: '匯出名單（Excel）' });
  exportButton.addEventListener('click', () => {
    downloadXlsx(`催繳名單_${year}年_${groupSelect.value}`, [{
      name: '催繳名單',
      rows: [['系統編號', '會員編號', '姓名', '類別', '上次繳費年度', '今年提醒次數', '訊息'],
        ...targets().map((m) => [m.key, m.memberNo, m.name, m.category, lastPaidYear(m) ?? '', (m.reminders ?? []).filter((r) => r.year === year).length, renderTemplate(templateText.value, m, year, ctx)])]
    }]);
  });

  append(main,
    el('p', { class: 'breadcrumb' }, [el('a', { href: url('html/lists.html'), text: '← 名單查詢' })]),
    el('h1', { text: `${year} 年會費催繳` }),
    settings.giroAccount ? null : el('div', { class: 'notice notice-warn' }, [el('span', { text: '還沒設定劃撥帳號，訊息裡會顯示「（劃撥帳號）」。' }), el('a', { href: url('html/settings.html#receipt-settings'), text: '前往設定' })]),
    el('section', { class: 'card' }, [
      el('h2', { text: '建議做法' }),
      el('ul', { class: 'plain-list' }, [
        '先催「待續繳」：去年有繳的人最可能繳。停繳的人一年發一次「歡迎回來」就好。',
        '節奏：年初通知 → 一個月後提醒 → 會員大會或活動報名前最後提醒，一年最多三次。',
        '用個人稱呼、寫清楚狀態和繳費方式；需要收據核銷的人可以開電子收據。',
        '收到款項當天回覆並寄收據；年底看下方成效，比較哪個管道最有效。'
      ].map((t) => el('li', { text: t })))
    ]),
    el('section', { class: 'card' }, [
      el('div', { class: 'form-grid' }, [field('對象', groupSelect), field('範本', templateSelect), field('提醒管道', channel)]),
      field('訊息範本（可修改）', templateText),
      el('p', { class: 'hint', text: '可用代號：{姓名} {年度} {上次繳費} {金額} {劃撥帳號} {戶名} {學會}' }),
      el('div', { class: 'actions' }, [saveTemplate, resetTemplate, exportButton])
    ]),
    el('section', { class: 'card' }, [el('h2', { text: '催繳成效' }), statsBox]),
    el('section', { class: 'card' }, [countText, listBox])
  );
  loadTemplate();
  render();
  renderStats();
});
