/**
 * 電子收據：編號、驗證碼、檢查、預設內容、宣告文字。這裡只放計算，不碰畫面和資料庫，方便測試。
 *
 * 規則：
 * - 收據號依「開立日期的民國年」連續編號，例如 E116-0001（E 表示電子收據，和紙本收據本分開）；作廢的號碼保留，不會再用。
 * - 開立後內容不能修改；寫錯就作廢後重開。弄丟了用原號碼「補發」。
 * - 收據一定要對應到已登記的收入，金額不能超過那些收入還沒開收據的部分。
 */
import { rocYearOf } from './dates.js';

/** @typedef {import('./finance.js').Entry} Entry */
/** @typedef {import('./logic.js').Member} Member */

/**
 * @typedef {Object} ReceiptItem
 * @property {string} cat 品項類別（RECEIPT_CATEGORIES 之一）
 * @property {string} text 說明，例如「2026 韓國秋季展」「116 年度」
 * @property {number} amount
 */

/**
 * @typedef {Object} ReceiptOrg 開立當時的學會資料（之後學會搬家或換負責人，舊收據仍顯示當時資料）
 * @property {string} name
 * @property {string} nameEn
 * @property {string} taxId
 * @property {string} address
 * @property {string} phone
 * @property {string} email
 * @property {string} handler 經手人
 * @property {string} stampTaxNote
 * @property {number} w 收據寬（公釐）
 * @property {number} h 收據高（公釐）
 */

/**
 * @typedef {Object} Receipt
 * @property {string} id 文件 ID，例如 RE116-0001
 * @property {string} no 收據號，例如 E116-0001
 * @property {string} date 開立日期（ISO）
 * @property {string} title 抬頭（學校或個人）
 * @property {string} titleTaxId 抬頭統一編號，可空白
 * @property {string} payer 繳款人（例如代表學校繳費的老師），可空白
 * @property {ReceiptItem[]} items
 * @property {number} total
 * @property {string} payMethod 收款方式
 * @property {string} paidOn 收款日期（ISO）
 * @property {string[]} entryIds 對應的收入紀錄
 * @property {string} memberKey
 * @property {string} note 印在收據上的備註
 * @property {string} email 寄送對象
 * @property {string} verify 驗證碼
 * @property {ReceiptOrg} org
 * @property {'issued'|'void'} status
 * @property {string} voidReason
 * @property {number} reissues 補發次數
 * @property {{at: string, reason: string}[]} reissueLog
 * @property {string} driveId 雲端硬碟存根聯 PDF
 * @property {string} sentAt 標記寄出的時間（ISO）
 * @property {string} sentTo
 * @property {{at: string, kind: string}[]} outputs 下載、分享紀錄
 * @property {string} createdAt
 * @property {string} createdBy
 * @property {string} updatedAt
 * @property {string} updatedBy
 * @property {number} rev
 */

/** 收據上固定列出的品項（照紙本收據）。 */
export const RECEIPT_CATEGORIES = Object.freeze(['入會費', '常年會費', '作品／論文審查費', '作品／論文刊登費', '作品運送費']);
/** 其他品項。 */
export const OTHER_CATEGORY = '其他';
/** 固定品項下面的空白行數（其他品項、繳款人各占一行）。 */
export const EXTRA_ROWS = 3;

export const RECEIPT_PAY_METHODS = Object.freeze(['郵政劃撥', '匯款／轉帳', '現金', '支票']);

/** 開立後還能改的欄位（其餘欄位鎖定）。Firestore 規則也有同樣的限制。 */
export const MUTABLE_FIELDS = Object.freeze(['status', 'voidReason', 'reissues', 'reissueLog', 'driveId', 'sentAt', 'sentTo', 'email', 'outputs']);

const VERIFY_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * 產生驗證碼（8 碼，去掉容易看錯的 0/O、1/I）。
 * @param {(n: number) => Uint8Array} [random]
 * @returns {string} 例如 7KQM-3PXA
 */
export function makeVerifyCode(random = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = random(8);
  let out = '';
  for (let i = 0; i < 8; i += 1) {
    out += VERIFY_CHARS[bytes[i] % VERIFY_CHARS.length];
    if (i === 3) {
      out += '-';
    }
  }
  return out;
}

