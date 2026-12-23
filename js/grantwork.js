/**
 * 補助案的「邊做邊寫」：活動紀錄、績效指標、期末報告草稿；學會對外補助（受補助單位）管理；文件櫃。
 * 只做計算與產生文字，不碰畫面與資料庫。
 */
import { grantStatus, REFUND_ITEM, toChineseAmount } from './finance.js';
import { isValidIso, rocYearOf, addMonths } from './dates.js';

/** @typedef {import('./finance.js').Grant} Grant */
/** @typedef {import('./finance.js').Entry} Entry */

/** 活動類型。 */
export const ACTIVITY_TYPES = Object.freeze(['講座', '工作坊', '論壇', '研討會', '期刊徵件', '成果發表', '其他']);

/** 指標的計算方式。 */
export const MEASURES = Object.freeze([
  { value: 'count', label: '場次（每筆活動算 1）' },
  { value: 'experts', label: '邀請專家學者人數' },
  { value: 'foreign', label: '國外學者人數' },
  { value: 'participants', label: '參與總人數' },
  { value: 'quantity', label: '數量（篇、件，填在活動的「數量」）' }
]);

/** 計畫書表 4 的年度執行指標（國科會 116～117 年計畫）。 */
export const NSTC_INDICATORS = Object.freeze([
  { key: 'K1', name: '創作研究系列講座與研究交流', target: 1, unit: '場', measure: 'count' },
  { key: 'K2', name: '研究工作坊、論文工作營及專家交流', target: 1, unit: '場', measure: 'count' },
  { key: 'K3', name: '跨域論壇、研討會', target: 2, unit: '場', measure: 'count' },
  { key: 'K4', name: '邀請國內外專家學者', target: 2, unit: '位', measure: 'experts' },
  { key: 'K5', name: '期刊徵件', target: 4, unit: '篇', measure: 'quantity' }
]);

/**
 * @typedef {Object} Photo
 * @property {string} driveId
 * @property {string} name
 * @property {string} thumb 縮圖（data URL）
 * @property {string} caption
 */

/**
 * @typedef {Object} LinkFile
 * @property {string} title
 * @property {string} url
 */

/**
 * @typedef {Object} Activity 補助案的一場活動
 * @property {string} id
 * @property {string} name
 * @property {string} date 開始日（ISO）
 * @property {string} endDate 結束日（可空白）
 * @property {string} place
 * @property {string} type
 * @property {string[]} indicators 對應的指標 key
 * @property {{total: number, domestic: number, foreign: number, students: number, members: number}} people 參與人數
 * @property {number} experts 邀請專家學者（講者）人數
 * @property {number} quantity 數量（論文篇數、作品件數）
 * @property {string} speakers 講者（姓名、單位；公開資料）
 * @property {string} project 對應收支的「專案／活動」名稱，用來連結支出
 * @property {string} summary 辦理情形
 * @property {string} effect 成效
 * @property {string} difficulty 遭遇困難
 * @property {Photo[]} photos
 * @property {LinkFile[]} files 議程、海報、成果網頁等連結
 * @property {boolean} done 紀錄已填完
 */

/**
 * @typedef {Object} Indicator
 * @property {string} key
 * @property {string} name
 * @property {number} target
 * @property {string} unit
 * @property {string} measure
 */

/**
 * @typedef {Object} ReportText 期末報告手動修改的文字（空白用自動產生）
 * @property {string} situation 辦理情形
 * @property {string} performance 績效評估
 * @property {string} difficulty 遭遇困難問題
 * @property {string} suggestion 未來政策或計畫相關建議
 */

/**
 * 空白活動。
 * @param {string} id
 * @returns {Activity}
 */
export function blankActivity(id) {
  return {
    id, name: '', date: '', endDate: '', place: '', type: '講座', indicators: [],
    people: { total: 0, domestic: 0, foreign: 0, students: 0, members: 0 },
    experts: 0, quantity: 0, speakers: '', project: '', summary: '', effect: '', difficulty: '', photos: [], files: [], done: false
  };
}

/**
 * 補齊活動欄位（舊資料或手動匯入的資料）。
 * @param {Record<string, any>} a
 * @returns {Activity}
 */
