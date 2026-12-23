/**
 * 純計算邏輯：年度、繳費狀態、有效會員判斷、會費金額、會員編號。
 * 這個檔案不碰畫面也不碰資料庫，方便測試。
 */

/** @typedef {'常年會費'|'入會費'} PaymentItem */
/** @typedef {'一般'|'預繳'|'補繳'|'免繳'} PaymentType */
/** @typedef {'個人會員'|'學生會員'} Category */
/** @typedef {'正常'|'退會'|'除籍'|'歿'} MembershipStatus */

/**
 * @typedef {Object} Payment
 * @property {number} year 會費所屬年度（民國）
 * @property {PaymentItem} item
 * @property {number|null} amount 金額（元），不明時為 null
 * @property {Category} category 繳費當時的類別
 * @property {PaymentType} type
 * @property {number|null} paidYear 實際繳費年度（預繳、補繳時填）
 * @property {string} paidOn 繳費日期 YYYY-MM-DD，可空白
 * @property {string} receiptNo 收據號，可空白
 * @property {string} [ledgerId] 對應的收支紀錄 ID
 * @property {string} note
 */

/**
 * @typedef {Object} Member
 * @property {string} key 系統編號，例如 M0001
 * @property {string} memberNo 會員證號碼，例如 A115-01
 * @property {string} name
 * @property {Category} category
 * @property {number|null} joinYear 最早入會年度
 * @property {number|null} lastJoinYear 最近一次入會年度（重新入會者）
 * @property {boolean} rejoin
 * @property {string} oldNos 舊編號，以頓號分隔
 * @property {MembershipStatus} status 會籍狀態
 * @property {number|null} statusYear 會籍狀態變更年度
 * @property {'正式'|'申請中'|'未通過'} [applyStatus] 入會審核狀態
 * @property {string} [approvedAt] 核准的會議（例如 115/11/21 第十二屆第二次會員大會）
 * @property {string} [pending] 待確認事項，空字串表示沒有
 * @property {string} note
 * @property {{at: string, year: number, channel: string, template: string}[]} [reminders] 催繳紀錄
 * @property {number} [rev] 修改版本
 * @property {Payment[]} payments
 */

export const CATEGORIES = Object.freeze(['個人會員', '學生會員']);
export const ITEMS = Object.freeze(['常年會費', '入會費']);
export const PAYMENT_TYPES = Object.freeze(['一般', '預繳', '補繳', '免繳']);
export const MEMBERSHIP_STATUSES = Object.freeze(['正常', '退會', '除籍', '歿']);
export const APPLY_STATUSES = Object.freeze(['正式', '申請中', '未通過']);

/** 民國年與西元年的差。 */
const ROC_OFFSET = 1911;

/**
 * 今天的民國年。
 * @param {Date} [now]
 * @returns {number}
 */
export function currentRocYear(now = new Date()) {
  return now.getFullYear() - ROC_OFFSET;
}

/**
 * 某會員某年度的常年會費是否已繳（含預繳、補繳、免繳）。
 * @param {Member} member
 * @param {number} year
 * @returns {boolean}
 */
export function isCovered(member, year) {
  return member.payments.some((p) => p.year === year && p.item === '常年會費');
}

/**
 * 最後一個已繳常年會費的年度。
 * @param {Member} member
 * @returns {number|null}
 */
export function lastPaidYear(member) {
  let last = null;
  for (const p of member.payments) {
    if (p.item === '常年會費' && (last === null || p.year > last)) {
      last = p.year;
    }
  }
  return last;
}

/**
 * 用於判斷新會員的入會年度：重新入會者取最近一次入會年度。
 * @param {Member} member
 * @returns {number|null}
 */
export function effectiveJoinYear(member) {
  return member.lastJoinYear ?? member.joinYear ?? null;
}

/**
 * 繳費狀態（列表與總覽用）。會籍不是「正常」時直接回傳會籍狀態。
 * @param {Member} member
 * @param {number} year 本年度
 * @returns {string} 有效／待續繳／停繳，或會籍狀態、審核狀態
 */
export function paymentStatus(member, year) {
  if (member.status !== '正常') {
    return member.status;
  }
  if (member.applyStatus === '申請中' || member.applyStatus === '未通過') {
    return member.applyStatus;
  }
  if (isCovered(member, year) || isCovered(member, year + 1)) {
    return '有效';
  }
  if (isCovered(member, year - 1)) {
    return '待續繳';
  }
  return '停繳';
}

/**
 * @typedef {Object} ValidityRule
 * @property {number} prevYears 查詢年度之前需連續繳費的年數（0–5）
 * @property {boolean} includeCurrent 查詢年度本身是否也須已繳
 * @property {boolean} fromJoin 新會員是否從入會年度起算
 */

/**
 * 依規則判斷某會員在某年度是否為有效會員。
 * 會籍不是「正常」、或查詢年度時還沒入會者，一律不是有效會員。
 * @param {Member} member
 * @param {number} year 查詢年度
 * @param {ValidityRule} rule
 * @returns {boolean}
 */
export function isValidMember(member, year, rule) {
  if (member.status !== '正常' || (member.applyStatus && member.applyStatus !== '正式')) {
    return false;
  }
  const join = effectiveJoinYear(member);
  if (join !== null && join > year) {
    return false;
  }
  /** @type {number[]} */
  const years = [];
  for (let y = year - rule.prevYears; y < year; y += 1) {
    if (!rule.fromJoin || join === null || y >= join) {
      years.push(y);
    }
  }
  if (rule.includeCurrent || years.length === 0) {
    years.push(year);
  }
  return years.every((y) => isCovered(member, y));
}