/**
 * 下一個收據號。
 * @param {readonly Receipt[]} receipts
 * @param {number} rocYear
 * @param {number} [offset] 批次開立時的第幾張（0 起算）
 * @returns {string} 例如 E116-0001
 */
export function nextReceiptNo(receipts, rocYear, offset = 0) {
  const prefix = `E${rocYear}-`;
  const max = Math.max(0, ...receipts.filter((r) => r.no.startsWith(prefix)).map((r) => Number(r.no.slice(prefix.length)) || 0));
  return `${prefix}${String(max + 1 + offset).padStart(4, '0')}`;
}

/**
 * 收據號 → 文件 ID。
 * @param {string} no
 * @returns {string}
 */
export function receiptId(no) {
  return `R${no}`;
}

/**
 * 收據號的民國年。
 * @param {string} no
 * @returns {number}
 */
export function receiptYear(no) {
  return Number(/^E(\d+)-/u.exec(no)?.[1] ?? 0);
}

/**
 * 驗證統一編號（含檢查碼，適用 112 年 4 月起的新規則）。
 * @param {string} id
 * @returns {boolean}
 */
export function isValidTaxId(id) {
  if (!/^\d{8}$/u.test(id)) {
    return false;
  }
  const weights = [1, 2, 1, 2, 1, 2, 4, 1];
  let sum = 0;
  for (let i = 0; i < 8; i += 1) {
    const p = Number(id[i]) * weights[i];
    const digits = Math.floor(p / 10) + (p % 10);
    sum += digits >= 10 ? 1 : digits; // 第 7 碼為 7 時 7×4=28 → 10 → 1（也可視為 0）
  }
  return sum % 5 === 0 || (id[6] === '7' && (sum - 1) % 5 === 0);
}

/**
 * 帳戶 → 收款方式。
 * @param {string} account
 * @returns {string}
 */
export function payMethodForAccount(account) {
  if (account === '郵政劃撥') {
    return '郵政劃撥';
  }
  if (account === '現金袋') {
    return '現金';
  }
  return '匯款／轉帳';
}

/**
 * 從文字猜品項類別。
 * @param {string} text
 * @returns {string}
 */
export function guessCategory(text) {
  if (/入會費/u.test(text)) {
    return '入會費';
  }
  if (/會費/u.test(text)) {
    return '常年會費';
  }
  if (/審查/u.test(text)) {
    return '作品／論文審查費';
  }
  if (/刊登|參展|展覽|報名|投稿/u.test(text)) {
    return '作品／論文刊登費';
  }
  if (/運送|運費|寄送/u.test(text)) {
    return '作品運送費';
  }
  return OTHER_CATEGORY;
}

/**
 * 某筆收入對應的品項：會費用會員繳費紀錄，其他用摘要猜類別。
 * @param {Entry} e
 * @param {readonly Member[]} members
 * @returns {ReceiptItem[]}
 */
export function itemsForEntry(e, members) {
  const m = e.memberKey ? members.find((x) => x.key === e.memberKey) : undefined;
  const payments = m ? m.payments.filter((p) => p.ledgerId === e.id && p.amount) : [];
  if (m && payments.length > 0) {
    const listed = payments.map((p) => ({ cat: p.item, text: `${p.year} 年度${p.category}`, amount: /** @type {number} */ (p.amount) }));
    const rest = e.amount - listed.reduce((s, x) => s + x.amount, 0);
    return rest > 0 ? [...listed, { cat: guessCategory(e.summary), text: e.summary, amount: rest }] : listed;
  }
  const cat = guessCategory(e.summary);
  return [{ cat, text: cat === OTHER_CATEGORY ? e.summary : (e.project || e.summary), amount: e.amount }];
}

/**
 * 每筆收入已經開過收據的金額（不含作廢）。
 * 一張收據對應多筆收入時，依收入順序分配金額。
 * @param {readonly Receipt[]} receipts
 * @param {readonly Entry[]} ledger
 * @param {string} [exceptId]
 * @returns {Map<string, number>}
 */