export function normalizeActivity(a) {
  const base = blankActivity(String(a.id ?? ''));
  const n = (/** @type {unknown} */ v) => (Number.isInteger(v) && /** @type {number} */ (v) >= 0 ? /** @type {number} */ (v) : 0);
  const s = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : '');
  return {
    ...base,
    name: s(a.name), date: s(a.date), endDate: s(a.endDate), place: s(a.place),
    type: ACTIVITY_TYPES.includes(a.type) ? a.type : '其他',
    indicators: Array.isArray(a.indicators) ? a.indicators.filter((x) => typeof x === 'string') : [],
    people: {
      total: n(a.people?.total), domestic: n(a.people?.domestic), foreign: n(a.people?.foreign),
      students: n(a.people?.students), members: n(a.people?.members)
    },
    experts: n(a.experts), quantity: n(a.quantity), speakers: s(a.speakers), project: s(a.project),
    summary: s(a.summary), effect: s(a.effect), difficulty: s(a.difficulty),
    photos: Array.isArray(a.photos)
      ? a.photos.map((/** @type {Record<string, any>} */ p) => ({ driveId: s(p.driveId), name: s(p.name), thumb: s(p.thumb), caption: s(p.caption) }))
      : [],
    files: Array.isArray(a.files) ? a.files.map((/** @type {Record<string, any>} */ f) => ({ title: s(f.title), url: s(f.url) })).filter((f) => f.url) : [],
    done: a.done === true
  };
}

/**
 * 補齊指標。
 * @param {Record<string, any>} i
 * @returns {Indicator}
 */
export function normalizeIndicator(i) {
  return {
    key: typeof i.key === 'string' ? i.key : '',
    name: typeof i.name === 'string' ? i.name : '',
    target: Number.isInteger(i.target) && i.target >= 0 ? i.target : 0,
    unit: typeof i.unit === 'string' ? i.unit : '',
    measure: MEASURES.some((m) => m.value === i.measure) ? i.measure : 'count'
  };
}

/**
 * 活動對某指標貢獻多少。
 * @param {Activity} a
 * @param {string} measure
 * @returns {number}
 */
export function activityValue(a, measure) {
  switch (measure) {
    case 'experts': return a.experts;
    case 'foreign': return a.people.foreign;
    case 'participants': return a.people.total;
    case 'quantity': return a.quantity;
    default: return 1;
  }
}

/**
 * 指標達成情形。
 * @param {readonly Indicator[]} indicators
 * @param {readonly Activity[]} activities
 * @returns {{indicator: Indicator, actual: number, rate: number, activities: Activity[]}[]}
 */
export function indicatorProgress(indicators, activities) {
  return indicators.map((indicator) => {
    const list = activities.filter((a) => a.indicators.includes(indicator.key));
    const actual = list.reduce((s, a) => s + activityValue(a, indicator.measure), 0);
    return { indicator, actual, rate: indicator.target > 0 ? actual / indicator.target : 0, activities: list };
  });
}

/**
 * 還沒填完的活動紀錄（活動結束超過 7 天）。
 * @param {readonly Activity[]} activities
 * @param {string} todayIso
 * @returns {Activity[]}
 */
export function overdueRecords(activities, todayIso) {
  return activities.filter((a) => !a.done && isValidIso(a.date) && addDaysIso(a.endDate || a.date, 7) < todayIso);
}

/**
 * ISO 日期加天數。
 * @param {string} iso
 * @param {number} days
 * @returns {string}
 */
