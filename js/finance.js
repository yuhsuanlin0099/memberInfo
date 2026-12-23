/**
 * 財務計算（純函式，不碰畫面與資料庫）：科目、餘額、編號、檢查、補助案執行、年度報表、交易明細解析。
 */
import { rocYearOf, rocYearRange, addMonths, daysBetween, isValidIso, parseDateInput } from './dates.js';

/** @typedef {'income'|'expense'|'transfer'|'adjust'} EntryKind */

/**
 * @typedef {Object} Attachment
 * @property {string} driveId 雲端硬碟檔案 ID
 * @property {string} name 檔名
 * @property {string} mime
 * @property {string} thumb 小縮圖（data URL），PDF 為空字串
 * @property {string} uploadedAt ISO 時間
 */

/**
 * @typedef {Object} Advance 代墊
 * @property {string} by 代墊人
 * @property {string} repaidOn 還款日期（ISO），未還為空字串
 * @property {string} repayAccount 還款帳戶
 */

/**
 * @typedef {Object} Withholding 扣繳資料（身分證字號與地址只寫在紙本領據，系統不保存）
 * @property {string} type 所得類別，例如 9A 執行業務所得
 * @property {number} gross 給付總額
 * @property {number} tax 扣繳稅額
 * @property {number} nhi 二代健保補充保費
 */

/**
 * @typedef {Object} Entry 一筆收支
 * @property {string} id
 * @property {string} no 憑證編號，例如 支116-001
 * @property {string} date 交易日期（ISO）
 * @property {EntryKind} kind
 * @property {number} amount 金額（正整數）
 * @property {string} account 帳戶（轉帳時為轉出帳戶；調整分錄為空字串）
 * @property {string} toAccount 轉入帳戶（轉帳時）
 * @property {string} subject 科目代碼
 * @property {string} fund 經費來源：空字串＝學會自有經費，否則為補助案 ID
 * @property {string} grantItem 補助項目代碼
 * @property {string} project 專案／活動（例如 2027 韓國春展）
 * @property {string} handler 經手人
 * @property {string} payMethod 付款方式
 * @property {string} counterparty 廠商／受款人／繳款人
 * @property {string} taxId 對方統一編號
 * @property {string} voucherType 憑證類型
 * @property {string} voucherNo 憑證號碼
 * @property {number|null} voucherAmount 憑證金額（與報支金額不同時填）
 * @property {string} diffReason 金額不同的原因
 * @property {Advance|null} advance 代墊資訊
 * @property {string} memberKey 相關會員系統編號
 * @property {string} assetKey 調整分錄沖轉的期初資產（例如 預付費用）
 * @property {string} summary 摘要
 * @property {string} note 備註
 * @property {Attachment[]} attachments
 * @property {'normal'|'void'} status
 * @property {string} voidReason
 * @property {string} importKey 匯入明細的識別碼，用來避免重複匯入
 * @property {string} currency 外幣幣別（例如 KRW、USD），台幣為空字串
 * @property {number|null} foreignAmount 外幣金額（可含小數）
 * @property {string} rate 匯率（1 外幣 = ? 台幣），文字保存避免小數誤差
 * @property {Withholding|null} withholding 扣繳（付給個人的講師費、出席費、稿費等）
 * @property {string} inboxId 從「待整理收據」轉來時的來源
 * @property {{year: number, amount: number}[]} deferrals 預收（例如預繳明年會費）：這筆收入中屬於以後年度（民國）的金額
 * @property {''|'付款'|'收款'|'國外'} feeType 手續費類型（不是手續費為空字串）
 * @property {string} createdAt
 * @property {string} createdBy
 * @property {string} updatedAt
 * @property {string} updatedBy
 * @property {number} rev 修改版本，用來避免多台裝置互相覆蓋
 */

/**
 * @typedef {Object} Subject 會計科目
 * @property {string} code
 * @property {string} name
 * @property {'income'|'expense'|'balance'} kind
 * @property {string} group 分組（例如 A 學會運作）
 * @property {'asset'|'liability'} [side] 資產負債類科目的方向
 */

/**
 * @typedef {Object} GrantItem
 * @property {string} code
 * @property {string} group 大項（例如 學術推廣活動費）
 * @property {string} name 細項
 * @property {number} applied 申請金額
 * @property {number} approved 核定金額
 */

/**
 * @typedef {Object} Grant 補助案
 * @property {string} id
 * @property {string} name
 * @property {string} agency 補助機關
 * @property {string} docNo 核定函文號
 * @property {number} approvedAmount 核定總額
 * @property {number} appliedAmount 申請總額
 * @property {string} periodStart
 * @property {string} periodEnd
 * @property {'結案歸墊'|'先請撥後結報'} payMode
 * @property {GrantItem[]} items
 * @property {string} projectNo 計畫編號（例如 NSTC 116-2740-H-A88-001）
 * @property {string} serialNo 流水號
 * @property {string} pi 計畫主持人
 * @property {string} officer 補助機關承辦人與電話
 * @property {string} reportType 應繳報告
 * @property {{key: string, label: string, doneAt: string}[]} checklist 檢查清單（doneAt 空白＝未完成）
 * @property {'執行中'|'已送件'|'已結案'} status
 * @property {string} note
 * @property {import('./grantwork.js').Activity[]} activities 活動紀錄（邊做邊寫，年底產生期末報告）
 * @property {import('./grantwork.js').Indicator[]} indicators 績效指標
 * @property {import('./grantwork.js').ReportText} report 期末報告手動修改的段落
 * @property {number} rev
 */

/**
 * @typedef {Object} OpeningAsset
 * @property {string} key 名稱（存出保證金、預付費用…）
 * @property {number} amount
 * @property {string} note
 */

/**
 * @typedef {Object} Opening 期初設定
 * @property {string} date 期初日（ISO），只計算這天之後的收支
 * @property {Record<string, number>} balances 各帳戶期初餘額
 * @property {OpeningAsset[]} assets 其他期初資產
 * @property {string} note
 */

export const ACCOUNTS = Object.freeze(['郵局存簿', '郵政劃撥', '現金袋']);
export const KIND_LABELS = Object.freeze({ income: '收入', expense: '支出', transfer: '轉帳', adjust: '調整' });
export const KIND_PREFIX = Object.freeze({ income: '收', expense: '支', transfer: '轉', adjust: '調' });
export const PAY_METHODS = Object.freeze(['轉帳／匯款', '劃撥', '現金', '代墊']);
export const VOUCHER_TYPES = Object.freeze([
  '統一發票', '電子發票證明聯', '收據', '領據', '劃撥存款單', '轉帳／存簿紀錄', '支出證明單', '其他'
]);
export const INVOICE_TYPES = Object.freeze(['統一發票', '電子發票證明聯']);

/** 扣繳所得類別（依各類所得扣繳率標準；稅率與起扣金額每年依國稅局公告確認）。 */
export const WITHHOLDING_TYPES = Object.freeze([
  '9A 執行業務所得（講師費、評審費等）', '9B 稿費、講演鐘點費', '50 薪資所得（出席費、工讀金等）', '92 其他所得', '51 租賃所得'
]);

