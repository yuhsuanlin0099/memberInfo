/**
 * Firebase 連線、登入與資料讀寫。
 *
 * 省讀取量：
 * - 會員、收支、補助案各一份文件；meta/info 存版本號，每次寫入 +1。
 * - 讀過的資料放在 sessionStorage（關掉分頁就清除）；開頁面只讀版本號，版本相同就用快取。
 *
 * 資料安全：
 * - 每次存檔都用交易（transaction）確認資料沒有被別的裝置改過（rev 版本號），避免互相覆蓋。
 * - 每次新增、修改、作廢、刪除都寫一筆操作紀錄（audit），記錄時間、帳號與改了什麼。
 */
import { normalizeActivity, normalizeIndicator, normalizeDoc, normalizeSubsidy } from './grantwork.js';
import {
  initializeApp, getAuth, setPersistence, browserLocalPersistence, GoogleAuthProvider,
  signInWithPopup, signOut, onAuthStateChanged,
  getFirestore, doc, collection, getDoc, getDocs, writeBatch, increment, serverTimestamp,
  runTransaction, query, where
} from './vendor/firebase.js';
import { firebaseConfig } from './firebase-config.js';
import { DEFAULT_SUBJECTS, ACCOUNTS, GRANT_CHECKLIST } from './finance.js';

/** @typedef {import('./logic.js').Member} Member */
/** @typedef {import('./finance.js').Entry} Entry */
/** @typedef {import('./finance.js').Grant} Grant */
/** @typedef {import('./finance.js').Subject} Subject */
/** @typedef {import('./finance.js').Opening} Opening */
/** @typedef {import('./finance.js').Reconciliation} Reconciliation */
/** @typedef {import('./receipts.js').Receipt} Receipt */

/**
 * @typedef {Object} InboxItem 待整理收據（先拍照，之後再補資料）
 * @property {string} id
 * @property {string} date 拍照或收到的日期（ISO）
 * @property {number|null} amount
 * @property {string} note
 * @property {import('./finance.js').Attachment[]} attachments
 * @property {'open'|'done'|'discarded'} status
 * @property {string} entryId 整理後的收支 ID
 * @property {string} createdAt
 * @property {string} createdBy
 * @property {string} updatedAt
 * @property {string} updatedBy
 * @property {number} rev
 */

/**
 * @typedef {Object} SealImages 印章與 Logo 圖檔（data URL），存在 settings/seal，不放進備份檔
 * @property {string} stamp 學會章
 * @property {string} chairSeal 負責人章
 * @property {string} signature 經手人簽名（可空白）
 * @property {string} logo Logo（空白則用網站內建的 img/logo.png）
 */

/**
 * @typedef {Object} SavedQuery
 * @property {string} name
 * @property {number} prevYears
 * @property {boolean} includeCurrent
 * @property {boolean} fromJoin
 */

/**
 * @typedef {Object} Property 財產
 * @property {string} name
 * @property {string} date
 * @property {number} cost
 * @property {string} location
 * @property {string} note
 */

/**
 * @typedef {Object} Settings
 * @property {Record<string, Record<string, Record<string, number|null>>>} fees 依開始適用年度設定的會費
 * @property {string} feesNote 會費調整依據
 * @property {number} idleMinutes
 * @property {SavedQuery[]} savedQueries
 * @property {string} lastBackupAt 上次手動備份（ISO）
 * @property {string} lastDriveBackupAt 上次備份到雲端硬碟（ISO）
 * @property {Subject[]} subjects 會計科目
 * @property {string[]} accounts 帳戶
 * @property {Opening} opening 期初設定
 * @property {Record<string, Record<string, number>>} budgets 各年度預算（民國年 → 科目代碼 → 金額）
 * @property {Record<string, string>} budgetNotes 各年度預算附註
 * @property {number[]} closedYears 已結帳年度
 * @property {Record<string, string>} payerMap 對方帳號 → 會員系統編號或姓名
 * @property {Property[]} properties 財產清冊
 * @property {string} orgNameEn 英文名稱
 * @property {string} orgAddress 地址（印在收據上）
 * @property {string} orgPhone
 * @property {string} orgEmail 對外 email（收據查驗用）
 * @property {string} receiptHandler 收據經手人姓名
 * @property {{w: number, h: number}} receiptSize 收據尺寸（公釐）
 * @property {string} stampTaxNote 收據上的印花稅註記（空白不印）
 * @property {string} giroAccount 學會劃撥帳號（催繳訊息用，屬公開收款資訊）
 * @property {string} giroName 劃撥戶名
 * @property {Reconciliation[]} reconciliations 每月對帳紀錄
 * @property {{date: string, title: string}[]} calendar 自訂行事曆事項
 * @property {Record<string, string>} remindTemplates 自訂催繳範本（空白用預設）
 * @property {{chair: string, secretary: string, treasurer: string, supervisor: string}} officers 簽名欄上的理事長、秘書長、財務長、常務監事
 * @property {Record<string, Record<string, string>>} reportNotes 會員大會報表的說明文字（民國年 → 鍵 → 文字；空白用自動產生）
 * @property {Record<string, {board: string, supervisor: string, assembly: string}>} approvals 決算審核日期（民國年 → 理監事會、監事審核、會員大會）
 * @property {import('./grantwork.js').DocItem[]} documents 文件櫃（只存雲端硬碟連結）
 * @property {string} docFolderUrl 文件櫃的雲端硬碟資料夾網址
 * @property {import('./grantwork.js').Subsidy[]} subsidies 學會對外補助（受補助單位與結案報告）
 */