function addDaysIso(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * 千分位。
 * @param {number} n
 * @returns {string}
 */
const money = (n) => n.toLocaleString('en-US');

/**
 * 民國日期（116/3/5）。
 * @param {string} iso
 * @returns {string}
 */
function rocShort(iso) {
  if (!isValidIso(iso)) {
    return '';
  }
  const [y, m, d] = iso.split('-').map(Number);
  return `${y - 1911}/${m}/${d}`;
}

/**
 * 活動日期文字。
 * @param {Activity} a
 * @returns {string}
 */
export function activityDateText(a) {
  return a.endDate && a.endDate !== a.date ? `${rocShort(a.date)}～${rocShort(a.endDate)}` : rocShort(a.date);
}

/**
 * 期末報告草稿（國科會要求：辦理情形、績效評估、遭遇困難問題、未來政策或計畫相關建議）。
 * 手動修改過的段落優先。
 * @param {Grant & {activities: Activity[], indicators: Indicator[], report: ReportText}} grant
 * @param {readonly Entry[]} ledger
 * @returns {{situation: string, performance: string, difficulty: string, suggestion: string, auto: ReportText, indicatorRows: {name: string, target: string, actual: string, rate: string}[], budgetRows: {name: string, approved: number, spent: number, rate: string}[]}}
 */
export function finalReportDraft(grant, ledger) {
  const acts = [...grant.activities].sort((a, b) => a.date.localeCompare(b.date));
  const progress = indicatorProgress(grant.indicators, acts);
  const status = grantStatus(grant, ledger);
  const totalPeople = acts.reduce((s, a) => s + a.people.total, 0);
  const foreign = acts.reduce((s, a) => s + a.people.foreign, 0);
  const experts = acts.reduce((s, a) => s + a.experts, 0);

  const situation = acts.length === 0
    ? '（尚無活動紀錄。請在補助案頁面新增活動紀錄。）'
    : [
      `本計畫於 ${rocShort(grant.periodStart)} 至 ${rocShort(grant.periodEnd)} 執行期間，共辦理 ${acts.length} 場活動，參與總人次 ${money(totalPeople)} 人次，邀請專家學者 ${experts} 位${foreign ? `（含國外學者 ${foreign} 人次）` : ''}。各項活動辦理情形如下：`,
      ...acts.map((a, i) => {
        const head = `${i + 1}. ${a.name}（${activityDateText(a)}${a.place ? `，${a.place}` : ''}；${a.type}）`;
        const ppl = a.people.total ? `參與 ${a.people.total} 人${a.people.foreign ? `，其中國外學者 ${a.people.foreign} 人` : ''}${a.people.students ? `、學生 ${a.people.students} 人` : ''}。` : '';
        return `${head}\n${[a.summary.trim() || '（辦理情形尚未填寫）', ppl, a.speakers ? `講者：${a.speakers}。` : ''].filter(Boolean).join('')}`;
      })
    ].join('\n');

  const met = progress.filter((p) => p.indicator.target > 0 && p.actual >= p.indicator.target);
  const short = progress.filter((p) => p.indicator.target > 0 && p.actual < p.indicator.target);
  const spentRate = grant.approvedAmount > 0 ? Math.round((Math.min(status.spent, grant.approvedAmount) / grant.approvedAmount) * 100) : 0;
  const effects = acts.map((a) => a.effect.trim()).filter(Boolean);
  const performance = [
    progress.length
      ? `本計畫訂定 ${progress.length} 項執行指標，已達成 ${met.length} 項${short.length ? `，未達成 ${short.length} 項（${short.map((p) => `${p.indicator.name} ${p.actual}／${p.indicator.target} ${p.indicator.unit}`).join('、')}）` : ''}。`
      : '',
    `核定經費新臺幣 ${money(grant.approvedAmount)} 元，實際支用 ${money(status.spent)} 元，經費執行率 ${spentRate}%。`,
    ...effects
  ].filter(Boolean).join('\n');

  const difficulties = acts.map((a) => a.difficulty.trim()).filter(Boolean);
  const difficulty = difficulties.length ? difficulties.map((d, i) => `${i + 1}. ${d}`).join('\n') : '本計畫執行順利，無重大困難。';
  const suggestion = '（請填寫：對國科會補助制度或後續計畫的建議，例如延續辦理方向、經費項目調整需求。）';

  /** @type {ReportText} */
  const auto = { situation, performance, difficulty, suggestion };
  const pick = (/** @type {keyof ReportText} */ k) => (grant.report[k]?.trim() ? grant.report[k] : auto[k]);
  return {
    situation: pick('situation'), performance: pick('performance'), difficulty: pick('difficulty'), suggestion: pick('suggestion'), auto,
    indicatorRows: progress.map((p) => ({
      name: p.indicator.name, target: `${p.indicator.target} ${p.indicator.unit}`, actual: `${p.actual} ${p.indicator.unit}`,
      rate: p.indicator.target ? `${Math.round(p.rate * 100)}%` : '—'
    })),
    budgetRows: status.items.map((i) => ({
      name: `${i.item.group}｜${i.item.name}`, approved: i.item.approved, spent: i.spent,
      rate: i.item.approved ? `${Math.round(i.rate * 100)}%` : '—'
    }))
  };
}

/**
 * 某段期間內補助案的支出（半年結報用）。
 * @param {Grant} grant
 * @param {readonly Entry[]} ledger
 * @param {string} fromIso
 * @param {string} toIso
 * @returns {Entry[]}
 */
export function grantExpensesBetween(grant, ledger, fromIso, toIso) {
  return ledger.filter((e) => e.status !== 'void' && e.fund === grant.id && e.kind === 'expense' && e.grantItem !== REFUND_ITEM
    && (!fromIso || e.date >= fromIso) && (!toIso || e.date <= toIso));
}

// ── 學會對外補助（受補助單位） ──

/** 對外補助類別（對應預算科目）。 */
export const SUBSIDY_CATEGORIES = Object.freeze(['亞洲基礎造形論壇', '學術交流相關活動', '其他']);

/**
 * @typedef {Object} Subsidy 學會補助其他單位的活動
 * @property {string} id
 * @property {number} year 民國年度
 * @property {string} category
 * @property {string} unit 受補助單位
 * @property {string} activity 活動名稱
 * @property {string} activityDate 活動日期（ISO，結束日）
 * @property {number} amount 核定金額
 * @property {string} meeting 核定會議（第幾屆第幾次理監事會）
 * @property {string} meetingDate
 * @property {string} contact 聯絡人（受補助單位承辦人，公務聯絡）
 * @property {string} email
 * @property {string} entryId 撥款的支出
 * @property {string} reportDue 結案報告期限
 * @property {string} reportReceivedOn 收到結案報告日
 * @property {string} voucherReceivedOn 收到領據正本日
 * @property {LinkFile[]} files
 * @property {string} note
 */

/** 結案報告期限：活動結束後幾個月。 */
export const SUBSIDY_REPORT_MONTHS = 2;

/**
 * 補齊對外補助欄位。
 * @param {Record<string, any>} d
 * @returns {Subsidy}
 */
export function normalizeSubsidy(d) {
  const s = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : '');
  return {
    id: s(d.id), year: Number.isInteger(d.year) ? d.year : 0, category: SUBSIDY_CATEGORIES.includes(d.category) ? d.category : '其他',
    unit: s(d.unit), activity: s(d.activity), activityDate: s(d.activityDate), amount: Number.isInteger(d.amount) ? d.amount : 0,
    meeting: s(d.meeting), meetingDate: s(d.meetingDate), contact: s(d.contact), email: s(d.email), entryId: s(d.entryId),
    reportDue: s(d.reportDue), reportReceivedOn: s(d.reportReceivedOn), voucherReceivedOn: s(d.voucherReceivedOn),
    files: Array.isArray(d.files) ? d.files.map((/** @type {Record<string, any>} */ f) => ({ title: s(f.title), url: s(f.url) })).filter((f) => f.url) : [],
    note: s(d.note)
  };
}