/** 補助案預設檢查清單。 */
export const GRANT_CHECKLIST = Object.freeze([
  { key: 'contract', label: '補助合約書、執行同意書已簽章用印並寄回' },
  { key: 'credit', label: '活動會場與印刷品已標示「國家科學及技術委員會補助」' },
  { key: 'procurement', label: '採購依政府採購法規定辦理' },
  { key: 'withholding', label: '講師費等個人所得已扣繳並將於隔年 1 月申報' },
  { key: 'half', label: '上半年經費結報（結案歸墊者可每半年結報）' },
  { key: 'report', label: '期末（成果）報告已於期滿 2 個月內線上繳交' },
  { key: 'claim', label: '年度結報已於期滿 3 個月內送出（單據分類裝訂、核定清單、收支明細表、領款收據）' },
  { key: 'refund', label: '結餘與孳息已用公庫匯款繳回' }
]);
export const SELF_FUND = '';

/**
 * 預設會計科目，依本會 2026、2027 年度收支預算表的項目編排。
 * @type {readonly Subject[]}
 */
export const DEFAULT_SUBJECTS = Object.freeze([
  { code: 'I1', name: '入會費、年費', kind: 'income', group: '收入' },
  { code: 'I2', name: '利息收入', kind: 'income', group: '收入' },
  { code: 'I3', name: '國際作品展', kind: 'income', group: '收入' },
  { code: 'I4', name: '學報收入', kind: 'income', group: '收入' },
  { code: 'I5', name: '補助收入', kind: 'income', group: '收入' },
  { code: 'I6', name: '捐款收入', kind: 'income', group: '收入' },
  { code: 'I9', name: '其他收入', kind: 'income', group: '收入' },
  { code: 'E1', name: '郵電及印刷費', kind: 'expense', group: 'A 學會運作' },
  { code: 'E2', name: '旅運費', kind: 'expense', group: 'A 學會運作' },
  { code: 'E3', name: '網站網域申請費', kind: 'expense', group: 'A 學會運作' },
  { code: 'E4', name: '學會事務運作', kind: 'expense', group: 'A 學會運作' },
  { code: 'E5', name: '理監事會議及會員大會', kind: 'expense', group: 'B 會議' },
  { code: 'E6', name: '婚喪喜慶開支', kind: 'expense', group: 'C 交際' },
  { code: 'E7', name: '亞洲基礎造形論壇', kind: 'expense', group: 'D 業務費' },
  { code: 'E8', name: '學術交流相關費用', kind: 'expense', group: 'D 業務費' },
  { code: 'E9', name: '學術期刊', kind: 'expense', group: 'D 業務費' },
  { code: 'E10', name: '會報', kind: 'expense', group: 'D 業務費' },
  { code: 'E11', name: '共學講座', kind: 'expense', group: 'D 業務費' },
  { code: 'E12', name: '國際作品展支出', kind: 'expense', group: 'D 業務費' },
  { code: 'E13', name: '補助案支出', kind: 'expense', group: 'E 補助計畫' },
  { code: 'E19', name: '其他支出', kind: 'expense', group: 'F 其他' },
  { code: 'B1', name: '暫收款（待確認收入、入會審核前收款）', kind: 'balance', group: '非收支', side: 'liability' },
  { code: 'B2', name: '代收代付款', kind: 'balance', group: '非收支', side: 'liability' },
  { code: 'B3', name: '存出保證金', kind: 'balance', group: '非收支', side: 'asset' },
  { code: 'B4', name: '預付費用', kind: 'balance', group: '非收支', side: 'asset' }
]);

/** 國科會補助全國性學術團體辦理學術推廣業務的補助項目（作業要點第五點）。 */
export const NSTC_TEMPLATE = Object.freeze([
  { code: 'P1', group: '學術期刊出版經費', name: '人力費' },
  { code: 'P2', group: '學術期刊出版經費', name: '耗材、物品及雜項費用' },
  { code: 'A1', group: '學術推廣活動費', name: '人力費' },
  { code: 'A2', group: '學術推廣活動費', name: '耗材、物品及雜項費用' },
  { code: 'A3', group: '學術推廣活動費', name: '學術網站建置維護費用' },
  { code: 'A4', group: '學術推廣活動費', name: '國外學者專家來臺費用' },
  { code: 'A5', group: '學術推廣活動費', name: '無障礙措施或托兒服務經費' }
]);

/** 補助款繳回用的補助項目代碼（不算支用，從已撥款扣除）。 */
export const REFUND_ITEM = '__refund';

/** 手續費類型。 */
export const FEE_TYPES = Object.freeze([
  { value: '', label: '不是手續費' },
  { value: '付款', label: '付款手續費（學會匯款給別人）' },
  { value: '收款', label: '收款被扣的手續費（劃撥、跨行匯入）' },
  { value: '國外', label: '國外匯款費用（匯出費、電報費、中間行費）' }
]);

/** 手續費預設科目（本會慣例列在學會事務運作）。 */
export const FEE_SUBJECT = 'E4';

/**
 * 依代碼找科目。
 * @param {readonly Subject[]} subjects
 * @param {string} code
 * @returns {Subject|undefined}
 */
export function findSubject(subjects, code) {
  return subjects.find((s) => s.code === code);
}

/**
 * 這筆收支實際影響現金的日期（代墊的支出在還款日才付出現金）。
 * @param {Entry} e
 * @returns {string} ISO 日期；尚未還款的代墊回傳空字串
 */
export function cashDate(e) {
  if (e.kind === 'expense' && e.advance) {
    return e.advance.repaidOn;
  }
  return e.kind === 'adjust' ? '' : e.date;
}

/**
 * 這筆收支對某帳戶的金額影響（正為增加）。
 * @param {Entry} e
 * @param {string} account
 * @returns {number}
 */
export function accountEffect(e, account) {
  if (e.status === 'void' || e.kind === 'adjust') {
    return 0;
  }
  if (e.kind === 'income') {
    return e.account === account ? e.amount : 0;
  }
  if (e.kind === 'expense') {
    if (e.advance) {
      return e.advance.repaidOn && e.advance.repayAccount === account ? -e.amount : 0;
    }
    return e.account === account ? -e.amount : 0;
  }
  let v = 0;
  if (e.account === account) {
    v -= e.amount;
  }
  if (e.toAccount === account) {
    v += e.amount;
  }
  return v;
}

/**
 * 排序：依現金日期（沒有則用交易日期）、再依編號。
 * @param {Entry} a
 * @param {Entry} b
 * @returns {number}
 */
export function compareEntries(a, b) {
  const da = cashDate(a) || a.date;
  const db = cashDate(b) || b.date;
  return da.localeCompare(db) || a.date.localeCompare(b.date) || a.no.localeCompare(b.no, 'zh-Hant', { numeric: true });
}

/**
 * 某日（含）為止各帳戶餘額。
 * @param {Opening} opening
 * @param {readonly Entry[]} entries
 * @param {readonly string[]} accounts
 * @param {string} [untilIso] 不填則計算全部
 * @returns {Record<string, number>}
 */
