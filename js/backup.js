/**
 * 備份到 Google 雲端硬碟。
 */
import { ensureFolder, uploadFile, ROOT_FOLDER } from './drive.js';
import { backupJson } from './reports.js';
import { saveSettings } from './store.js';
import { todayIso } from './dates.js';

/** 自動備份間隔（天）。 */
export const DRIVE_BACKUP_DAYS = 7;

/**
 * 距離上次雲端備份幾天（從未備份為 Infinity）。
 * @param {string} lastIso
 * @returns {number}
 */
export function daysSinceBackup(lastIso) {
  const t = lastIso ? Date.parse(lastIso) : Number.NaN;
  return Number.isNaN(t) ? Infinity : (Date.now() - t) / 86400000;
}

/**
 * 把完整資料備份到雲端硬碟「學會財務憑證／備份」資料夾，並記錄備份時間。
 * 必須在使用者點擊後呼叫（可能跳出 Google 授權視窗）。
 * @param {import('./store.js').Snapshot} snapshot
 * @returns {Promise<string>} 檔名
 */
export async function backupToDrive(snapshot) {
  const folder = await ensureFolder([ROOT_FOLDER, '備份']);
  const name = `會務財務備份_${todayIso()}_${Date.now()}.json`;
  await uploadFile(new Blob([backupJson(snapshot)], { type: 'application/json' }), name, folder, 'application/json');
  const settings = { ...snapshot.settings, lastDriveBackupAt: new Date().toISOString() };
  await saveSettings(settings, '雲端備份時間');
  snapshot.settings = settings;
  return name;
}