/**
 * 結案報告期限：有填就用，沒填就活動日加兩個月。
 * @param {Subsidy} s
 * @returns {string}
 */
export function subsidyDue(s) {
  if (isValidIso(s.reportDue)) {
    return s.reportDue;
  }
  return isValidIso(s.activityDate) ? addMonths(s.activityDate, SUBSIDY_REPORT_MONTHS) : '';
}

/**
 * 對外補助的狀態。
 * @param {Subsidy} s
 * @param {string} todayIso
 * @returns {'已結案'|'待收領據'|'逾期未交'|'待交報告'|'待撥款'|'已核定'}
 */
export function subsidyStatus(s, todayIso) {
  if (s.reportReceivedOn && s.voucherReceivedOn) {
    return '已結案';
  }
  if (s.reportReceivedOn) {
    return '待收領據';
  }
  const due = subsidyDue(s);
  if (due && due < todayIso && !s.reportReceivedOn) {
    return '逾期未交';
  }
  if (s.activityDate && s.activityDate <= todayIso) {
    return s.entryId ? '待交報告' : '待撥款';
  }
  return s.entryId ? '待交報告' : '已核定';
}

/**
 * 跳脫 HTML。
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return text.replace(/[&<>"']/gu, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

const WORD_STYLE = 'body{font-family:"標楷體","DFKai-SB",serif;font-size:12pt;line-height:1.6}'
  + 'h1{font-size:16pt;text-align:center;margin:0}h2{font-size:14pt;margin:14pt 0 6pt}'
  + 'table{border-collapse:collapse;width:100%;margin:4pt 0}td,th{border:1px solid #000;padding:4pt 6pt;vertical-align:top;font-size:11pt}'
  + 'th{background:#ededed;font-weight:bold;text-align:center;width:18%}.c{text-align:center}.r{text-align:right}.note{font-size:10pt;color:#555}';

/**
 * 包成 Word 可開啟的 .doc（HTML 格式）。
 * @param {string} title
 * @param {string} body
 * @returns {string}
 */