export function accountBalances(opening, entries, accounts, untilIso) {
  /** @type {Record<string, number>} */
  const out = {};
  for (const a of accounts) {
    out[a] = opening.balances[a] ?? 0;
  }
  for (const e of entries) {
    const d = cashDate(e);
    if (!d || d <= opening.date || (untilIso && d > untilIso)) {
      continue;
    }
    for (const a of accounts) {
      out[a] += accountEffect(e, a);
    }
  }
  return out;
}

/**
 * 某帳戶的流水帳（含每筆之後的餘額）。
 * @param {Opening} opening
 * @param {readonly Entry[]} entries
 * @param {string} account
 * @returns {{entry: Entry, change: number, balance: number}[]}
 */
export function accountLedger(opening, entries, account) {
  let balance = opening.balances[account] ?? 0;
  const rows = [];
  for (const e of [...entries].filter((x) => cashDate(x) && cashDate(x) > opening.date).sort(compareEntries)) {
    const change = accountEffect(e, account);
    if (change === 0) {
      continue;
    }
    balance += change;
    rows.push({ entry: e, change, balance });
  }
  return rows;
}

/**
 * 下一個憑證編號，例如 支116-007。作廢的編號保留不重用。
 * @param {readonly Entry[]} entries
 * @param {EntryKind} kind
 * @param {number} rocYear
 * @returns {string}
 */