export function receiptedAmounts(receipts, ledger, exceptId = '') {
  /** @type {Map<string, number>} */
  const map = new Map();
  const sorted = [...receipts].sort((a, b) => a.no.localeCompare(b.no));
  for (const r of sorted) {
    if (r.status === 'void' || r.id === exceptId) {
      continue;
    }
    let rest = r.total;
    for (const id of r.entryIds) {
      const e = ledger.find((x) => x.id === id);
      const room = Math.max(0, (e?.amount ?? 0) - (map.get(id) ?? 0));
      const take = id === r.entryIds.at(-1) ? rest : Math.min(rest, room);
      map.set(id, (map.get(id) ?? 0) + take);
      rest -= take;
    }
  }
  return map;
}

/**
 * 還沒開（或沒開完）收據的收入。
 * @param {readonly Entry[]} ledger
 * @param {readonly Receipt[]} receipts
 * @param {string} openingDate 期初日，之前的收入不列
 * @returns {{entry: Entry, remaining: number}[]}
 */
export function unreceiptedIncome(ledger, receipts, openingDate) {
  const done = receiptedAmounts(receipts, ledger);
  return ledger
    .filter((e) => e.kind === 'income' && e.status === 'normal' && !e.fund && e.date > openingDate && !['B1', 'B2'].includes(e.subject))
    .map((entry) => ({ entry, remaining: entry.amount - (done.get(entry.id) ?? 0) }))
    .filter((x) => x.remaining > 0)
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date));
}

/**
 * 某筆收入的收據（含作廢）。
 * @param {readonly Receipt[]} receipts
 * @param {string} entryId
 * @returns {Receipt[]}
 */
export function receiptsForEntry(receipts, entryId) {
  return receipts.filter((r) => r.entryIds.includes(entryId)).sort((a, b) => a.no.localeCompare(b.no));
}

/**
 * 收據上「其他品項＋繳款人」要占幾行空白行。
 * @param {Receipt} r
 * @returns {number}
 */
export function extraRowsUsed(r) {
  return r.items.filter((i) => i.cat === OTHER_CATEGORY).length + (r.payer ? 1 : 0);
}

/**
 * 開立前檢查。
 * @param {Receipt} r
 * @param {{ledger: readonly Entry[], receipts: readonly Receipt[], pending?: readonly Receipt[]}} ctx pending：同一批次中排在前面、尚未存檔的收據
 * @returns {{errors: string[], warnings: string[]}}
 */
export function checkReceipt(r, ctx) {
  const errors = [];
  const warnings = [];
  if (!r.date) {
    errors.push('請填開立日期。');
  }
  if (!r.title.trim()) {
    errors.push('請填抬頭（學校名稱或繳款人姓名）。');
  }
  if (r.title.length > 40) {
    errors.push('抬頭最多 40 個字。');
  }
  if (r.titleTaxId && !isValidTaxId(r.titleTaxId)) {
    errors.push(`抬頭統一編號「${r.titleTaxId}」格式或檢查碼不正確。`);
  }
  if (r.items.length === 0) {
    errors.push('至少要勾選一個品項。');
  }
  for (const item of r.items) {
    if (![...RECEIPT_CATEGORIES, OTHER_CATEGORY].includes(item.cat)) {
      errors.push(`品項類別「${item.cat}」不正確。`);
    }
    if (item.cat === OTHER_CATEGORY && !item.text.trim()) {
      errors.push('「其他」品項要寫名稱。');
    }
    if (item.text.length > 30) {
      errors.push(`品項說明「${item.text.slice(0, 10)}…」太長（最多 30 字）。`);
    }
    if (!Number.isInteger(item.amount) || item.amount <= 0) {
      errors.push(`「${item.cat === OTHER_CATEGORY ? item.text : item.cat}」金額要是大於 0 的整數。`);
    }
  }
  if (extraRowsUsed(r) > EXTRA_ROWS) {
    errors.push(`「其他」品項加上繳款人最多 ${EXTRA_ROWS} 行。`);
  }
  if (r.total !== r.items.reduce((s, i) => s + i.amount, 0) || r.total <= 0) {
    errors.push('合計金額要大於 0，且等於各品項加總。');
  }
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(r.email)) {
    errors.push('Email 格式不正確。');
  }

  const linked = r.entryIds.map((id) => ctx.ledger.find((e) => e.id === id));
  if (linked.length === 0) {
    errors.push('請選擇這張收據對應的收入紀錄（收入要先在「收支」登記）。');
  }
  if (linked.some((e) => !e)) {
    errors.push('有對應的收入紀錄找不到，請重新整理頁面。');
  }
  const entries = /** @type {Entry[]} */ (linked.filter(Boolean));
  for (const e of entries) {
    if (e.kind !== 'income') {
      errors.push(`${e.no} 不是收入，不能開收據。`);
    }
    if (e.status === 'void') {
      errors.push(`${e.no} 已作廢，不能開收據。`);
    }
  }
  const done = receiptedAmounts([...ctx.receipts, ...(ctx.pending ?? [])], ctx.ledger, r.id);
  const available = entries.reduce((s, e) => s + Math.max(0, e.amount - (done.get(e.id) ?? 0)), 0);
  if (entries.length > 0 && r.total > available) {
    errors.push(`收據金額 ${r.total.toLocaleString('en-US')} 元超過對應收入還沒開收據的金額 ${available.toLocaleString('en-US')} 元。`);
  } else if (entries.length > 0 && r.total < available) {
    warnings.push(`對應收入還有 ${(available - r.total).toLocaleString('en-US')} 元沒有開收據（分開多張開立時是正常的）。`);
  }
  if (entries.some((e) => (done.get(e.id) ?? 0) > 0)) {
    warnings.push('選擇的收入已經開過收據，請確認不是重複開立。');
  }
  const latest = entries.map((e) => e.date).sort().at(-1) ?? '';
  if (r.date && latest && r.date < latest) {
    errors.push('開立日期不能早於收款日期。');
  }
  if (r.no && r.date && receiptYear(r.no) !== rocYearOf(r.date)) {
    errors.push('收據號年度和開立日期不一致，請重新整理頁面。');
  }
  return { errors, warnings };
}