export function wordDoc(title, body) {
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">`
    + `<head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>@page{size:21cm 29.7cm;margin:2cm}${WORD_STYLE}</style></head><body>${body}</body></html>`;
}

/**
 * 民國年月日文字（116 年 3 月 5 日）。
 * @param {string} iso
 * @returns {string}
 */
function rocLong(iso) {
  if (!isValidIso(iso)) {
    return '　　年　　月　　日';
  }
  const [y, m, d] = iso.split('-').map(Number);
  return `${y - 1911} 年 ${m} 月 ${d} 日`;
}

/**
 * 預填好的受補助單位結案報告書（Word）。
 * @param {Subsidy} s
 * @param {{org: string, taxId: string, email: string}} org
 * @returns {string}
 */
export function subsidyReportDoc(s, org) {
  const e = escapeHtml;
  const box = (/** @type {string} */ label) => `□ ${e(label)}`;
  const cats = SUBSIDY_CATEGORIES.map((c) => (c === s.category ? `■ ${e(c)}` : box(c))).join('　');
  const blankRows = (/** @type {string[]} */ items, cols = 3) => items.map((x) => `<tr><td>${e(x)}</td>${'<td></td>'.repeat(cols)}</tr>`).join('');
  const body = `
<h1>${e(org.org)}</h1><h1>學術活動補助　結案報告書</h1>
<p class="note">請於 ${e(rocLong(subsidyDue(s)))}前，將本報告書（Word 與簽章後 PDF 各一份）及附件寄至 ${e(org.email || '本會信箱')}，領據正本請郵寄本會。參與人數只填人數，不必附名單；經費由主辦單位主管簽章證明，原始單據由主辦單位保存備查。</p>
<h2>一、基本資料</h2>
<table>
<tr><th>活動名稱</th><td colspan="3">${e(s.activity)}</td></tr>
<tr><th>主辦單位</th><td>${e(s.unit)}</td><th>承辦單位</th><td></td></tr>
<tr><th>聯絡人</th><td>${e(s.contact)}</td><th>Email</th><td>${e(s.email)}</td></tr>
<tr><th>活動日期</th><td>${e(rocLong(s.activityDate))}</td><th>活動地點</th><td></td></tr>
<tr><th>補助類別</th><td colspan="3">${cats}</td></tr>
<tr><th>核定補助金額</th><td>新臺幣 ${e(money(s.amount))} 元整</td><th>核定會議</th><td>${e(s.meeting)}${s.meetingDate ? `（${e(rocLong(s.meetingDate))}）` : ''}</td></tr>
</table>
<h2>二、執行成果</h2>
<p>（一）活動概述（約 200～500 字）</p><table><tr><td style="height:120pt"></td></tr></table>
<p>（二）參與人數</p>
<table><tr><th>總人數</th><th>國內學者專家</th><th>國外學者專家</th><th>學生</th><th>其中本會會員</th></tr><tr>${'<td class="r">人</td>'.repeat(5)}</tr></table>
<p>（三）成果數量</p>
<table><tr><th>發表論文</th><th>展出作品</th><th>專題演講</th><th>工作坊</th><th>其他</th></tr><tr><td class="r">篇</td><td class="r">件</td><td class="r">場</td><td class="r">場</td><td></td></tr></table>
<p>（四）本會補助標示：□ 海報　□ 手冊／論文集　□ 活動網頁　□ 會場背板　□ 開閉幕致詞　□ 其他：＿＿＿＿</p>
<p>（五）推薦本會學報稿件（研討會類，最多 2 篇）</p>
<table><tr><th style="width:8%">序</th><th>篇名</th><th>作者</th></tr><tr><td class="c">1</td><td></td><td></td></tr><tr><td class="c">2</td><td></td><td></td></tr></table>
<h2>三、活動照片（4～6 張，附說明）</h2>
<table><tr><td style="height:150pt;width:50%"></td><td style="height:150pt"></td></tr><tr><td>說明：</td><td>說明：</td></tr><tr><td style="height:150pt"></td><td style="height:150pt"></td></tr><tr><td>說明：</td><td>說明：</td></tr></table>
<h2>四、經費運用</h2>
<p>（一）收入</p>
<table><tr><th>收入來源</th><th>金額（元）</th><th>備註</th></tr><tr><td>${e(org.org)}補助</td><td class="r">${e(money(s.amount))}</td><td></td></tr>${blankRows(['主辦單位自籌', '其他機關補助（請註明）', '報名費或其他收入', '合計'], 2)}</table>
<p>（二）支出</p>
<table><tr><th>支出項目</th><th>總金額（元）</th><th>其中本會補助（元）</th><th>備註</th></tr>${blankRows(['場地費', '印刷費', '講師費、審查費、出席費', '交通及住宿費', '餐點費', '其他（請註明）', '合計'])}</table>
<p>（三）本會補助款結餘：新臺幣＿＿＿＿元（無結餘請填 0）</p>
<h2>五、效益與建議</h2><table><tr><td style="height:90pt"></td></tr></table>
<h2>六、附件檢核</h2>
<p>□ 領據正本　□ 活動議程　□ 海報、手冊或論文集電子檔　□ 活動照片原檔　□ 其他：＿＿＿＿</p>
<p>以上所填資料及經費運用情形均屬實，本會補助款確實用於本活動。</p>
<table><tr><th>承辦人</th><th>單位主管</th><th>單位印信</th><th>填報日期</th></tr><tr><td style="height:60pt"></td><td></td><td></td><td class="c">　年　月　日</td></tr></table>
<br style="page-break-before:always">
${subsidyVoucherBody(s, org)}`;
  return wordDoc(`${s.activity} 結案報告書`, body);
}