/** @returns {Settings} */
export function defaultSettings() {
  return {
    fees: {},
    feesNote: '',
    idleMinutes: 30,
    savedQueries: [
      { name: '前兩年皆有繳（例：115 年看 113、114）', prevYears: 2, includeCurrent: false, fromJoin: true }
    ],
    lastBackupAt: '',
    lastDriveBackupAt: '',
    subjects: structuredClone(/** @type {Subject[]} */ ([...DEFAULT_SUBJECTS])),
    accounts: [...ACCOUNTS],
    opening: { date: '2026-12-31', balances: Object.fromEntries(ACCOUNTS.map((a) => [a, 0])), assets: [], note: '' },
    budgets: {},
    budgetNotes: {},
    closedYears: [],
    payerMap: {},
    properties: [],
    orgNameEn: 'TAIWAN SOCIETY OF BASIC DESIGN AND ART',
    orgAddress: '',
    orgPhone: '',
    orgEmail: '',
    receiptHandler: '',
    receiptSize: { w: 210, h: 148 },
    stampTaxNote: '',
    giroAccount: '',
    giroName: '',
    reconciliations: [],
    calendar: [],
    remindTemplates: {},
    officers: { chair: '', secretary: '', treasurer: '', supervisor: '' },
    reportNotes: {},
    approvals: {},
    documents: [],
    docFolderUrl: '',
    subsidies: []
  };
}

const CACHE_KEY = 'memberInfo.cache.v3';
const BATCH_LIMIT = 400;

export const isConfigured = !Object.values(/** @type {Record<string, string>} */ (firebaseConfig)).includes('請填入');

const app = isConfigured ? initializeApp(firebaseConfig) : null;
const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;

/** 別的裝置已修改過資料時丟出的錯誤。 */
export class ConflictError extends Error {
  constructor() {
    super('這筆資料已在其他地方被修改，請重新整理頁面後再編輯。');
    this.name = 'ConflictError';
  }
}

/** @returns {import('firebase/firestore').Firestore} */
function requireDb() {
  if (!db) {
    throw new Error('尚未設定 Firebase（js/firebase-config.js）。');
  }
  return db;
}

/** @returns {string} 目前登入帳號的 email */
function currentEmail() {
  return auth?.currentUser?.email ?? '';
}

/**
 * 監聽登入狀態。
 * @param {(user: {email: string|null, displayName: string|null}|null) => void} callback
 */
export function watchAuth(callback) {
  if (!auth) {
    callback(null);
    return;
  }
  onAuthStateChanged(auth, (user) => callback(user ? { email: user.email, displayName: user.displayName } : null));
}

/** 用 Google 帳號登入；這台裝置記住登入（閒置超過設定時間會自動登出，見 app.js）。 */
export async function login() {
  if (!auth) {
    throw new Error('尚未設定 Firebase（js/firebase-config.js）。');
  }
  await setPersistence(auth, browserLocalPersistence);
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  await signInWithPopup(auth, provider);
}

/** 登出並清除本機快取。 */
export async function logout() {
  clearCache();
  if (auth) {
    await signOut(auth);
  }
}

/** 清除本機快取。 */
export function clearCache() {
  sessionStorage.removeItem(CACHE_KEY);
}

/**
 * @typedef {Object} Snapshot
 * @property {number} version
 * @property {Member[]} members
 * @property {Entry[]} ledger
 * @property {Grant[]} grants
 * @property {Receipt[]} receipts
 * @property {InboxItem[]} inbox
 * @property {Settings} settings
 */

/** @returns {Snapshot|null} */
function readCache() {
  const raw = sessionStorage.getItem(CACHE_KEY);
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed.members) && Array.isArray(parsed.ledger) && Array.isArray(parsed.receipts) ? parsed : null;
  } catch {
    return null;
  }
}

/** @param {Snapshot} snapshot */
function writeCache(snapshot) {
  try {
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
  } catch {
    clearCache();
  }
}

/**
 * @param {unknown} v
 * @returns {number|null}
 */
