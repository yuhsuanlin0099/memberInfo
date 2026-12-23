/**
 * 收據頁面共用：建立收據資料、載入印章、輸出（PDF、JPG、分享、寄信）、雲端存根。
 */
import { url } from './app.js';
import { ORG_NAME, ORG_TAX_ID } from './firebase-config.js';
import { loadSeal, saveReceipt } from './store.js';
import { loadSealSet, receiptJpeg, receiptPdf } from './receipt-render.js';
import { receiptFileName, mailText } from './receipts.js';
import { isDriveConfigured, getToken, ensureFolder, uploadFile, ROOT_FOLDER } from './drive.js';
import { download } from './export.js';
import { rocYearOf } from './dates.js';
import { el, toast } from './ui.js';

/** @typedef {import('./receipts.js').Receipt} Receipt */
/** @typedef {import('./receipts.js').ReceiptOrg} ReceiptOrg */
/** @typedef {import('./store.js').Settings} Settings */
/** @typedef {import('./receipt-render.js').SealSet} SealSet */

/** @type {Promise<SealSet>|null} */
let sealPromise = null;

/**
 * 載入印章與 Logo（同一頁只載入一次）。
 * @returns {Promise<SealSet>}
 */
export function getSealSet() {
  if (!sealPromise) {
    sealPromise = loadSeal()
      .catch(() => ({ stamp: '', chairSeal: '', signature: '', logo: '' }))
      .then((images) => loadSealSet(images, url('img/logo.png')));
  }
  return sealPromise;
}

/**
 * 開立當時的學會資料。
 * @param {Settings} settings
 * @returns {ReceiptOrg}
 */
export function orgSnapshot(settings) {
  return {
    name: ORG_NAME,
    nameEn: settings.orgNameEn,
    taxId: ORG_TAX_ID,
    address: settings.orgAddress,
    phone: settings.orgPhone,
    email: settings.orgEmail,
    handler: settings.receiptHandler,
    stampTaxNote: settings.stampTaxNote,
    w: Number(settings.receiptSize.w) || 210,
    h: Number(settings.receiptSize.h) || 148
  };
}

/**
 * 空白收據。
 * @param {Settings} settings
 * @returns {Receipt}
 */
export function blankReceipt(settings) {
  return {
    id: '', no: '', date: '', title: '', titleTaxId: '', payer: '', items: [], total: 0, payMethod: '', paidOn: '',
    entryIds: [], memberKey: '', note: '', email: '', verify: '', org: orgSnapshot(settings), status: 'issued', voidReason: '',
    reissues: 0, reissueLog: [], driveId: '', sentAt: '', sentTo: '', outputs: [], createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0
  };
}

/**
 * 記錄一次輸出（下載、分享）。失敗不影響使用者操作。
 * @param {Receipt} r
 * @param {string} kind
 * @returns {Promise<Receipt>}
 */
export async function logOutput(r, kind) {
  try {
    return await saveReceipt({ ...r, outputs: [...r.outputs, { at: new Date().toISOString(), kind }].slice(-100) }, { action: '輸出', reason: kind });
  } catch {
    return r;
  }
}

/**
 * 預先產生檔案（手機分享要在點擊當下就有檔案）。
 * @param {Receipt} r
 * @returns {Promise<{pdf: File, jpg: File}>}
 */
export async function makeFiles(r) {
  const seal = await getSealSet();
  const pdf = await receiptPdf([r], seal, '收執聯');
  const jpg = await receiptJpeg(r, seal, '收執聯');
  const base = receiptFileName(r, '收執聯');
  return {
    pdf: new File([pdf], `${base}.pdf`, { type: 'application/pdf' }),
    jpg: new File([/** @type {BlobPart} */ (jpg)], `${base}.jpg`, { type: 'image/jpeg' })
  };
}

/**
 * 上傳存根聯到雲端硬碟（學會財務憑證／116年／電子收據）。
 * @param {Receipt[]} receipts
 * @param {(done: number, total: number) => void} [onProgress]
 * @returns {Promise<Receipt[]>} 已更新 driveId 的收據
 */
