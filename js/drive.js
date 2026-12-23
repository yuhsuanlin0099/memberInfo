/**
 * Google 雲端硬碟：上傳憑證照片、讀取原圖、自動備份。
 *
 * 只使用 drive.file 權限：網站只看得到「它自己上傳的檔案」，看不到你雲端硬碟裡的其他東西。
 * 授權權杖只存在這個頁面的記憶體裡，約一小時後失效，需要時會再跳出 Google 視窗。
 */
import { GOOGLE_CLIENT_ID } from './firebase-config.js';

const GIS_SRC = 'https://accounts.google.com/gsi/client';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FOLDER_CACHE_KEY = 'memberInfo.driveFolders.v1';

/** 雲端硬碟的最上層資料夾名稱。 */
export const ROOT_FOLDER = '學會財務憑證';

export const isDriveConfigured = Boolean(GOOGLE_CLIENT_ID) && !GOOGLE_CLIENT_ID.includes('請填入');

/** @type {{token: string, expiresAt: number}|null} */
let accessToken = null;
/** @type {Promise<void>|null} */
let gisLoading = null;

/**
 * 載入 Google 登入元件（只載入一次）。
 * @returns {Promise<void>}
 */
function loadGis() {
  if (gisLoading) {
    return gisLoading;
  }
  gisLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.addEventListener('load', () => resolve());
    script.addEventListener('error', () => {
      gisLoading = null;
      reject(new Error('無法載入 Google 授權元件，請確認網路連線。'));
    });
    document.head.append(script);
  });
  return gisLoading;
}

/**
 * 取得授權權杖。第一次會跳出 Google 視窗，必須在使用者點擊後呼叫。
 * @returns {Promise<string>}
 */
export async function getToken() {
  if (!isDriveConfigured) {
    throw new Error('尚未設定 Google 雲端硬碟（js/firebase-config.js 的 GOOGLE_CLIENT_ID）。');
  }
  if (accessToken && accessToken.expiresAt > Date.now() + 60000) {
    return accessToken.token;
  }
  await loadGis();
  const oauth2 = /** @type {any} */ (window).google?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error('Google 授權元件沒有正確載入。');
  }
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: (/** @type {{access_token?: string, expires_in?: number, error?: string}} */ response) => {
        if (response.error || !response.access_token) {
          reject(new Error(`雲端硬碟授權失敗：${response.error ?? '未取得權杖'}`));
          return;
        }
        accessToken = { token: response.access_token, expiresAt: Date.now() + (response.expires_in ?? 3600) * 1000 };
        resolve(response.access_token);
      },
      error_callback: (/** @type {{type?: string}} */ err) => {
        reject(new Error(err?.type === 'popup_closed' ? '已關閉 Google 授權視窗。' : '雲端硬碟授權失敗。'));
      }
    });
    client.requestAccessToken({ prompt: '' });
  });
}

/** @returns {boolean} 目前是否已有有效權杖 */
export function hasToken() {
  return Boolean(accessToken && accessToken.expiresAt > Date.now() + 60000);
}

/**
 * 呼叫雲端硬碟 API。
 * @param {string} url
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
async function driveFetch(url, init = {}) {
  const token = await getToken();
  const response = await fetch(url, {
    ...init,
    headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token}` }
  });
  if (response.status === 401) {
    accessToken = null;
    throw new Error('雲端硬碟授權已過期，請再試一次。');
  }
  if (!response.ok) {
    throw new Error(`雲端硬碟錯誤（${response.status}）`);
  }
  return response;
}

/**
 * 查詢字串中的單引號跳脫。
 * @param {string} s
 * @returns {string}
 */
function q(s) {
  return s.replace(/\\/gu, '\\\\').replace(/'/gu, "\\'");
}

/** @returns {Record<string, string>} */
function readFolderCache() {
  try {
    return JSON.parse(sessionStorage.getItem(FOLDER_CACHE_KEY) ?? '{}');
  } catch {
    return {};
  }
}

/**
 * 依路徑取得（必要時建立）資料夾，例如 ['學會財務憑證', '116年', '憑證']。
 * @param {string[]} path
 * @returns {Promise<string>} 資料夾 ID
 */
export async function ensureFolder(path) {
  const cache = readFolderCache();
  let parent = 'root';
  const walked = [];
  for (const name of path) {
    walked.push(name);
    const key = walked.join('/');
    if (cache[key]) {
      parent = cache[key];
      continue;
    }
    const query = `name='${q(name)}' and mimeType='${FOLDER_MIME}' and '${q(parent)}' in parents and trashed=false`;
    const found = await (await driveFetch(`${API}/files?q=${encodeURIComponent(query)}&fields=files(id)&spaces=drive`)).json();
    let id = found.files?.[0]?.id;
    if (!id) {
      const created = await (await driveFetch(`${API}/files?fields=id`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] })
      })).json();
      id = created.id;
    }
    cache[key] = id;
    parent = id;
  }
  sessionStorage.setItem(FOLDER_CACHE_KEY, JSON.stringify(cache));
  return parent;
}