function intOrNull(v) {
  return Number.isInteger(v) ? /** @type {number} */ (v) : null;
}

/**
 * @param {unknown} v
 * @returns {string}
 */
function str(v) {
  return v === null || v === undefined ? '' : String(v);
}

/**
 * 補齊會員欄位。
 * @param {string} key
 * @param {Record<string, any>} data
 * @returns {Member}
 */
export function normalizeMember(key, data) {
  const payments = Array.isArray(data.payments) ? data.payments : [];
  return {
    key,
    memberNo: str(data.memberNo),
    name: str(data.name),
    category: data.category === '學生會員' ? '學生會員' : '個人會員',
    joinYear: intOrNull(data.joinYear),
    lastJoinYear: intOrNull(data.lastJoinYear),
    rejoin: data.rejoin === true,
    oldNos: str(data.oldNos),
    status: ['正常', '退會', '除籍', '歿'].includes(data.status) ? data.status : '正常',
    statusYear: intOrNull(data.statusYear),
    applyStatus: ['正式', '申請中', '未通過'].includes(data.applyStatus) ? data.applyStatus : '正式',
    approvedAt: str(data.approvedAt),
    pending: str(data.pending),
    note: str(data.note),
    reminders: Array.isArray(data.reminders)
      ? data.reminders.map((/** @type {Record<string, any>} */ r) => ({ at: str(r.at), year: Number(r.year) || 0, channel: str(r.channel), template: str(r.template) }))
      : [],
    rev: Number.isInteger(data.rev) ? data.rev : 0,
    payments: payments.map((/** @type {Record<string, any>} */ p) => ({
      year: Number(p.year),
      item: p.item === '入會費' ? '入會費' : '常年會費',
      amount: typeof p.amount === 'number' ? p.amount : null,
      category: p.category === '學生會員' ? '學生會員' : '個人會員',
      type: ['一般', '預繳', '補繳', '免繳'].includes(p.type) ? p.type : '一般',
      paidYear: intOrNull(p.paidYear),
      paidOn: str(p.paidOn),
      receiptNo: str(p.receiptNo),
      ledgerId: str(p.ledgerId),
      note: str(p.note)
    }))
  };
}

/**
 * 補齊收支欄位。
 * @param {string} id
 * @param {Record<string, any>} d
 * @returns {Entry}
 */
export function normalizeEntry(id, d) {
  const kind = ['income', 'expense', 'transfer', 'adjust'].includes(d.kind) ? d.kind : 'expense';
  return {
    id,
    no: str(d.no),
    date: str(d.date),
    kind,
    amount: Number.isInteger(d.amount) ? d.amount : 0,
    account: str(d.account),
    toAccount: str(d.toAccount),
    subject: str(d.subject),
    fund: str(d.fund),
    grantItem: str(d.grantItem),
    project: str(d.project),
    handler: str(d.handler),
    payMethod: str(d.payMethod),
    counterparty: str(d.counterparty),
    taxId: str(d.taxId),
    voucherType: str(d.voucherType),
    voucherNo: str(d.voucherNo),
    voucherAmount: intOrNull(d.voucherAmount),
    diffReason: str(d.diffReason),
    advance: d.advance && typeof d.advance === 'object'
      ? { by: str(d.advance.by), repaidOn: str(d.advance.repaidOn), repayAccount: str(d.advance.repayAccount) }
      : null,
    memberKey: str(d.memberKey),
    assetKey: str(d.assetKey),
    summary: str(d.summary),
    note: str(d.note),
    attachments: Array.isArray(d.attachments)
      ? d.attachments.map((/** @type {Record<string, any>} */ a) => ({
        driveId: str(a.driveId), name: str(a.name), mime: str(a.mime), thumb: str(a.thumb), uploadedAt: str(a.uploadedAt)
      }))
      : [],
    status: d.status === 'void' ? 'void' : 'normal',
    voidReason: str(d.voidReason),
    importKey: str(d.importKey),
    currency: str(d.currency),
    foreignAmount: typeof d.foreignAmount === 'number' ? d.foreignAmount : null,
    rate: str(d.rate),
    withholding: d.withholding && typeof d.withholding === 'object'
      ? { type: str(d.withholding.type), gross: intOrNull(d.withholding.gross) ?? 0, tax: intOrNull(d.withholding.tax) ?? 0, nhi: intOrNull(d.withholding.nhi) ?? 0 }
      : null,
    inboxId: str(d.inboxId),
    deferrals: Array.isArray(d.deferrals)
      ? d.deferrals.map((/** @type {Record<string, any>} */ x) => ({ year: Number(x.year) || 0, amount: intOrNull(x.amount) ?? 0 })).filter((x) => x.year > 0 && x.amount > 0)
      : [],
    feeType: ['付款', '收款', '國外'].includes(d.feeType) ? d.feeType : '',
    createdAt: str(d.createdAt),
    createdBy: str(d.createdBy),
    updatedAt: str(d.updatedAt),
    updatedBy: str(d.updatedBy),
    rev: Number.isInteger(d.rev) ? d.rev : 0
  };
}

