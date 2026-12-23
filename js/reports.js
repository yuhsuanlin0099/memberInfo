/**
 * 匯出用的表格內容（名單、繳費紀錄、備份）。
 */
import { isCovered, lastPaidYear, paymentStatus, compareMembers, sortPayments } from './logic.js';
import { toRoc } from './dates.js';
import { KIND_LABELS, findSubject, cashDate } from './finance.js';

/** @typedef {import('./logic.js').Member} Member */
/** @typedef {import('./export.js').Row} Row */

/**
 * 會員名單（含近幾年繳費狀況）。
 * @param {Member[]} members
 * @param {number} year 本年度
 * @param {number[]} years 要列出的年度
 * @returns {Row[]}
 */
export function memberRows(members, year, years) {
  /** @type {Row[]} */
  const rows = [[
    '系統編號', '會員證號碼', '姓名', '類別', '入會年度', '會籍狀態',
    ...years.map((y) => `${y}年`), '最後繳費年度', `${year}年繳費狀態`, '舊編號', '備註'
  ]];
  for (const m of [...members].sort(compareMembers)) {
    rows.push([
      m.key, m.memberNo, m.name, m.category, m.joinYear, m.status,
      ...years.map((y) => (isCovered(m, y) ? '✓' : '')),
      lastPaidYear(m), paymentStatus(m, year), m.oldNos, m.note
    ]);
  }
  return rows;
}

/**
 * 全部繳費紀錄，一筆一列。
 * @param {Member[]} members
 * @returns {Row[]}
 */
export function paymentRows(members) {
  /** @type {Row[]} */
  const rows = [[
    '系統編號', '會員證號碼', '姓名', '年度', '項目', '金額', '當時類別', '方式', '實際繳費年度', '繳費日期', '收據號', '備註'
  ]];
  for (const m of [...members].sort(compareMembers)) {
    for (const p of sortPayments(m.payments).reverse()) {
      rows.push([
        m.key, m.memberNo, m.name, p.year, p.item, p.amount, p.category, p.type, p.paidYear, toRoc(p.paidOn), p.receiptNo, p.note
      ]);
    }
  }
  return rows;
}

/**
 * 完整備份（可用設定頁的「匯入／還原」載回）。
 * @param {import('./store.js').Snapshot} snapshot
 * @returns {string}
 */
export function backupJson(snapshot) {
  return JSON.stringify({
    format: 'memberInfo-v3',
    exportedAt: new Date().toISOString(),
    settings: snapshot.settings,
    members: [...snapshot.members].sort((a, b) => a.key.localeCompare(b.key)),
    ledger: [...snapshot.ledger].sort((a, b) => a.id.localeCompare(b.id)),
    grants: snapshot.grants,
    receipts: [...snapshot.receipts].sort((a, b) => a.id.localeCompare(b.id)),
    inbox: snapshot.inbox
  }, null, 1);
}

/**
 * 收支明細（流水帳）匯出。
 * @param {import('./finance.js').Entry[]} entries 已排序
 * @param {import('./finance.js').Subject[]} subjects
 * @param {import('./finance.js').Grant[]} grants
 * @returns {Row[]}
 */
export function ledgerRows(entries, subjects, grants) {
  /** @type {Row[]} */
  const rows = [[
    '憑證編號', '日期', '類別', '科目', '摘要', '收入', '支出', '帳戶', '轉入帳戶', '經費來源', '補助項目', '專案',
    '經手人', '付款方式', '對象', '統編', '憑證類型', '憑證號碼', '代墊人', '還款日', '照片數', '狀態', '備註', '建立時間', '最後修改'
  ]];
  for (const e of entries) {
    const g = grants.find((x) => x.id === e.fund);
    const item = g?.items.find((i) => i.code === e.grantItem);
    rows.push([
      e.no, toRoc(e.date), KIND_LABELS[e.kind], findSubject(subjects, e.subject)?.name ?? '', e.summary,
      e.kind === 'income' ? e.amount : null, e.kind === 'expense' ? e.amount : null,
      e.account, e.toAccount, g ? g.name : '學會經費', item ? `${item.group}／${item.name}` : (e.grantItem === '__refund' ? '繳回補助款' : ''),
      e.project, e.handler, e.payMethod, e.counterparty, e.taxId, e.voucherType, e.voucherNo,
      e.advance?.by ?? '', e.advance ? toRoc(e.advance.repaidOn) : '', e.attachments.length,
      e.status === 'void' ? `作廢：${e.voidReason}` : '正常', e.note, e.createdAt.slice(0, 16).replace('T', ' '), e.updatedAt.slice(0, 16).replace('T', ' ')
    ]);
  }
  void cashDate;
  return rows;
}
