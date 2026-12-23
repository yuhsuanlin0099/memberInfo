/**
 * 會費催繳：分群、訊息範本、成效統計。只放計算，不碰畫面和資料庫。
 */
import { isCovered, lastPaidYear, paymentStatus, effectiveJoinYear, feeFor } from './logic.js';

/** @typedef {import('./logic.js').Member} Member */

/** 催繳對象分群（依回收可能性排序）。 */
export const REMIND_GROUPS = Object.freeze([
  { id: 'due', label: '待續繳（去年有繳、今年還沒繳）', template: 'notice' },
  { id: 'new', label: '今年新入會、還沒繳費', template: 'notice' },
  { id: 'lapsed', label: '停繳（兩年以上沒繳）', template: 'welcome' }
]);

/** 預設訊息範本。可用的代號：{姓名}、{年度}、{上次繳費}、{金額}、{劃撥帳號}、{戶名}、{學會}。 */
export const DEFAULT_TEMPLATES = Object.freeze({
  notice: [
    '{姓名}老師您好：',
    '{學會}{年度}年度常年會費 {金額} 元開始收繳，系統顯示您 {上次繳費}，{年度}年度尚未繳費。',
    '繳費方式：郵政劃撥 {劃撥帳號}（戶名：{戶名}），匯款後請回覆帳號末五碼方便對帳。',
    '需要開立收據給學校核銷，請告訴我抬頭與統編，會寄電子收據給您。',
    '有繳費的會員享有會員大會表決權。謝謝您的支持！'
  ].join('\n'),
  reminder: [
    '{姓名}老師您好：',
    '提醒您{年度}年度常年會費 {金額} 元尚未繳納，劃撥帳號 {劃撥帳號}（戶名：{戶名}）。',
    '如果已經繳費，請回覆繳費日期與末五碼，我再幫您確認，謝謝！'
  ].join('\n'),
  welcome: [
    '{姓名}老師您好：',
    '好久不見！{學會}{年度}年度的活動正在籌備中，誠摯邀請您回來一起參與。',
    '恢復會籍只要繳納{年度}年度常年會費 {金額} 元，劃撥帳號 {劃撥帳號}（戶名：{戶名}）。',
    '需要收據給學校核銷也可以開立，有任何問題歡迎回覆。'
  ].join('\n')
});

export const TEMPLATE_LABELS = Object.freeze({ notice: '年初通知', reminder: '提醒', welcome: '歡迎回來' });

/**
 * 某會員屬於哪一群（不在催繳範圍回傳空字串）。
 * @param {Member} m
 * @param {number} year
 * @returns {string}
 */
export function remindGroup(m, year) {
  if (m.status !== '正常' || m.applyStatus === '申請中' || m.applyStatus === '未通過' || isCovered(m, year)) {
    return '';
  }
  if (effectiveJoinYear(m) === year) {
    return 'new';
  }
  const s = paymentStatus(m, year);
  if (s === '待續繳') {
    return 'due';
  }
  return s === '停繳' && lastPaidYear(m) !== null ? 'lapsed' : '';
}

/**
 * 套用範本。
 * @param {string} template
 * @param {Member} m
 * @param {number} year
 * @param {{org: string, giroAccount: string, giroName: string, fees: Record<string, any>}} ctx
 * @returns {string}
 */
export function renderTemplate(template, m, year, ctx) {
  const last = lastPaidYear(m);
  const fee = feeFor(ctx.fees, year, m.category, '常年會費');
  const values = {
    姓名: m.name,
    年度: String(year),
    上次繳費: last === null ? '尚無繳費紀錄' : `最後一次繳到 ${last} 年度`,
    金額: fee === null ? '（金額）' : fee.toLocaleString('en-US'),
    劃撥帳號: ctx.giroAccount || '（劃撥帳號）',
    戶名: ctx.giroName || ctx.org,
    學會: ctx.org
  };
  return template.replace(/\{(姓名|年度|上次繳費|金額|劃撥帳號|戶名|學會)\}/gu, (_, k) => values[/** @type {keyof typeof values} */ (k)]);
}

/**
 * @typedef {Object} RemindStats
 * @property {number} reminded 今年有提醒過的人數
 * @property {number} paidAfter 提醒後繳費的人數
 * @property {Record<string, {reminded: number, paidAfter: number}>} byChannel
 */

/**
 * 催繳成效：提醒過的人，之後有沒有繳今年的會費。
 * @param {readonly Member[]} members
 * @param {number} year
 * @returns {RemindStats}
 */
export function remindStats(members, year) {
  /** @type {RemindStats} */
  const out = { reminded: 0, paidAfter: 0, byChannel: {} };
  for (const m of members) {
    const list = (m.reminders ?? []).filter((r) => r.year === year).sort((a, b) => a.at.localeCompare(b.at));
    if (list.length === 0) {
      continue;
    }
    out.reminded += 1;
    const first = list[0].at.slice(0, 10);
    const paid = m.payments.some((p) => p.year === year && p.item === '常年會費' && (!p.paidOn || p.paidOn >= first));
    if (paid) {
      out.paidAfter += 1;
    }
    for (const ch of new Set(list.map((r) => r.channel))) {
      const c = out.byChannel[ch] ?? { reminded: 0, paidAfter: 0 };
      c.reminded += 1;
      c.paidAfter += paid ? 1 : 0;
      out.byChannel[ch] = c;
    }
  }
  return out;
}