/**
 * 補齊補助案欄位。
 * @param {string} id
 * @param {Record<string, any>} d
 * @returns {Grant}
 */
export function normalizeGrant(id, d) {
  return {
    id,
    name: str(d.name),
    agency: str(d.agency),
    docNo: str(d.docNo),
    approvedAmount: Number.isInteger(d.approvedAmount) ? d.approvedAmount : 0,
    appliedAmount: Number.isInteger(d.appliedAmount) ? d.appliedAmount : 0,
    periodStart: str(d.periodStart),
    periodEnd: str(d.periodEnd),
    payMode: d.payMode === '先請撥後結報' ? '先請撥後結報' : '結案歸墊',
    items: Array.isArray(d.items)
      ? d.items.map((/** @type {Record<string, any>} */ i) => ({
        code: str(i.code), group: str(i.group), name: str(i.name),
        applied: Number.isInteger(i.applied) ? i.applied : 0, approved: Number.isInteger(i.approved) ? i.approved : 0
      }))
      : [],
    projectNo: str(d.projectNo),
    serialNo: str(d.serialNo),
    pi: str(d.pi),
    officer: str(d.officer),
    reportType: str(d.reportType),
    checklist: Array.isArray(d.checklist)
      ? d.checklist.map((/** @type {Record<string, any>} */ c) => ({ key: str(c.key), label: str(c.label), doneAt: str(c.doneAt) }))
      : GRANT_CHECKLIST.map((c) => ({ ...c, doneAt: '' })),
    status: ['執行中', '已送件', '已結案'].includes(d.status) ? d.status : '執行中',
    note: str(d.note),
    activities: Array.isArray(d.activities) ? d.activities.map(normalizeActivity) : [],
    indicators: Array.isArray(d.indicators) ? d.indicators.map(normalizeIndicator) : [],
    report: {
      situation: str(d.report?.situation), performance: str(d.report?.performance),
      difficulty: str(d.report?.difficulty), suggestion: str(d.report?.suggestion)
    },
    rev: Number.isInteger(d.rev) ? d.rev : 0
  };
}

/**
 * 補齊收據欄位。
 * @param {string} id
 * @param {Record<string, any>} d
 * @returns {Receipt}
 */
export function normalizeReceipt(id, d) {
  return {
    id,
    no: str(d.no),
    date: str(d.date),
    title: str(d.title),
    titleTaxId: str(d.titleTaxId),
    payer: str(d.payer),
    items: Array.isArray(d.items)
      ? d.items.map((/** @type {Record<string, any>} */ i) => ({ cat: str(i.cat), text: str(i.text), amount: Number.isInteger(i.amount) ? i.amount : 0 }))
      : [],
    total: Number.isInteger(d.total) ? d.total : 0,
    payMethod: str(d.payMethod),
    paidOn: str(d.paidOn),
    entryIds: Array.isArray(d.entryIds) ? d.entryIds.map(str) : [],
    memberKey: str(d.memberKey),
    note: str(d.note),
    email: str(d.email),
    verify: str(d.verify),
    org: d.org && typeof d.org === 'object'
      ? { name: str(d.org.name), nameEn: str(d.org.nameEn), taxId: str(d.org.taxId), address: str(d.org.address), phone: str(d.org.phone), email: str(d.org.email), handler: str(d.org.handler), stampTaxNote: str(d.org.stampTaxNote), w: Number(d.org.w) || 210, h: Number(d.org.h) || 148 }
      : { name: '', nameEn: '', taxId: '', address: '', phone: '', email: '', handler: '', stampTaxNote: '', w: 210, h: 148 },
    status: d.status === 'void' ? 'void' : 'issued',
    voidReason: str(d.voidReason),
    reissues: Number.isInteger(d.reissues) ? d.reissues : 0,
    reissueLog: Array.isArray(d.reissueLog) ? d.reissueLog.map((/** @type {Record<string, any>} */ x) => ({ at: str(x.at), reason: str(x.reason) })) : [],
    driveId: str(d.driveId),
    sentAt: str(d.sentAt),
    sentTo: str(d.sentTo),
    outputs: Array.isArray(d.outputs) ? d.outputs.map((/** @type {Record<string, any>} */ x) => ({ at: str(x.at), kind: str(x.kind) })).slice(-100) : [],
    createdAt: str(d.createdAt),
    createdBy: str(d.createdBy),
    updatedAt: str(d.updatedAt),
    updatedBy: str(d.updatedBy),
    rev: Number.isInteger(d.rev) ? d.rev : 0
  };
}