/**
 * @typedef {Object} FeeTable 某年度起適用的金額
 * @property {Record<Category, Record<PaymentItem, number|null>>} fees
 */

/** 沒有任何設定時的預設金額（依原表附註：個人會員入會費、常年會費各 1,000 元；學生會員不明）。 */
export const DEFAULT_FEES = Object.freeze({
  個人會員: Object.freeze({ 入會費: 1000, 常年會費: 1000 }),
  學生會員: Object.freeze({ 入會費: null, 常年會費: null })
});

/**
 * 查某年度某類別某項目的金額。fees 的 key 是「開始適用的年度」，
 * 取不超過該年度的最近一筆設定；都沒有時用預設值。
 * @param {Record<string, Record<Category, Record<PaymentItem, number|null>>>} feeSettings
 * @param {number} year
 * @param {Category} category
 * @param {PaymentItem} item
 * @returns {number|null}
 */
export function feeFor(feeSettings, year, category, item) {
  const startYears = Object.keys(feeSettings || {})
    .map(Number)
    .filter((y) => Number.isInteger(y) && y <= year)
    .sort((a, b) => b - a);
  for (const y of startYears) {
    const value = feeSettings[String(y)]?.[category]?.[item];
    if (value !== undefined) {
      return value;
    }
  }
  return DEFAULT_FEES[category]?.[item] ?? null;
}

/**
 * 產生下一個會員證號碼，例如 A115-09、S115-01、A115-10r。
 * @param {Member[]} members
 * @param {Category} category
 * @param {number} joinYear
 * @param {boolean} rejoin
 * @returns {string}
 */
export function nextMemberNo(members, category, joinYear, rejoin) {
  const prefix = `${category === '學生會員' ? 'S' : 'A'}${joinYear}-`;
  let max = 0;
  for (const m of members) {
    const numbers = [m.memberNo, ...m.oldNos.split('、')];
    for (const no of numbers) {
      if (no.toUpperCase().startsWith(prefix)) {
        const seq = Number.parseInt(no.slice(prefix.length), 10);
        if (Number.isInteger(seq) && seq > max) {
          max = seq;
        }
      }
    }
  }
  return `${prefix}${String(max + 1).padStart(2, '0')}${rejoin ? 'r' : ''}`;
}

/**
 * 產生下一個系統編號，例如 M0600。
 * @param {Member[]} members
 * @returns {string}
 */
export function nextMemberKey(members) {
  let max = 0;
  for (const m of members) {
    const n = Number.parseInt(m.key.slice(1), 10);
    if (Number.isInteger(n) && n > max) {
      max = n;
    }
  }
  return `M${String(max + 1).padStart(4, '0')}`;
}

/**
 * 正規化姓名以比對同名（去掉所有空白）。
 * @param {string} name
 * @returns {string}
 */
export function normalizeName(name) {
  return name.replace(/\s+/gu, '');
}

/**
 * 找出同名的會員。
 * @param {Member[]} members
 * @param {string} name
 * @param {string} [exceptKey] 排除的系統編號（編輯自己時）
 * @returns {Member[]}
 */
export function findSameName(members, name, exceptKey) {
  const target = normalizeName(name);
  if (target === '') {
    return [];
  }
  return members.filter((m) => m.key !== exceptKey && normalizeName(m.name) === target);
}

/**
 * 依年度排序繳費紀錄（新的在前），同年度入會費排在常年會費前。
 * @param {Payment[]} payments
 * @returns {Payment[]}
 */
export function sortPayments(payments) {
  return [...payments].sort((a, b) => b.year - a.year || a.item.localeCompare(b.item, 'zh-Hant'));
}

/**
 * 會員證號碼排序用：A 在 S 前，再依年度、流水號。
 * @param {Member} a
 * @param {Member} b
 * @returns {number}
 */
export function compareMembers(a, b) {
  /**
   * @param {Member} m
   * @returns {[string, number, number]}
   */
  const parse = (m) => {
    const match = /^([AS])(\d+)-(\d+)/iu.exec(m.memberNo);
    return match ? [match[1].toUpperCase(), Number(match[2]), Number(match[3])] : ['Z', 9999, 0];
  };
  const [pa, ya, sa] = parse(a);
  const [pb, yb, sb] = parse(b);
  return pa.localeCompare(pb) || ya - yb || sa - sb || a.key.localeCompare(b.key);
}

/**
 * 某年度的統計。
 * @param {Member[]} members
 * @param {number} year
 * @returns {{paid: Record<Category, number>, joined: Record<Category, number>, income: number}}
 */
export function yearStats(members, year) {
  const paid = { 個人會員: 0, 學生會員: 0 };
  const joined = { 個人會員: 0, 學生會員: 0 };
  let income = 0;
  for (const m of members) {
    for (const p of m.payments) {
      if (p.year !== year) {
        continue;
      }
      const cat = CATEGORIES.includes(p.category) ? p.category : m.category;
      if (p.item === '常年會費') {
        paid[cat] += 1;
      } else if (p.item === '入會費') {
        joined[cat] += 1;
      }
      if (typeof p.amount === 'number') {
        income += p.amount;
      }
    }
  }
  return { paid, joined, income };
}