export function nextVoucherNo(entries, kind, rocYear) {
  const prefix = `${KIND_PREFIX[kind]}${rocYear}-`;
  let max = 0;
  for (const e of entries) {
    if (e.no.startsWith(prefix)) {
      const n = Number.parseInt(e.no.slice(prefix.length), 10);
      if (Number.isInteger(n) && n > max) {
        max = n;
      }
    }
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}

/**
 * 是否鎖定（補助案已送件或已結案、或年度已結帳）。
 * @param {Entry} e
 * @param {readonly Grant[]} grants
 * @param {readonly number[]} closedYears
 * @returns {string} 鎖定原因；未鎖定為空字串
 */
export function lockReason(e, grants, closedYears) {
  if (e.date && closedYears.includes(rocYearOf(e.date))) {
    return `${rocYearOf(e.date)} 年度已結帳`;
  }
  const g = e.fund ? grants.find((x) => x.id === e.fund) : undefined;
  if (g && g.status !== '執行中') {
    return `補助案「${g.name}」${g.status}`;
  }
  return '';
}

/**
 * @typedef {Object} CheckContext
 * @property {readonly Entry[]} entries
 * @property {readonly Grant[]} grants
 * @property {readonly Subject[]} subjects
 * @property {readonly string[]} accounts
 * @property {string} orgTaxId
 */

/**
 * 檢查一筆收支。errors 必須修正才能存檔；warnings 只是提醒。
 * @param {Entry} e
 * @param {CheckContext} ctx
 * @returns {{errors: string[], warnings: string[]}}
 */
export function checkEntry(e, ctx) {
  const errors = [];
  const warnings = [];
  if (!isValidIso(e.date)) {
    errors.push('日期格式不正確。');
  }
  if (!Number.isInteger(e.amount) || e.amount <= 0) {
    errors.push('金額必須是大於 0 的整數。');
  }
  if (e.kind !== 'transfer' && !findSubject(ctx.subjects, e.subject)) {
    errors.push('請選擇科目。');
  }
  if (e.kind === 'transfer') {
    if (!ctx.accounts.includes(e.account) || !ctx.accounts.includes(e.toAccount) || e.account === e.toAccount) {
      errors.push('轉帳要選擇兩個不同的帳戶。');
    }
  } else if (e.kind === 'adjust') {
    if (e.account) {
      errors.push('調整分錄不影響現金，不能選帳戶。');
    }
  } else if (e.kind === 'expense' && e.advance) {
    if (!e.advance.by.trim()) {
      errors.push('代墊要填寫代墊人。');
    }
    if (e.advance.repaidOn && !ctx.accounts.includes(e.advance.repayAccount)) {
      errors.push('已還款的代墊要選擇還款帳戶。');
    }
  } else if (!ctx.accounts.includes(e.account)) {
    errors.push('請選擇帳戶。');
  }
  if (e.voucherAmount !== null && e.voucherAmount !== e.amount && !e.diffReason.trim()) {
    errors.push('報支金額與憑證金額不同，請填寫原因。');
  }
  if (!e.summary.trim()) {
    errors.push('請填寫摘要。');
  }

  if (e.voucherNo.trim()) {
    const dup = ctx.entries.find((x) => x.id !== e.id && x.status !== 'void'
      && x.voucherNo.trim().toUpperCase() === e.voucherNo.trim().toUpperCase()
      && x.voucherType === e.voucherType);
    if (dup) {
      errors.push(`憑證號碼與 ${dup.no}（${dup.summary}）重複，可能重複報支。`);
    }
  }
  if (e.currency) {
    if (!(typeof e.foreignAmount === 'number' && e.foreignAmount > 0) || !(Number(e.rate) > 0)) {
      errors.push('外幣支出請填外幣金額與匯率。');
    } else if (Math.abs(Math.round(e.foreignAmount * Number(e.rate)) - e.amount) > Math.max(1, e.amount * 0.02)) {
      warnings.push(`外幣金額 × 匯率約 ${Math.round(e.foreignAmount * Number(e.rate)).toLocaleString('zh-TW')} 元，和台幣金額不同，請確認（含手續費時可忽略）。`);
    }
  }
  const deferredSum = (e.deferrals ?? []).reduce((t, d) => t + d.amount, 0);
  if (deferredSum > e.amount || (e.deferrals ?? []).some((d) => !Number.isInteger(d.amount) || d.amount <= 0)) {
    errors.push('預收金額不正確（不能超過這筆收入）。');
  }
  if (e.fund && e.kind === 'expense' && (e.feeType || /手續費|匯費|電報費/u.test(e.summary))) {
    warnings.push('手續費建議用學會經費支付，不要列在補助案（核定項目沒有手續費）。');
  }
  if (e.withholding) {
    const w = e.withholding;
    if (!w.type) {
      errors.push('扣繳請選所得類別。');
    }
    if (w.gross < e.amount || w.gross - w.tax - w.nhi !== e.amount) {
      errors.push('扣繳：給付總額 − 扣繳稅額 − 二代健保 應等於實付金額。');
    }
  }
  if (e.kind === 'expense') {
    if (e.voucherType === '領據' && !e.withholding) {
      warnings.push('付給個人的講師費、出席費、稿費等，請確認是否需要扣繳所得稅或二代健保。');
    }
    if (e.fund && /[A-Za-z]{3,}/u.test(e.summary) && !/[\u4e00-\u9fff]/u.test(e.summary.replace(/[A-Za-z0-9\s]/gu, ''))) {
      warnings.push('補助案單據的英文名詞要附註中文（補助合約第二條）。');
    }
    if (!e.handler.trim()) {
      warnings.push('沒有填經手人。');
    }
    if (e.attachments.length === 0) {
      warnings.push('還沒有上傳憑證照片。');
    }
    if (INVOICE_TYPES.includes(e.voucherType) && e.taxId.trim() === '') {
      warnings.push('發票沒有填買受人統編，請確認發票上是否有打本會統編。');
    }
  }
  if (INVOICE_TYPES.includes(e.voucherType) && e.taxId.trim() && ctx.orgTaxId && e.taxId.trim() !== ctx.orgTaxId) {
    warnings.push(`發票上的統編（${e.taxId.trim()}）不是本會統編（${ctx.orgTaxId}）。`);
  }
  const grant = e.fund ? ctx.grants.find((g) => g.id === e.fund) : undefined;
  if (e.fund && !grant) {
    errors.push('找不到選擇的補助案。');
  }
  if (grant && isValidIso(e.date)) {
    if (e.date < grant.periodStart || e.date > grant.periodEnd) {
      warnings.push(`日期不在補助期間（${grant.periodStart} ～ ${grant.periodEnd}）內。`);
    }
    if (e.kind === 'expense') {
      if (!e.grantItem) {
        errors.push('補助案支出要選擇補助項目（繳回結餘請選「繳回補助款」）。');
      } else if (e.grantItem !== REFUND_ITEM) {
        const item = grant.items.find((i) => i.code === e.grantItem);
        if (item && item.approved > 0) {
          const spent = ctx.entries
            .filter((x) => x.id !== e.id && x.status !== 'void' && x.kind === 'expense' && x.fund === grant.id && x.grantItem === item.code)
            .reduce((s, x) => s + x.amount, 0);
          if (spent + e.amount > item.approved) {
            warnings.push(`「${item.name}」將超過核定金額 ${item.approved.toLocaleString('zh-TW')} 元（含本筆共 ${(spent + e.amount).toLocaleString('zh-TW')} 元）。`);
          }
        }
      }
    }
  }
  return { errors, warnings };
}

/**
 * 某民國年度各科目合計（不含作廢；調整分錄計入其科目）。
 * @param {readonly Entry[]} entries
 * @param {number} rocYear
 * @returns {Record<string, number>}
 */
export function subjectTotals(entries, rocYear) {
  /** @type {Record<string, number>} */
  const totals = {};
  for (const e of entries) {
    if (e.status === 'void' || e.kind === 'transfer' || !isValidIso(e.date) || rocYearOf(e.date) !== rocYear) {
      continue;
    }
    const later = (e.deferrals ?? []).filter((d) => d.year > rocYear).reduce((t, d) => t + d.amount, 0);
    totals[e.subject] = (totals[e.subject] ?? 0) + e.amount - later;
  }
  // 以前年度收到、屬於今年的預收款（例如去年預繳的今年會費）
  for (const e of entries) {
    if (e.status === 'void' || !isValidIso(e.date) || rocYearOf(e.date) >= rocYear) {
      continue;
    }
    for (const d of e.deferrals ?? []) {
      if (d.year === rocYear) {
        totals[e.subject] = (totals[e.subject] ?? 0) + d.amount;
      }
    }
  }
  return totals;
}

/**
 * @typedef {Object} BudgetRow
 * @property {Subject} subject
 * @property {number} budget
 * @property {number} actual
 * @property {number} diff 實際 − 預算
 */

/**
 * 收支決算表內容。
 * @param {readonly Subject[]} subjects
 * @param {Record<string, number>} budget
 * @param {readonly Entry[]} entries
 * @param {number} rocYear
 * @returns {{income: BudgetRow[], expense: BudgetRow[], incomeTotal: {budget: number, actual: number}, expenseTotal: {budget: number, actual: number}}}
 */
export function budgetStatement(subjects, budget, entries, rocYear) {
  const totals = subjectTotals(entries, rocYear);
  /**
   * @param {'income'|'expense'} kind
   * @returns {BudgetRow[]}
   */
  const rows = (kind) => subjects
    .filter((s) => s.kind === kind)
    .map((s) => {
      const b = budget[s.code] ?? 0;
      const a = totals[s.code] ?? 0;
      return { subject: s, budget: b, actual: a, diff: a - b };
    })
    .filter((r) => r.budget !== 0 || r.actual !== 0);
  const income = rows('income');
  const expense = rows('expense');
  const sum = (/** @type {BudgetRow[]} */ list) => ({
    budget: list.reduce((s, r) => s + r.budget, 0),
    actual: list.reduce((s, r) => s + r.actual, 0)
  });
  return { income, expense, incomeTotal: sum(income), expenseTotal: sum(expense) };
}

/**
 * @typedef {Object} CashRow
 * @property {string} account
 * @property {number} opening 年初餘額
 * @property {number} income 收入
 * @property {number} expense 支出
 * @property {number} transferIn 轉入
 * @property {number} transferOut 轉出
 * @property {number} closing 年底餘額
 */

/**
 * 現金出納表（依帳戶）。
 * @param {Opening} opening
 * @param {readonly Entry[]} entries
 * @param {readonly string[]} accounts
 * @param {number} rocYear
 * @returns {CashRow[]}
 */
export function cashStatement(opening, entries, accounts, rocYear) {
  const [start, end] = rocYearRange(rocYear);
  const before = accountBalances(opening, entries, accounts, addDays(start, -1));
  return accounts.map((account) => {
    const row = { account, opening: before[account], income: 0, expense: 0, transferIn: 0, transferOut: 0, closing: 0 };
    for (const e of entries) {
      const d = cashDate(e);
      if (!d || d <= opening.date || d < start || d > end) {
        continue;
      }
      const v = accountEffect(e, account);
      if (v === 0) {
        continue;
      }
      if (e.kind === 'transfer') {
        if (v > 0) {
          row.transferIn += v;
        } else {
          row.transferOut -= v;
        }
      } else if (v > 0) {
        row.income += v;
      } else {
        row.expense -= v;
      }
    }
    row.closing = row.opening + row.income - row.expense + row.transferIn - row.transferOut;
    return row;
  });
}

/**
 * ISO 日期加減天數。
 * @param {string} iso
 * @param {number} days
 * @returns {string}
 */
export function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/**
 * @typedef {Object} GrantItemStatus
 * @property {GrantItem} item
 * @property {number} spent
 * @property {number} remaining
 * @property {number} rate 執行率 0–1（核定為 0 時為 0）
 */

/**
 * @typedef {Object} GrantStatus
 * @property {GrantItemStatus[]} items
 * @property {number} spent 補助經費已支用
 * @property {number} unassigned 沒有選補助項目的支出
 * @property {number} disbursed 已撥款（補助收入扣除已繳回）
 * @property {number} refunded 已繳回
 * @property {number} receivable 應收補助款（已支用但未撥款，結案歸墊時）
 * @property {number} surplus 結餘（已撥款超過可報支金額時應繳回）
 * @property {number} overApproved 超過核定總額、需由學會自行負擔的金額
 * @property {string} reportDue 結報期限
 * @property {string} resultDue 成果報告期限
 */

/**
 * 補助案執行情形。
 * @param {Grant} grant
 * @param {readonly Entry[]} entries
 * @returns {GrantStatus}
 */
export function grantStatus(grant, entries) {
  const valid = entries.filter((e) => e.status !== 'void' && e.fund === grant.id);
  const own = valid.filter((e) => e.kind === 'expense' && e.grantItem !== REFUND_ITEM);
  const refunded = valid.filter((e) => e.kind === 'expense' && e.grantItem === REFUND_ITEM).reduce((s, e) => s + e.amount, 0);
  const items = grant.items.map((item) => {
    const spent = own.filter((e) => e.grantItem === item.code).reduce((s, e) => s + e.amount, 0);
    return { item, spent, remaining: item.approved - spent, rate: item.approved > 0 ? spent / item.approved : 0 };
  });
  const spent = own.reduce((s, e) => s + e.amount, 0);
  const assigned = items.reduce((s, i) => s + i.spent, 0);
  const disbursed = valid.filter((e) => e.kind === 'income').reduce((s, e) => s + e.amount, 0) - refunded;
  const claimable = Math.min(spent, grant.approvedAmount);
  return {
    items,
    spent,
    unassigned: spent - assigned,
    disbursed,
    refunded,
    receivable: Math.max(0, claimable - disbursed),
    surplus: Math.max(0, disbursed - claimable),
    overApproved: Math.max(0, spent - grant.approvedAmount),
    reportDue: grant.periodEnd ? addMonths(grant.periodEnd, 3) : '',
    resultDue: grant.periodEnd ? addMonths(grant.periodEnd, 2) : ''
  };
}

/**
 * 距離期限幾天（負數為已逾期）。
 * @param {string} dueIso
 * @param {string} todayIsoStr
 * @returns {number}
 */
export function daysLeft(dueIso, todayIsoStr) {
  return daysBetween(todayIsoStr, dueIso);
}

/**
 * @typedef {Object} BalanceSheet
 * @property {{name: string, amount: number}[]} assets
 * @property {{name: string, amount: number}[]} liabilities
 * @property {number} assetTotal
 * @property {number} liabilityTotal
 * @property {number} fund 基金暨餘絀（資產 − 負債）
 */

/**
 * 資產負債表（簡易）。
 * @param {Opening} opening
 * @param {readonly Entry[]} entries
 * @param {readonly Grant[]} grants
 * @param {readonly Subject[]} subjects
 * @param {readonly string[]} accounts
 * @param {string} asOfIso
 * @returns {BalanceSheet}
 */
export function balanceSheet(opening, entries, grants, subjects, accounts, asOfIso) {
  const upTo = entries.filter((e) => e.status !== 'void' && isValidIso(e.date) && e.date > opening.date && e.date <= asOfIso);
  const cash = accountBalances(opening, entries, accounts, asOfIso);
  /** @type {{name: string, amount: number}[]} */
  const assets = accounts.map((a) => ({ name: a, amount: cash[a] }));
  /** @type {{name: string, amount: number}[]} */
  const liabilities = [];

  for (const oa of opening.assets) {
    const used = upTo.filter((e) => e.kind === 'adjust' && e.assetKey === oa.key).reduce((s, e) => s + e.amount, 0);
    const sub = subjects.find((s) => s.kind === 'balance' && s.name.startsWith(oa.key));
    const moved = sub ? balanceSubjectNet(upTo, sub.code) : 0;
    assets.push({ name: oa.key, amount: oa.amount - used - moved });
  }
  for (const s of subjects.filter((x) => x.kind === 'balance')) {
    if (opening.assets.some((oa) => s.name.startsWith(oa.key))) {
      continue;
    }
    const net = balanceSubjectNet(upTo, s.code);
    if (net === 0) {
      continue;
    }
    if (s.side === 'asset') {
      assets.push({ name: s.name, amount: -net });
    } else {
      liabilities.push({ name: s.name, amount: net });
    }
  }
  for (const g of grants) {
    const st = grantStatus(g, upTo);
    const net = Math.min(st.spent, g.approvedAmount) - st.disbursed;
    if (net > 0) {
      assets.push({ name: `應收補助款（${g.name}）`, amount: net });
    } else if (net < 0) {
      liabilities.push({ name: `預收補助款（${g.name}）`, amount: -net });
    }
  }
  const asOfYear = rocYearOf(asOfIso);
  const deferred = upTo.reduce((t, e) => t + (e.deferrals ?? []).filter((d) => d.year > asOfYear).reduce((x, d) => x + d.amount, 0), 0);
  if (deferred > 0) {
    liabilities.push({ name: '預收收入（預繳會費等）', amount: deferred });
  }
  const advances = upTo.filter((e) => e.kind === 'expense' && e.advance && (!e.advance.repaidOn || e.advance.repaidOn > asOfIso));
  const owed = advances.reduce((s, e) => s + e.amount, 0);
  if (owed > 0) {
    liabilities.push({ name: '應付代墊款', amount: owed });
  }
  const assetTotal = assets.reduce((s, a) => s + a.amount, 0);
  const liabilityTotal = liabilities.reduce((s, a) => s + a.amount, 0);
  return { assets, liabilities, assetTotal, liabilityTotal, fund: assetTotal - liabilityTotal };
}

/**
 * 資產負債類科目的淨額：收入方向為正、支出方向為負。
 * @param {readonly Entry[]} entries
 * @param {string} code
 * @returns {number}
 */
function balanceSubjectNet(entries, code) {
  let net = 0;
  for (const e of entries) {
    if (e.subject !== code) {
      continue;
    }
    if (e.kind === 'income') {
      net += e.amount;
    } else if (e.kind === 'expense') {
      net -= e.amount;
    }
  }
  return net;
}

// ───────────── 交易明細解析 ─────────────

/**
 * @typedef {Object} ImportRow
 * @property {string} account
 * @property {string} date ISO
 * @property {string} time HH:MM:SS 或空字串
 * @property {number} amount 正數
 * @property {'in'|'out'} direction
 * @property {number|null} balance 交易後餘額
 * @property {string} summary 摘要／交易內容
 * @property {string} ref 對方帳號、銀行等
 * @property {string} memo 附言
 * @property {string} importKey
 */

const DATE_RE = /^\d{3}\/\d{1,2}\/\d{1,2}$/u;
const TIME_RE = /^\d{1,2}:\d{2}:\d{2}$/u;
const AMOUNT_RE = /^[+-]?\d{1,3}(,\d{3})*(\.\d+)?$|^[+-]?\d{1,7}(\.\d+)?$/u;

/**
 * 把貼上的文字切成欄位。
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  return text
    .replace(/\u00a0/gu, ' ')
    .split(/\t|\r?\n/u)
    .flatMap((t) => {
      const s = t.trim();
      const m = /^(\d{3}\/\d{1,2}\/\d{1,2})\s+(\d{1,2}:\d{2}:\d{2})$/u.exec(s);
      return m ? [m[1], m[2]] : [s];
    })
    .filter((t) => t !== '');
}

/**
 * 金額字串轉整數。
 * @param {string} s
 * @returns {number}
 */
function toAmount(s) {
  return Math.round(Number(s.replace(/[,+]/gu, '')));
}

/**
 * 是否像是對方帳號、銀行或代碼。
 * @param {string} t
 * @returns {boolean}
 */
function looksLikeRef(t) {
  return /\*/u.test(t)
    || /^\d{3}\S*(銀行|郵局|信合社|農會|漁會|商銀|富邦|國泰|中信)/u.test(t)
    || /^\d{6,}[\d-]*$/u.test(t.replace(/\s/gu, ''))
    || /^\d{3}\d*-\d+/u.test(t)
    || /^[A-Z]{2}-\d+$/u.test(t);
}

/**
 * 解析郵局存簿「交易明細」複製下來的文字。
 * 欄位：交易日期、交易時間、摘要、沖銷記號、提款金額、存款金額、結存金額、備註、附言。
 * 收支方向依結存金額的增減判斷；「續上一筆」併入前一筆。
 * @param {string} text
 * @param {string} account
 * @returns {ImportRow[]}
 */
export function parsePassbook(text, account) {
  const tokens = tokenize(text);
  /** @type {string[][]} */
  const chunks = [];
  for (let i = 0; i < tokens.length; i += 1) {
    if (DATE_RE.test(tokens[i]) && TIME_RE.test(tokens[i + 1] ?? '')) {
      chunks.push([tokens[i], tokens[i + 1]]);
      i += 1;
    } else if (chunks.length > 0) {
      chunks[chunks.length - 1].push(tokens[i]);
    }
  }
  /** @type {ImportRow[]} */
  const rows = [];
  let prevBalance = /** @type {number|null} */ (null);
  for (const chunk of chunks) {
    const [d, time, ...rest] = chunk;
    const date = parseDateInput(d);
    if (!date) {
      continue;
    }
    const summary = (rest.shift() ?? '').replace(/\s+/gu, '');
    const numbers = [];
    const texts = [];
    for (const t of rest) {
      if (AMOUNT_RE.test(t) && !looksLikeRef(t)) {
        numbers.push(toAmount(t));
      } else {
        texts.push(t);
      }
    }
    const refs = texts.filter(looksLikeRef);
    const memos = texts.filter((t) => !looksLikeRef(t));
    const balance = numbers.length > 0 ? numbers[numbers.length - 1] : null;
    const amount = numbers.length > 1 ? Math.max(...numbers.slice(0, -1)) : 0;
    if (summary.startsWith('續上一筆') && rows.length > 0) {
      const last = rows[rows.length - 1];
      last.ref = [last.ref, ...refs].filter(Boolean).join(' ');
      last.memo = [last.memo, ...memos].filter(Boolean).join(' ');
      continue;
    }
    if (amount === 0) {
      prevBalance = balance ?? prevBalance;
      continue;
    }
    let direction = /** @type {'in'|'out'} */ ('in');
    if (balance !== null && prevBalance !== null) {
      direction = balance - prevBalance < 0 ? 'out' : 'in';
    } else if (/提|轉出|轉帳支出|扣|費$|手續費|付/u.test(summary) && !/轉入|利息|存/u.test(summary)) {
      direction = 'out';
    }
    rows.push({
      account,
      date,
      time,
      amount,
      direction,
      balance,
      summary,
      ref: refs.join(' '),
      memo: memos.join(' '),
      importKey: `${account}|${date}|${time}|${amount}|${balance ?? ''}`
    });
    prevBalance = balance;
  }
  return rows;
}

/**
 * 解析郵政劃撥「詳情單」或交易明細複製下來的文字。
 * 列的格式：序號、交易日期、交易內容、交易次數、＋／－、收付金額。
 * 「續上一筆」的內容併入前一筆的附言。
 * @param {string} text
 * @param {string} account
 * @returns {ImportRow[]}
 */
export function parseGiro(text, account) {
  const tokens = tokenize(text);
  /** @type {ImportRow[]} */
  const rows = [];
  let slip = '';
  let seq = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    const slipMatch = /詳情單編號[：:]\s*(\d+)/u.exec(t) || (/詳情單編號/u.test(t) && /^\d+$/u.test(tokens[i + 1] ?? '') ? [t, tokens[i + 1]] : null);
    if (slipMatch) {
      slip = slipMatch[1];
      seq = 0;
      continue;
    }
    if (!DATE_RE.test(t)) {
      continue;
    }
    const date = parseDateInput(t);
    if (!date) {
      continue;
    }
    let j = i + 1;
    while (j < tokens.length && !/^[+\-－−]$/u.test(tokens[j]) && !DATE_RE.test(tokens[j])) {
      j += 1;
    }
    if (j >= tokens.length || DATE_RE.test(tokens[j]) || !AMOUNT_RE.test(tokens[j + 1] ?? '')) {
      continue;
    }
    const contentTokens = tokens.slice(i + 1, j);
    if (contentTokens.length > 1 && /^\d+$/u.test(contentTokens[contentTokens.length - 1])) {
      contentTokens.pop();
    }
    const content = contentTokens.join(' ').trim();
    const amount = toAmount(tokens[j + 1]);
    const direction = tokens[j] === '+' ? 'in' : 'out';
    seq += 1;
    i = j + 1;
    if (content.startsWith('續上一筆') && rows.length > 0) {
      const last = rows[rows.length - 1];
      last.memo = [last.memo, content.replace(/^續上一筆\s*/u, '')].filter(Boolean).join(' ');
      continue;
    }
    if (amount === 0) {
      continue;
    }
    const refMatch = /\s(\d[\d-]{4,})$/u.exec(content);
    rows.push({
      account,
      date,
      time: '',
      amount,
      direction,
      balance: null,
      summary: refMatch ? content.slice(0, refMatch.index).trim() : content,
      ref: refMatch ? refMatch[1] : '',
      memo: '',
      importKey: slip ? `${account}|單${slip}|${seq}` : `${account}|${date}|${content}|${direction}${amount}`
    });
  }
  return rows;
}