export async function uploadStubs(receipts, onProgress) {
  if (!isDriveConfigured) {
    return receipts;
  }
  await getToken();
  const seal = await getSealSet();
  const out = [];
  for (const [i, r] of receipts.entries()) {
    if (r.driveId) {
      out.push(r);
      continue;
    }
    const folder = await ensureFolder([ROOT_FOLDER, `${rocYearOf(r.date)}年`, '電子收據']);
    const pdf = await receiptPdf([r], seal, '存根聯');
    const uploaded = await uploadFile(pdf, `${receiptFileName(r, '存根聯')}.pdf`, folder, 'application/pdf');
    out.push(await saveReceipt({ ...r, driveId: uploaded.id }, { action: '存根', reason: '存根聯 PDF 已存到雲端硬碟' }));
    onProgress?.(i + 1, receipts.length);
  }
  return out;
}

/**
 * 收據輸出按鈕列。
 * @param {Receipt} receipt
 * @param {(r: Receipt) => void} onChange 收據更新後（例如記錄輸出）
 * @returns {{node: HTMLElement, ready: Promise<void>}}
 */
export function outputButtons(receipt, onChange) {
  let r = receipt;
  /** @type {{pdf: File, jpg: File}|null} */
  let files = null;
  const status = el('p', { class: 'hint', 'aria-live': 'polite', text: '正在產生檔案…' });
  const pdfButton = el('button', { type: 'button', class: 'btn btn-primary', text: '下載 PDF（寄 email、列印）', disabled: true });
  const jpgButton = el('button', { type: 'button', class: 'btn', text: '下載圖片 JPG（傳 LINE）', disabled: true });
  const shareButton = el('button', { type: 'button', class: 'btn', text: '分享（手機：LINE、Gmail…）', disabled: true });
  const mail = mailText(r);
  const gmail = el('a', {
    class: 'btn', target: '_blank', rel: 'noopener',
    href: `https://mail.google.com/mail/?view=cm&fs=1${r.email ? `&to=${encodeURIComponent(r.email)}` : ''}&su=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`,
    text: '用 Gmail 寫信'
  });
  const copyButton = el('button', { type: 'button', class: 'btn', text: '複製訊息文字' });

  const record = (/** @type {string} */ kind) => {
    void logOutput(r, kind).then((next) => {
      r = next;
      onChange(next);
    });
  };
  pdfButton.addEventListener('click', () => {
    if (files) {
      download(files.pdf.name, files.pdf, 'application/pdf');
      record('下載 PDF');
    }
  });
  jpgButton.addEventListener('click', () => {
    if (files) {
      download(files.jpg.name, files.jpg, 'image/jpeg');
      record('下載 JPG');
    }
  });
  shareButton.addEventListener('click', () => {
    if (!files) {
      return;
    }
    const shareFiles = [files.pdf, files.jpg];
    navigator.share({ files: shareFiles, title: mail.subject, text: mail.body })
      .then(() => record('分享'))
      .catch((error) => {
        if (error?.name !== 'AbortError') {
          toast(`無法分享：${error?.message ?? error}`, 'error');
        }
      });
  });
  copyButton.addEventListener('click', () => {
    navigator.clipboard.writeText(`${mail.subject}\n\n${mail.body}`)
      .then(() => toast('已複製，貼到信件或 LINE 後記得附上收據檔案。'))
      .catch(() => toast('無法複製，請手動選取文字。', 'error'));
  });
  gmail.addEventListener('click', () => {
    toast('Gmail 視窗開啟後，請把剛下載的 PDF 拖進信件附件。');
  });

  const ready = makeFiles(r).then((made) => {
    files = made;
    pdfButton.removeAttribute('disabled');
    jpgButton.removeAttribute('disabled');
    const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [made.pdf, made.jpg] });
    if (canShare) {
      shareButton.removeAttribute('disabled');
    } else {
      shareButton.hidden = true;
    }
    status.textContent = `PDF ${Math.round(made.pdf.size / 1024)} KB、JPG ${Math.round(made.jpg.size / 1024)} KB。傳 LINE 請用「檔案」傳送，用照片傳會被壓縮。`;
  }).catch((error) => {
    status.textContent = `產生檔案失敗：${error?.message ?? error}`;
  });

  return {
    node: el('div', {}, [el('div', { class: 'actions' }, [pdfButton, jpgButton, shareButton, gmail, copyButton]), status]),
    ready
  };
}