/**
 * 領據內容（HTML 片段）。
 * @param {Subsidy} s
 * @param {{org: string, taxId: string}} org
 * @returns {string}
 */
function subsidyVoucherBody(s, org) {
  const e = escapeHtml;
  return `<h1>領　　據</h1><br>
<p>茲收到　<b>${e(org.org)}</b>（統一編號：${e(org.taxId)}）</p>
<p>補助本單位辦理「${e(s.activity)}」活動經費</p>
<p>新臺幣 <b>${e(toChineseAmount(s.amount))}</b>（NT$${e(money(s.amount))}）。</p>
<p>此　致</p><p style="margin-left:4em">${e(org.org)}</p><br>
<table><tr><th>具領單位</th><td>${e(s.unit)}</td></tr><tr><th>單位地址</th><td></td></tr><tr><th>單位主管</th><td style="height:40pt">（簽章）</td></tr><tr><th>承辦人</th><td style="height:40pt">（簽章）</td></tr><tr><th>單位印信</th><td style="height:90pt"></td></tr></table>
<p class="c">中　華　民　國　　　　年　　　　月　　　　日</p>`;
}

/**
 * 只有領據的 Word 檔。
 * @param {Subsidy} s
 * @param {{org: string, taxId: string}} org
 * @returns {string}
 */
export function subsidyVoucherDoc(s, org) {
  return wordDoc(`${s.activity} 領據`, subsidyVoucherBody(s, org));
}

/**
 * 期末報告草稿（Word）。
 * @param {Grant} grant
 * @param {ReturnType<typeof finalReportDraft>} d
 * @param {string} orgName
 * @returns {string}
 */