/**
 * @typedef {Object} Suggestion
 * @property {EntryKind} kind
 * @property {string} subject
 * @property {string} toAccount
 * @property {string} memberKey
 * @property {string} counterparty
 * @property {string} summary
 * @property {string} voucherType
 */

/**
 * 依內容猜科目與會員。
 * @param {ImportRow} row
 * @param {readonly {key: string, name: string}[]} members
 * @param {Record<string, string>} payerMap 對方帳號 → 姓名或會員系統編號
 * @param {readonly string[]} accounts
 * @returns {Suggestion}
 */
export function suggestForRow(row, members, payerMap, accounts) {
  const text = `${row.summary} ${row.memo}`;
  /** @type {Suggestion} */
  const s = {
    kind: row.direction === 'in' ? 'income' : 'expense',
    subject: '',
    toAccount: '',
    memberKey: '',
    counterparty: '',
    summary: [row.summary, row.memo].filter(Boolean).join(' ').slice(0, 100),
    voucherType: row.account.includes('劃撥') ? '劃撥存款單' : '轉帳／存簿紀錄'
  };
  const mapped = row.ref ? payerMap[normalizeRef(row.ref)] : undefined;
  if (mapped) {
    const m = members.find((x) => x.key === mapped);
    s.memberKey = m ? m.key : '';
    s.counterparty = m ? m.name : mapped;
  }
  const named = members
    .filter((m) => m.name.length >= 2 && text.replace(/\s/gu, '').includes(m.name))
    .sort((a, b) => b.name.length - a.name.length || b.key.localeCompare(a.key))[0];
  if (named && !s.memberKey) {
    s.memberKey = named.key;
    s.counterparty = named.name;
  }
  if (/利\s*息/u.test(text)) {
    s.subject = 'I2';
    s.summary = `${row.account}利息`;
    s.voucherType = '轉帳／存簿紀錄';
  } else if (/手續費/u.test(text)) {
    s.subject = FEE_SUBJECT;
    s.summary = row.summary;
  } else if (row.direction === 'in' && /展/u.test(text)) {
    s.subject = 'I3';
  } else if (row.direction === 'in' && /學報|審查|刊登|投稿|寄稿|稿/u.test(text)) {
    s.subject = 'I4';
  } else if (row.direction === 'in' && (/會費|年費|入會/u.test(text) || s.memberKey)) {
    s.subject = 'I1';
  } else if (row.direction === 'out' && /提款|提現/u.test(text) && accounts.includes('現金袋')) {
    s.kind = 'transfer';
    s.toAccount = '現金袋';
  }
  return s;
}