/**
 * 補齊待整理收據欄位。
 * @param {string} id
 * @param {Record<string, any>} d
 * @returns {InboxItem}
 */
export function normalizeInbox(id, d) {
  return {
    id,
    date: str(d.date),
    amount: intOrNull(d.amount),
    note: str(d.note),
    attachments: Array.isArray(d.attachments)
      ? d.attachments.map((/** @type {Record<string, any>} */ a) => ({ driveId: str(a.driveId), name: str(a.name), mime: str(a.mime), thumb: str(a.thumb), uploadedAt: str(a.uploadedAt) }))
      : [],
    status: ['open', 'done', 'discarded'].includes(d.status) ? d.status : 'open',
    entryId: str(d.entryId),
    createdAt: str(d.createdAt),
    createdBy: str(d.createdBy),
    updatedAt: str(d.updatedAt),
    updatedBy: str(d.updatedBy),
    rev: Number.isInteger(d.rev) ? d.rev : 0
  };
}

/**
 * 設定補齊預設值。
 * @param {Record<string, any>} data
 * @returns {Settings}
 */
export function normalizeSettings(data) {
  const base = defaultSettings();
  const merged = { ...base, ...data };
  merged.opening = { ...base.opening, ...(data.opening ?? {}) };
  merged.opening.balances = { ...base.opening.balances, ...(data.opening?.balances ?? {}) };
  merged.opening.assets = Array.isArray(merged.opening.assets) ? merged.opening.assets : [];
  if (!Array.isArray(merged.subjects) || merged.subjects.length === 0) {
    merged.subjects = base.subjects;
  }
  if (!Array.isArray(merged.accounts) || merged.accounts.length === 0) {
    merged.accounts = base.accounts;
  }
  merged.receiptSize = { ...base.receiptSize, ...(data.receiptSize ?? {}) };
  merged.reconciliations = Array.isArray(merged.reconciliations) ? merged.reconciliations : [];
  merged.calendar = Array.isArray(merged.calendar) ? merged.calendar : [];
  merged.remindTemplates = merged.remindTemplates && typeof merged.remindTemplates === 'object' ? merged.remindTemplates : {};
  merged.officers = { ...base.officers, ...(data.officers ?? {}) };
  merged.reportNotes = merged.reportNotes && typeof merged.reportNotes === 'object' ? merged.reportNotes : {};
  merged.approvals = merged.approvals && typeof merged.approvals === 'object' ? merged.approvals : {};
  merged.documents = Array.isArray(merged.documents) ? merged.documents.map(normalizeDoc) : [];
  merged.docFolderUrl = typeof merged.docFolderUrl === 'string' ? merged.docFolderUrl : '';
  merged.subsidies = Array.isArray(merged.subsidies) ? merged.subsidies.map(normalizeSubsidy) : [];
  delete /** @type {Record<string, unknown>} */ (merged).printYear;
  return /** @type {Settings} */ (merged);
}

/**
 * 讀取全部資料；版本沒變就用快取。
 * @returns {Promise<Snapshot>}
 */
export async function loadAll() {
  const database = requireDb();
  const metaSnap = await getDoc(doc(database, 'meta', 'info'));
  const version = metaSnap.exists() ? Number(metaSnap.data().version ?? 0) : 0;
  const cached = readCache();
  if (cached && cached.version === version) {
    return cached;
  }
  const [memberSnap, ledgerSnap, grantSnap, receiptSnap, inboxSnap, settingsSnap] = await Promise.all([
    getDocs(collection(database, 'members')),
    getDocs(collection(database, 'ledger')),
    getDocs(collection(database, 'grants')),
    getDocs(collection(database, 'receipts')),
    getDocs(collection(database, 'inbox')),
    getDoc(doc(database, 'settings', 'app'))
  ]);
  const snapshot = {
    version,
    members: memberSnap.docs.map((d) => normalizeMember(d.id, d.data())),
    ledger: ledgerSnap.docs.map((d) => normalizeEntry(d.id, d.data())),
    grants: grantSnap.docs.map((d) => normalizeGrant(d.id, d.data())),
    receipts: receiptSnap.docs.map((d) => normalizeReceipt(d.id, d.data())),
    inbox: inboxSnap.docs.map((d) => normalizeInbox(d.id, d.data())),
    settings: normalizeSettings(settingsSnap.exists() ? settingsSnap.data() : {})
  };
  writeCache(snapshot);
  return snapshot;
}

/**
 * 寫入後更新快取：版本 +1，套用變更。
 * @param {(snapshot: Snapshot) => void} mutate
 */
function updateCache(mutate) {
  const cached = readCache();
  if (!cached) {
    return;
  }
  mutate(cached);
  cached.version += 1;
  writeCache(cached);
}

/**
 * 簡短表示一個值（操作紀錄用）。
 * @param {unknown} v
 * @returns {string}
 */