/**
 * 收據上的宣告文字。
 * @param {Receipt} r
 * @returns {string[]}
 */
export function receiptNotes(r) {
  const notes = [
    '本收據由本會電子開立，學會圖記及負責人章經本會授權以電子影像套印。',
    '本收據可重複列印，同一收據號碼限核銷一次；經塗改無效。'
  ];
  if (r.items.some((i) => i.cat === '入會費' || i.cat === '常年會費')) {
    notes.push('會費非屬捐贈，不得作為所得稅列舉扣除額。');
  }
  if (r.org.stampTaxNote.trim()) {
    notes.push(r.org.stampTaxNote.trim());
  }
  const last = r.reissueLog.at(-1);
  if (r.reissues > 0 && last) {
    notes.push(`本收據為補發（第 ${r.reissues} 次，${toRocShort(last.at.slice(0, 10))}），先前列印之本號收據不得再行核銷。`);
  }
  notes.push(`查驗：收據號碼 ${r.no}、驗證碼 ${r.verify}${r.org.email ? `，可來信 ${r.org.email} 查證` : ''}。`);
  return notes;
}

/**
 * @param {string} iso
 * @returns {string}
 */
function toRocShort(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(iso);
  return m ? `${Number(m[1]) - 1911}/${m[2]}/${m[3]}` : iso;
}

/**
 * 收據檔名（不含副檔名）。
 * @param {Receipt} r
 * @param {'收執聯'|'存根聯'} copy
 * @returns {string}
 */
export function receiptFileName(r, copy) {
  const title = r.title.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 30);
  return `${r.no}_${title}_${r.total}${copy === '存根聯' ? '_存根聯' : ''}${r.reissues > 0 ? `_補發${r.reissues}` : ''}`;
}

/**
 * 寄信或傳訊息的文字。
 * @param {Receipt} r
 * @returns {{subject: string, body: string}}
 */
export function mailText(r) {
  const who = r.payer || r.title;
  return {
    subject: `【${r.org.name}】收據 ${r.no}`,
    body: [
      `${who} 您好：`,
      '',
      `感謝您繳納${r.items.map((i) => (i.cat === OTHER_CATEGORY ? i.text : i.cat)).join('、')}，共新臺幣 ${r.total.toLocaleString('en-US')} 元。`,
      `附件為本會開立的電子收據（收據號碼 ${r.no}），可直接列印核銷；如需補發請告知收據號碼。`,
      '',
      `${r.org.name}${r.org.handler ? ` ${r.org.handler}` : ''} 敬上`
    ].join('\n')
  };
}