/**
 * 正規化對方帳號（去掉空白與遮罩外的符號），作為帳號對應的鍵。
 * @param {string} ref
 * @returns {string}
 */
export function normalizeRef(ref) {
  return ref.replace(/\s+/gu, ' ').trim();
}

/**
 * 依日期與天數算出到期狀態文字。
 * @param {string} dueIso
 * @param {string} todayIsoStr
 * @returns {string}
 */
export function dueText(dueIso, todayIsoStr) {
  if (!dueIso) {
    return '';
  }
  const n = daysLeft(dueIso, todayIsoStr);
  return n < 0 ? `已逾期 ${-n} 天` : n === 0 ? '今天到期' : `剩 ${n} 天`;
}

// ───────────── 金額國字大寫 ─────────────

const DIGITS = '零壹貳參肆伍陸柒捌玖';
const UNITS = ['', '拾', '佰', '仟'];
const BIG = ['', '萬', '億', '兆'];

/**
 * 金額轉國字大寫，例如 2500 → 貳仟伍佰元整。
 * @param {number} n
 * @returns {string}
 */
export function toChineseAmount(n) {
  if (!Number.isInteger(n) || n < 0) {
    return '';
  }
  if (n === 0) {
    return '零元整';
  }
  const groups = [];
  let rest = n;
  while (rest > 0) {
    groups.push(rest % 10000);
    rest = Math.floor(rest / 10000);
  }
  let out = '';
  let needZero = false;
  for (let g = groups.length - 1; g >= 0; g -= 1) {
    const value = groups[g];
    if (value === 0) {
      needZero = out !== '';
      continue;
    }
    if (needZero || (out !== '' && value < 1000)) {
      out += '零';
    }
    needZero = false;
    let part = '';
    let zero = false;
    for (let i = 3; i >= 0; i -= 1) {
      const d = Math.floor(value / 10 ** i) % 10;
      if (d === 0) {
        zero = part !== '';
      } else {
        if (zero) {
          part += '零';
        }
        part += DIGITS[d] + UNITS[i];
        zero = false;
      }
    }
    out += part + BIG[g];
  }
  return `${out}元整`;
}