function brief(v) {
  if (Array.isArray(v)) {
    return `${v.length} 筆`;
  }
  if (v && typeof v === 'object') {
    return JSON.stringify(v).slice(0, 200);
  }
  return str(v).slice(0, 200);
}

/**
 * 比較兩份資料，列出改了哪些欄位。
 * @param {Record<string, any>|null} before
 * @param {Record<string, any>} after
 * @returns {{field: string, before: string, after: string}[]}
 */
export function diffFields(before, after) {
  const skip = new Set(['updatedAt', 'updatedBy', 'rev', 'createdAt', 'createdBy']);
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after)]);
  const out = [];
  for (const k of keys) {
    if (skip.has(k)) {
      continue;
    }
    const a = before ? before[k] : undefined;
    const b = after[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
      out.push({ field: k, before: brief(a), after: brief(b) });
    }
  }
  return out;
}

/**
 * @typedef {Object} AuditRecord
 * @property {string} id
 * @property {string} at
 * @property {string} by
 * @property {string} action
 * @property {string} coll
 * @property {string} docId
 * @property {string} label
 * @property {{field: string, before: string, after: string}[]} changes
 * @property {string} reason
 */

/**
 * 存一份文件：檢查版本、寫入、加操作紀錄、更新版本號。
 * @template {{rev?: number}} T
 * @param {'members'|'ledger'|'grants'|'receipts'|'inbox'} coll
 * @param {string} id
 * @param {T} data 不含 id 的內容
 * @param {{action: string, label: string, reason?: string, isNew?: boolean}} meta
 * @returns {Promise<T>} 寫入後的內容（rev 已 +1）
 */
async function saveDocument(coll, id, data, meta) {
  const database = requireDb();
  const ref = doc(database, coll, id);
  const now = new Date().toISOString();
  const email = currentEmail();
  return runTransaction(database, async (tx) => {
    const snap = await tx.get(ref);
    const before = snap.exists() ? snap.data() : null;
    if (meta.isNew && before) {
      throw new Error('編號已存在，請重新整理後再試。');
    }
    const currentRev = before && Number.isInteger(before.rev) ? before.rev : 0;
    if (!meta.isNew && before && currentRev !== (data.rev ?? 0)) {
      throw new ConflictError();
    }
    /** @type {Record<string, any>} */
    const next = { ...data, rev: currentRev + 1, updatedAt: now, updatedBy: email };
    if (!before) {
      next.createdAt = next.createdAt || now;
      next.createdBy = next.createdBy || email;
    }
    tx.set(ref, next);
    tx.set(doc(collection(database, 'audit')), {
      at: now, by: email, action: meta.action, coll, docId: id, label: meta.label,
      changes: diffFields(before, next).slice(0, 60), reason: meta.reason ?? ''
    });
    tx.set(doc(database, 'meta', 'info'), { version: increment(1), updatedAt: serverTimestamp() }, { merge: true });
    return /** @type {T} */ (next);
  });
}

/**
 * 去掉 key／id 欄位。
 * @template {Record<string, any>} T
 * @param {T} obj
 * @param {string} field
 * @returns {Omit<T, any>}
 */
function without(obj, field) {
  const copy = { ...obj };
  delete copy[field];
  return copy;
}

/**
 * 新增或更新一位會員。
 * @param {Member} member
 * @param {{isNew?: boolean, reason?: string}} [options]
 * @returns {Promise<Member>}
 */
export async function saveMember(member, options = {}) {
  const saved = await saveDocument('members', member.key, without(member, 'key'), {
    action: options.isNew ? '新增' : '修改', label: `${member.name}（${member.memberNo || member.key}）`, isNew: options.isNew, reason: options.reason
  });
  const result = normalizeMember(member.key, saved);
  updateCache((snap) => {
    const i = snap.members.findIndex((m) => m.key === member.key);
    if (i >= 0) {
      snap.members[i] = result;
    } else {
      snap.members.push(result);
    }
  });
  return result;
}

/**
 * 刪除一位會員（只用於輸入錯誤），並留下操作紀錄。
 * @param {Member} member
 * @param {string} reason
 */
export async function deleteMember(member, reason) {
  const database = requireDb();
  const batch = writeBatch(database);
  batch.delete(doc(database, 'members', member.key));
  batch.set(doc(collection(database, 'audit')), {
    at: new Date().toISOString(), by: currentEmail(), action: '刪除', coll: 'members', docId: member.key,
    label: `${member.name}（${member.memberNo || member.key}）`, changes: diffFields(without(member, 'key'), {}).slice(0, 60), reason
  });
  batch.set(doc(database, 'meta', 'info'), { version: increment(1), updatedAt: serverTimestamp() }, { merge: true });
  await batch.commit();
  updateCache((snap) => {
    snap.members = snap.members.filter((m) => m.key !== member.key);
  });
}