export function finalReportDoc(grant, d, orgName) {
  const e = escapeHtml;
  const para = (/** @type {string} */ t) => t.split('\n').map((l) => `<p>${e(l)}</p>`).join('');
  const body = `<h1>${e(grant.name)}</h1><h1>期末（成果）報告</h1>
<table>
<tr><th>執行單位</th><td>${e(orgName)}</td><th>計畫編號</th><td>${e(grant.projectNo)}</td></tr>
<tr><th>計畫主持人</th><td>${e(grant.pi)}</td><th>執行期間</th><td>${e(rocLong(grant.periodStart))}至${e(rocLong(grant.periodEnd))}</td></tr>
</table>
<h2>一、辦理情形</h2>${para(d.situation)}
<h2>二、績效評估</h2>${para(d.performance)}
<table><tr><th style="width:40%">執行指標</th><th>目標</th><th>實際</th><th>達成率</th></tr>${d.indicatorRows.map((r) => `<tr><td>${e(r.name)}</td><td class="c">${e(r.target)}</td><td class="c">${e(r.actual)}</td><td class="c">${e(r.rate)}</td></tr>`).join('')}</table>
<table><tr><th style="width:40%">補助項目</th><th>核定金額</th><th>實際支用</th><th>執行率</th></tr>${d.budgetRows.map((r) => `<tr><td>${e(r.name)}</td><td class="r">${e(money(r.approved))}</td><td class="r">${e(money(r.spent))}</td><td class="c">${e(r.rate)}</td></tr>`).join('')}</table>
<h2>三、遭遇困難問題</h2>${para(d.difficulty)}
<h2>四、未來政策或計畫相關建議</h2>${para(d.suggestion)}`;
  return wordDoc(`${grant.name} 期末報告`, body);
}

// ── 文件櫃 ──

/** 文件分類。 */
export const DOC_CATEGORIES = Object.freeze(['國科會補助案', '對外表單', '章程與法規', '會議資料', '範本', '其他']);

/**
 * @typedef {Object} DocItem 文件櫃的一份文件（只存連結，檔案在雲端硬碟）
 * @property {string} id
 * @property {string} title
 * @property {string} category
 * @property {string} url
 * @property {string} note
 * @property {string} grantId 相關補助案
 * @property {number} year 民國年度（0＝不分年度）
 * @property {string} updatedAt
 */

/**
 * 補齊文件欄位。
 * @param {Record<string, any>} d
 * @returns {DocItem}
 */
export function normalizeDoc(d) {
  const s = (/** @type {unknown} */ v) => (typeof v === 'string' ? v : '');
  return {
    id: s(d.id), title: s(d.title), category: DOC_CATEGORIES.includes(d.category) ? d.category : '其他', url: s(d.url), note: s(d.note),
    grantId: s(d.grantId), year: Number.isInteger(d.year) ? d.year : 0, updatedAt: s(d.updatedAt)
  };
}

/**
 * 只接受 https 網址（避免 javascript: 之類的連結）。
 * @param {string} url
 * @returns {boolean}
 */
export function isSafeUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 從雲端硬碟網址取出檔案 ID（沒有就回傳空字串）。
 * @param {string} url
 * @returns {string}
 */
export function driveIdFromUrl(url) {
  const m = url.match(/\/(?:file\/d|folders|document\/d|spreadsheets\/d|presentation\/d)\/([\w-]{10,})/u) ?? url.match(/[?&]id=([\w-]{10,})/u);
  return m ? m[1] : '';
}

/**
 * 補助案相關期限：活動紀錄未填（活動後 7 天）。
 * @param {readonly (Grant & {activities: Activity[]})[]} grants
 * @param {string} todayIso
 * @returns {{grant: Grant, activity: Activity}[]}
 */
export function pendingActivityRecords(grants, todayIso) {
  return grants.flatMap((g) => overdueRecords(g.activities, todayIso).map((activity) => ({ grant: g, activity })));
}

/**
 * 年度：取活動或補助的年度。
 * @param {string} iso
 * @returns {number}
 */
export function yearOf(iso) {
  return isValidIso(iso) ? rocYearOf(iso) : 0;
}