/**
 * @typedef {Object} WithholdingRow
 * @property {string} payee
 * @property {string} type
 * @property {number} gross
 * @property {number} tax
 * @property {number} nhi
 * @property {number} count
 * @property {string[]} nos
 */

/**
 * 某年度扣繳彙總（依受款人＋所得類別），隔年 1 月申報扣繳憑單用。
 * @param {readonly Entry[]} entries
 * @param {number} rocYear
 * @returns {WithholdingRow[]}
 */
export function withholdingSummary(entries, rocYear) {
  const [start, end] = rocYearRange(rocYear);
  /** @type {Map<string, WithholdingRow>} */
  const map = new Map();
  for (const e of entries) {
    if (e.status === 'void' || !e.withholding || e.date < start || e.date > end) {
      continue;
    }
    const key = `${e.counterparty}\u0000${e.withholding.type}`;
    const row = map.get(key) ?? { payee: e.counterparty, type: e.withholding.type, gross: 0, tax: 0, nhi: 0, count: 0, nos: [] };
    row.gross += e.withholding.gross;
    row.tax += e.withholding.tax;
    row.nhi += e.withholding.nhi;
    row.count += 1;
    row.nos.push(e.no);
    map.set(key, row);
  }
  return [...map.values()].sort((a, b) => a.type.localeCompare(b.type) || a.payee.localeCompare(b.payee, 'zh-Hant'));
}

/**
 * @typedef {Object} ProjectRow
 * @property {string} project
 * @property {number} income
 * @property {number} expense
 * @property {number} net
 * @property {number} grantExpense 其中補助款支出
 * @property {Entry[]} entries
 */

/**
 * 活動結算：依「專案／活動」彙總收入與支出（不含轉帳、調整、作廢）。
 * @param {readonly Entry[]} entries
 * @param {number|null} rocYear null＝全部年度
 * @returns {ProjectRow[]}
 */
export function projectSummary(entries, rocYear) {
  const [start, end] = rocYear === null ? ['0000-00-00', '9999-99-99'] : rocYearRange(rocYear);
  /** @type {Map<string, ProjectRow>} */
  const map = new Map();
  for (const e of entries) {
    if (e.status === 'void' || !e.project || (e.kind !== 'income' && e.kind !== 'expense') || e.date < start || e.date > end) {
      continue;
    }
    const row = map.get(e.project) ?? { project: e.project, income: 0, expense: 0, net: 0, grantExpense: 0, entries: [] };
    if (e.kind === 'income') {
      row.income += e.amount;
    } else {
      row.expense += e.amount;
      if (e.fund) {
        row.grantExpense += e.amount;
      }
    }
    row.net = row.income - row.expense;
    row.entries.push(e);
    map.set(e.project, row);
  }
  return [...map.values()].sort((a, b) => a.project.localeCompare(b.project, 'zh-Hant'));
}

/**
 * @typedef {Object} Deadline
 * @property {string} date ISO
 * @property {string} title
 * @property {string} [href] 站內連結（相對路徑）
 */

/**
 * 年度行事曆：補助案期限、扣繳申報、所得稅結算申報、自訂事項。
 * 法定期限以當年度主管機關公告為準，這裡只是提醒。
 * @param {readonly Grant[]} grants
 * @param {{date: string, title: string}[]} custom
 * @param {number} rocYear
 * @returns {Deadline[]}
 */
