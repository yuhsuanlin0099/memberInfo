/**
 * 日期工具：資料一律存 ISO 格式（YYYY-MM-DD），畫面顯示民國年（116/01/05）。
 */

const ROC_OFFSET = 1911;

/**
 * 補零。
 * @param {number} n
 * @returns {string}
 */
function pad(n) {
  return String(n).padStart(2, '0');
}

/**
 * 今天（本地時間）的 ISO 日期。
 * @param {Date} [now]
 * @returns {string}
 */
export function todayIso(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * 檢查 ISO 日期是否存在（含閏年）。
 * @param {string} iso
 * @returns {boolean}
 */
export function isValidIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(iso);
  if (!m) {
    return false;
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
}

/**
 * ISO 日期轉民國顯示（116/01/05）。空白或不合法時回傳原字串。
 * @param {string} iso
 * @returns {string}
 */
export function toRoc(iso) {
  if (!iso || !isValidIso(iso)) {
    return iso || '';
  }
  const [y, m, d] = iso.split('-');
  return `${Number(y) - ROC_OFFSET}/${m}/${d}`;
}

/**
 * ISO 日期轉西元顯示（2027/01/05）。
 * @param {string} iso
 * @returns {string}
 */
export function toAd(iso) {
  return iso && isValidIso(iso) ? iso.replace(/-/gu, '/') : (iso || '');
}

/**
 * 解析使用者輸入的日期：接受民國（116/1/5、116-01-05、1160105）或西元（2027/1/5、2027-01-05）。
 * @param {string} text
 * @returns {string|null} ISO 日期或 null
 */
export function parseDateInput(text) {
  const t = text.trim().replace(/[.年月]/gu, '/').replace(/日$/u, '');
  let m = /^(\d{2,4})[/-](\d{1,2})[/-](\d{1,2})$/u.exec(t);
  if (!m) {
    const compact = /^(\d{3})(\d{2})(\d{2})$/u.exec(t) || /^(\d{4})(\d{2})(\d{2})$/u.exec(t);
    m = compact;
  }
  if (!m) {
    return null;
  }
  let year = Number(m[1]);
  if (year < 1000) {
    year += ROC_OFFSET;
  }
  const iso = `${year}-${pad(Number(m[2]))}-${pad(Number(m[3]))}`;
  return isValidIso(iso) ? iso : null;
}

/**
 * ISO 日期所屬的民國年。
 * @param {string} iso
 * @returns {number}
 */
export function rocYearOf(iso) {
  return Number(iso.slice(0, 4)) - ROC_OFFSET;
}

/**
 * 民國年的第一天與最後一天（ISO）。
 * @param {number} rocYear
 * @returns {[string, string]}
 */
export function rocYearRange(rocYear) {
  const y = rocYear + ROC_OFFSET;
  return [`${y}-01-01`, `${y}-12-31`];
}

/**
 * ISO 日期加幾個月（月底自動調整）。
 * @param {string} iso
 * @param {number} months
 * @returns {string}
 */
export function addMonths(iso, months) {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d, lastDay));
  return todayIso(target);
}

/**
 * 兩個 ISO 日期相差幾天（b − a）。
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
export function daysBetween(a, b) {
  const [ya, ma, da] = a.split('-').map(Number);
  const [yb, mb, db] = b.split('-').map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86400000);
}

/**
 * ISO 時間戳記轉民國日期時間顯示。
 * @param {string} isoTime
 * @returns {string}
 */
export function formatTimestamp(isoTime) {
  const t = new Date(isoTime);
  if (Number.isNaN(t.getTime())) {
    return '';
  }
  return `${t.getFullYear() - ROC_OFFSET}/${pad(t.getMonth() + 1)}/${pad(t.getDate())} ${pad(t.getHours())}:${pad(t.getMinutes())}`;
}