/**
 * 上傳檔案。
 * @param {Blob} blob
 * @param {string} name
 * @param {string} folderId
 * @param {string} mime
 * @returns {Promise<{id: string, name: string}>}
 */
export async function uploadFile(blob, name, folderId, mime) {
  if (blob.size > 5 * 1024 * 1024) {
    return uploadLarge(blob, name, folderId, mime);
  }
  const boundary = `memberInfo${crypto.randomUUID().replace(/-/gu, '')}`;
  const metadata = JSON.stringify({ name, parents: [folderId], mimeType: mime });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`,
    blob,
    `\r\n--${boundary}--`
  ]);
  const response = await driveFetch(`${UPLOAD}?uploadType=multipart&fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body
  });
  return response.json();
}

/**
 * 大檔（超過 5 MB）用續傳上傳：先建立上傳工作階段，再送出內容。
 * @param {Blob} blob
 * @param {string} name
 * @param {string} folderId
 * @param {string} mime
 * @returns {Promise<{id: string, name: string}>}
 */
async function uploadLarge(blob, name, folderId, mime) {
  const start = await driveFetch(`${UPLOAD}?uploadType=resumable&fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(blob.size) },
    body: JSON.stringify({ name, parents: [folderId], mimeType: mime })
  });
  const session = start.headers.get('Location');
  if (!session || !session.startsWith('https://www.googleapis.com/')) {
    throw new Error('雲端硬碟沒有回傳上傳位置，請改用雲端硬碟網頁上傳，再把連結貼到系統。');
  }
  const response = await fetch(session, { method: 'PUT', headers: { 'Content-Type': mime }, body: blob });
  if (!response.ok) {
    throw new Error(`上傳失敗（${response.status}）`);
  }
  return response.json();
}

/**
 * 下載檔案內容。
 * @param {string} fileId
 * @returns {Promise<Blob>}
 */
export async function downloadFile(fileId) {
  const response = await driveFetch(`${API}/files/${encodeURIComponent(fileId)}?alt=media`);
  return response.blob();
}

/**
 * 在雲端硬碟開啟檔案的網址。
 * @param {string} fileId
 * @returns {string}
 */
export function driveViewUrl(fileId) {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

/**
 * 移除 JPEG 裡的 EXIF／XMP 等中繼資料（含 GPS 位置），不重新壓縮，畫質不變。
 * 不是 JPEG 時原樣回傳。
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
export function stripJpegMetadata(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return bytes;
  }
  /** @type {Uint8Array[]} */
  const parts = [bytes.subarray(0, 2)];
  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) {
      return bytes;
    }
    const marker = bytes[pos + 1];
    if (marker === 0xda) {
      parts.push(bytes.subarray(pos));
      break;
    }
    const length = (bytes[pos + 2] << 8) | bytes[pos + 3];
    const end = pos + 2 + length;
    if (end > bytes.length) {
      return bytes;
    }
    const isAppMeta = marker === 0xe1 || (marker >= 0xe2 && marker <= 0xef && marker !== 0xee) || marker === 0xfe;
    if (!isAppMeta) {
      parts.push(bytes.subarray(pos, end));
    }
    pos = end;
  }
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * 產生小縮圖（data URL）。無法解碼的格式（例如 PDF、HEIC）回傳空字串。
 * @param {Blob} blob
 * @param {number} [size]
 * @returns {Promise<string>}
 */
export async function makeThumbnail(blob, size = 240) {
  if (!blob.type.startsWith('image/')) {
    return '';
  }
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return '';
    }
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/jpeg', 0.7);
  } catch {
    return '';
  }
}

/**
 * 準備上傳：JPEG 移除位置資訊，其餘原樣。
 * @param {File} file
 * @returns {Promise<Blob>}
 */
export async function prepareUpload(file) {
  if (file.type === 'image/jpeg') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return new Blob([/** @type {BlobPart} */ (stripJpegMetadata(bytes))], { type: 'image/jpeg' });
  }
  return file;
}

/**
 * 檔名合法化。
 * @param {string} name
 * @returns {string}
 */
export function safeFileName(name) {
  return name.replace(/[\\/:*?"<>|#\n\r\t]/gu, '_').replace(/\s+/gu, '_').slice(0, 120);
}