export function yearDeadlines(grants, custom, rocYear) {
  const ad = rocYear + 1911;
  /** @type {Deadline[]} */
  const list = [
    { date: `${ad}-01-31`, title: `申報 ${rocYear - 1} 年度各類所得扣繳憑單（講師費、出席費等）`, href: 'html/reports.html#withholding' },
    { date: `${ad}-05-31`, title: `機關團體 ${rocYear - 1} 年度所得稅結算申報（依當年規定確認）` }
  ];
  for (const g of grants) {
    if (g.status === '已結案' || !g.periodEnd) {
      continue;
    }
    const href = `html/grant.html?id=${encodeURIComponent(g.id)}`;
    if (g.payMode === '結案歸墊' && g.periodStart) {
      const half = addMonths(g.periodStart, 6);
      if (half < g.periodEnd) {
        list.push({ date: half, title: `${g.name}：可辦理上半年經費結報（歸墊）`, href });
      }
    }
    list.push({ date: addMonths(g.periodEnd, 2), title: `${g.name}：期末（成果）報告線上繳交期限`, href });
    list.push({ date: addMonths(g.periodEnd, 3), title: `${g.name}：經費結報期限`, href });
  }
  for (const c of custom) {
    if (isValidIso(c.date)) {
      list.push({ date: c.date, title: c.title });
    }
  }
  return list.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * iCalendar（.ics）內容，可匯入 Google 日曆。全天事件，前 7 天提醒。
 * @param {readonly Deadline[]} items
 * @param {string} stamp UTC 時間戳，例如 20261223T000000Z
 * @returns {string}
 */
export function icsCalendar(items, stamp) {
  const esc = (/** @type {string} */ s) => s.replace(/[\\;,]/gu, (c) => `\\${c}`).replace(/\r?\n/gu, '\\n');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//memberInfo//ZH', 'CALSCALE:GREGORIAN'];
  for (const [i, d] of items.entries()) {
    const day = d.date.replace(/-/gu, '');
    const next = addDays(d.date, 1).replace(/-/gu, '');
    lines.push('BEGIN:VEVENT', `UID:${day}-${i}-${crc32Hex(d.title)}@memberInfo`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`, `SUMMARY:${esc(d.title)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(d.title)}`, 'TRIGGER:-P7D', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * 簡單雜湊（事件 UID 用）。
 * @param {string} s
 * @returns {string}
 */
function crc32Hex(s) {
  let h = 0;
  for (const ch of s) {
    h = (Math.imul(h, 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return h.toString(16);
}

/**
 * @typedef {Object} Reconciliation 對帳紀錄
 * @property {string} date 對帳日（ISO）
 * @property {string} account
 * @property {number} actual 實際餘額（存簿、劃撥對帳單或現金點算）
 * @property {number} book 當時帳面餘額
 * @property {string} note
 * @property {string} at 記錄時間（ISO）
 */

/**
 * 最近一次對帳距今幾天（沒有紀錄為 Infinity）。
 * @param {readonly Reconciliation[]} list
 * @param {string} todayIsoStr
 * @returns {number}
 */
export function daysSinceReconcile(list, todayIsoStr) {
  const last = [...list].map((r) => r.date).sort().at(-1);
  return last ? daysBetween(last, todayIsoStr) : Number.POSITIVE_INFINITY;
}

/**
 * 手續費年度統計（依類型）。摘要有「手續費、匯費、電報費」但沒標類型的列為「未分類」。
 * @param {readonly Entry[]} entries
 * @param {number} rocYear
 * @returns {{type: string, count: number, amount: number}[]}
 */
export function feeSummary(entries, rocYear) {
  /** @type {Map<string, {type: string, count: number, amount: number}>} */
  const map = new Map();
  for (const e of entries) {
    if (e.status === 'void' || e.kind !== 'expense' || !isValidIso(e.date) || rocYearOf(e.date) !== rocYear) {
      continue;
    }
    const type = e.feeType || (/手續費|匯費|電報費/u.test(e.summary) ? '未分類' : '');
    if (!type) {
      continue;
    }
    const row = map.get(type) ?? { type, count: 0, amount: 0 };
    row.count += 1;
    row.amount += e.amount;
    map.set(type, row);
  }
  const order = ['付款', '收款', '國外', '未分類'];
  return [...map.values()].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
}

/**
 * 入帳金額比應收金額少一點時，猜是不是被扣了手續費。
 * @param {number} received 實收
 * @param {readonly number[]} expected 可能的應收金額（會費、參展費等）
 * @param {number} [max] 最多幾元算手續費
 * @returns {{expected: number, fee: number}|null}
 */
export function guessFeeShortfall(received, expected, max = 100) {
  const hits = [...new Set(expected)].filter((x) => x > received && x - received <= max).sort((a, b) => a - b);
  return hits.length ? { expected: hits[0], fee: hits[0] - received } : null;
}

/**
 * 解析 LINE／簡訊的繳費訊息。
 * @param {string} text
 * @param {readonly {key: string, name: string}[]} members
 * @param {Date} [now]
 * @returns {{date: string, amount: number|null, counterparty: string, memberKey: string, last5: string, subject: string, summary: string}}
 */
export function parseLineMessage(text, members, now = new Date()) {
  const t = text.replace(/[０-９]/gu, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/，/gu, ',');
  const amountMatch = t.match(/(?:NT\$?|\$|新台幣|台幣)?\s*(\d{1,3}(?:,\d{3})+|\d{3,7})\s*(?:元|塊)/u) ?? t.match(/(?:NT\$|\$)\s*(\d{1,3}(?:,\d{3})+|\d{3,7})/u);
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/gu, '')) : null;
  const last5Match = t.match(/(?:末|後)\s*[五5]\s*碼\D{0,4}(\d{5})/u) ?? t.match(/(?:帳號|帳戶)\D{0,6}(\d{5})(?!\d)/u);
  let date = '';
  const roc = t.match(/(\d{2,3})\s*[./年]\s*(\d{1,2})\s*[./月]\s*(\d{1,2})/u);
  const md = t.match(/(?<![\d.])(\d{1,2})\s*[/月]\s*(\d{1,2})\s*(?:日|號)?/u);
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  if (roc) {
    const y = Number(roc[1]);
    date = `${y > 1911 ? y : y + 1911}-${pad(Number(roc[2]))}-${pad(Number(roc[3]))}`;
  } else if (md) {
    const m = Number(md[1]);
    const d = Number(md[2]);
    let y = now.getFullYear();
    if (m > now.getMonth() + 2) {
      y -= 1;
    }
    date = `${y}-${pad(m)}-${pad(d)}`;
  }
  if (date && !isValidIso(date)) {
    date = '';
  }
  const flat = t.replace(/\s/gu, '');
  const member = [...members].filter((m) => m.name.length >= 2 && flat.includes(m.name)).sort((a, b) => b.name.length - a.name.length)[0];
  const named = member ? member.name : (t.match(/我是\s*([\u4e00-\u9fff]{2,4}?)(?=[,，。、\s]|老師|同學|$)/u)?.[1] ?? '');
  const subject = /展/u.test(t) ? 'I3' : /學報|審查|刊登|稿/u.test(t) ? 'I4' : /會費|年費|入會/u.test(t) || member ? 'I1' : '';
  const label = subject === 'I1' ? (/入會/u.test(t) ? '入會費及常年會費' : '常年會費') : subject === 'I3' ? '參展費' : subject === 'I4' ? '學報審查及刊登費' : '收入';
  return {
    date, amount, counterparty: named, memberKey: member ? member.key : '', last5: last5Match ? last5Match[1] : '', subject,
    summary: `${named ? `${named} ` : ''}${label}`.slice(0, 100)
  };
}