/**
 * 新增或更新一筆收支。
 * @param {Entry} entry
 * @param {{isNew?: boolean, action?: string, reason?: string}} [options]
 * @returns {Promise<Entry>}
 */
export async function saveEntry(entry, options = {}) {
  const saved = await saveDocument('ledger', entry.id, without(entry, 'id'), {
    action: options.action ?? (options.isNew ? '新增' : '修改'), label: `${entry.no} ${entry.summary}`, isNew: options.isNew, reason: options.reason
  });
  const result = normalizeEntry(entry.id, saved);
  updateCache((snap) => {
    const i = snap.ledger.findIndex((e) => e.id === entry.id);
    if (i >= 0) {
      snap.ledger[i] = result;
    } else {
      snap.ledger.push(result);
    }
  });
  return result;
}

/**
 * 新增或更新補助案。
 * @param {Grant} grant
 * @param {{isNew?: boolean, action?: string, reason?: string}} [options]
 * @returns {Promise<Grant>}
 */
export async function saveGrant(grant, options = {}) {
  const saved = await saveDocument('grants', grant.id, without(grant, 'id'), {
    action: options.action ?? (options.isNew ? '新增' : '修改'), label: grant.name, isNew: options.isNew, reason: options.reason
  });
  const result = normalizeGrant(grant.id, saved);
  updateCache((snap) => {
    const i = snap.grants.findIndex((g) => g.id === grant.id);
    if (i >= 0) {
      snap.grants[i] = result;
    } else {
      snap.grants.push(result);
    }
  });
  return result;
}

/**
 * 新增或更新收據（開立後只能改寄送、補發、作廢等欄位，Firestore 規則也會擋）。
 * @param {Receipt} receipt
 * @param {{isNew?: boolean, action?: string, reason?: string}} [options]
 * @returns {Promise<Receipt>}
 */
export async function saveReceipt(receipt, options = {}) {
  const saved = await saveDocument('receipts', receipt.id, without(receipt, 'id'), {
    action: options.action ?? (options.isNew ? '開立' : '修改'), label: `收據 ${receipt.no} ${receipt.title}`, isNew: options.isNew, reason: options.reason
  });
  const result = normalizeReceipt(receipt.id, saved);
  updateCache((snap) => {
    const i = snap.receipts.findIndex((r) => r.id === receipt.id);
    if (i >= 0) {
      snap.receipts[i] = result;
    } else {
      snap.receipts.push(result);
    }
  });
  return result;
}

/**
 * 新增或更新待整理收據。
 * @param {InboxItem} item
 * @param {{isNew?: boolean, action?: string}} [options]
 * @returns {Promise<InboxItem>}
 */
export async function saveInbox(item, options = {}) {
  const saved = await saveDocument('inbox', item.id, without(item, 'id'), {
    action: options.action ?? (options.isNew ? '新增' : '修改'), label: `待整理收據 ${item.note || item.date}`, isNew: options.isNew
  });
  const result = normalizeInbox(item.id, saved);
  updateCache((snap) => {
    const i = snap.inbox.findIndex((r) => r.id === item.id);
    if (i >= 0) {
      snap.inbox[i] = result;
    } else {
      snap.inbox.push(result);
    }
  });
  return result;
}

/** @type {SealImages|null} */
let sealCache = null;

/**
 * 讀取印章與 Logo 圖檔（只在需要時讀，不放快取以外的地方）。
 * @returns {Promise<SealImages>}
 */
export async function loadSeal() {
  if (sealCache) {
    return sealCache;
  }
  const snap = await getDoc(doc(requireDb(), 'settings', 'seal'));
  const d = snap.exists() ? snap.data() : {};
  sealCache = { stamp: str(d.stamp), chairSeal: str(d.chairSeal), signature: str(d.signature), logo: str(d.logo) };
  return sealCache;
}

/**
 * 儲存印章與 Logo 圖檔，並留下操作紀錄（不記錄圖檔內容）。
 * @param {SealImages} seal
 * @param {string} label
 */
export async function saveSeal(seal, label) {
  const database = requireDb();
  const batch = writeBatch(database);
  batch.set(doc(database, 'settings', 'seal'), { ...seal, updatedAt: new Date().toISOString() });
  batch.set(doc(collection(database, 'audit')), {
    at: new Date().toISOString(), by: currentEmail(), action: '修改', coll: 'settings', docId: 'seal', label, changes: [], reason: ''
  });
  await batch.commit();
  sealCache = seal;
}

/**
 * 儲存設定（整份覆寫），並留下操作紀錄。
 * @param {Settings} settings
 * @param {string} [label]
 */
export async function saveSettings(settings, label = '設定') {
  const database = requireDb();
  const ref = doc(database, 'settings', 'app');
  const before = await getDoc(ref);
  const batch = writeBatch(database);
  batch.set(ref, settings);
  batch.set(doc(collection(database, 'audit')), {
    at: new Date().toISOString(), by: currentEmail(), action: '修改', coll: 'settings', docId: 'app', label,
    changes: diffFields(before.exists() ? before.data() : null, settings).slice(0, 60), reason: ''
  });
  batch.set(doc(database, 'meta', 'info'), { version: increment(1), updatedAt: serverTimestamp() }, { merge: true });
  await batch.commit();
  updateCache((snap) => {
    snap.settings = settings;
  });
}

/**
 * 寫一筆只有說明、不改資料的操作紀錄（例如解鎖）。
 * @param {string} action
 * @param {string} coll
 * @param {string} docId
 * @param {string} label
 * @param {string} reason
 */
export async function logAction(action, coll, docId, label, reason) {
  const database = requireDb();
  const batch = writeBatch(database);
  batch.set(doc(collection(database, 'audit')), {
    at: new Date().toISOString(), by: currentEmail(), action, coll, docId, label, changes: [], reason
  });
  await batch.commit();
}

/**
 * 讀取某份文件的操作紀錄（新的在前）。
 * @param {string} docId
 * @returns {Promise<AuditRecord[]>}
 */
export async function loadAudit(docId) {
  const database = requireDb();
  const snap = await getDocs(query(collection(database, 'audit'), where('docId', '==', docId)));
  return snap.docs.map((d) => /** @type {AuditRecord} */ ({ id: d.id, ...d.data() })).sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * 讀取全部操作紀錄（新的在前）。
 * @returns {Promise<AuditRecord[]>}
 */
export async function loadAllAudit() {
  const database = requireDb();
  const snap = await getDocs(collection(database, 'audit'));
  return snap.docs.map((d) => /** @type {AuditRecord} */ ({ id: d.id, ...d.data() })).sort((a, b) => b.at.localeCompare(a.at));
}

/**
 * 批次寫入（匯入、還原備份用）。同 ID 的資料會被覆寫。
 * @param {{members?: Member[], ledger?: Entry[], grants?: Grant[], receipts?: Receipt[], inbox?: InboxItem[], settings?: Settings|null}} data
 * @param {(done: number, total: number) => void} [onProgress]
 */
export async function importAll(data, onProgress) {
  const database = requireDb();
  const now = new Date().toISOString();
  const email = currentEmail();
  /** @type {{coll: string, id: string, body: Record<string, any>}[]} */
  const ops = [
    ...(data.members ?? []).map((m) => ({ coll: 'members', id: m.key, body: without(m, 'key') })),
    ...(data.ledger ?? []).map((e) => ({ coll: 'ledger', id: e.id, body: without(e, 'id') })),
    ...(data.grants ?? []).map((g) => ({ coll: 'grants', id: g.id, body: without(g, 'id') })),
    ...(data.receipts ?? []).map((r) => ({ coll: 'receipts', id: r.id, body: without(r, 'id') })),
    ...(data.inbox ?? []).map((r) => ({ coll: 'inbox', id: r.id, body: without(r, 'id') }))
  ];
  for (let start = 0; start < ops.length; start += BATCH_LIMIT) {
    const batch = writeBatch(database);
    for (const op of ops.slice(start, start + BATCH_LIMIT)) {
      batch.set(doc(database, op.coll, op.id), {
        ...op.body, createdAt: op.body.createdAt || now, createdBy: op.body.createdBy || email, updatedAt: now, updatedBy: email
      });
    }
    batch.set(doc(database, 'meta', 'info'), { version: increment(1), updatedAt: serverTimestamp() }, { merge: true });
    await batch.commit();
    onProgress?.(Math.min(start + BATCH_LIMIT, ops.length), ops.length);
  }
  const batch = writeBatch(database);
  if (data.settings) {
    batch.set(doc(database, 'settings', 'app'), data.settings);
  }
  batch.set(doc(collection(database, 'audit')), {
    at: now, by: email, action: '匯入', coll: 'all', docId: 'import', label: '匯入／還原資料',
    changes: [{ field: '筆數', before: '', after: `會員 ${data.members?.length ?? 0}、收支 ${data.ledger?.length ?? 0}、補助案 ${data.grants?.length ?? 0}、收據 ${data.receipts?.length ?? 0}${data.settings ? '、設定' : ''}` }],
    reason: ''
  });
  batch.set(doc(database, 'meta', 'info'), { version: increment(1), updatedAt: serverTimestamp() }, { merge: true });
  await batch.commit();
  clearCache();
}

/**
 * 產生新的文件 ID（時間＋亂數，依建立順序排列）。
 * @param {string} prefix
 * @returns {string}
 */
export function newId(prefix) {
  return `${prefix}${Date.now().toString(36)}${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}
