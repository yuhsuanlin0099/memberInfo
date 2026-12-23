/**
 * 把電子收據畫在 canvas 上（版面照紙本收據，預設 A5 橫式、300 dpi），再輸出 JPG／PDF。
 * 收據是一張圖，PDF 裡沒有可以修改的文字。
 */
import { toChineseAmount } from './finance.js';
import { imagesToPdf } from './pdf.js';
import { receiptNotes, RECEIPT_CATEGORIES, OTHER_CATEGORY, EXTRA_ROWS } from './receipts.js';

/** @typedef {import('./receipts.js').Receipt} Receipt */

/**
 * @typedef {Object} SealSet 已載入的圖
 * @property {CanvasImageSource|null} logo 白字透明底的 Logo
 * @property {CanvasImageSource|null} stamp 學會章
 * @property {CanvasImageSource|null} chairSeal 負責人章
 * @property {CanvasImageSource|null} signature 經手人簽名
 */

/** 設計尺寸（公釐）。實際尺寸不同時等比例縮放置中。 */
const DESIGN_W = 210;
const DESIGN_H = 148;
export const DPI = 300;

const SANS = '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", "Heiti TC", sans-serif';
const SERIF = '"Noto Serif TC", "Songti TC", "PMingLiU", "MingLiU", serif';
const INK = '#111';
const RED = '#c0262d';

/**
 * 民國日期（中華民國 116 年 1 月 5 日）。
 * @param {string} iso
 * @returns {string}
 */
export function rocLong(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(iso);
  if (!m) {
    return '';
  }
  return `中華民國 ${Number(m[1]) - 1911} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`;
}

/**
 * 依寬度斷行。
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} maxWidth
 * @returns {string[]}
 */
function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = '';
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) {
    lines.push(line);
  }
  return lines;
}

/**
 * 文字太長時縮小字級。
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {number} size 預設字級（公釐）
 * @param {number} maxWidth
 * @param {string} weight
 * @param {string} family
 * @returns {number} 實際字級
 */
function fitFont(ctx, text, size, maxWidth, weight = '400', family = SANS) {
  let s = size;
  ctx.font = `${weight} ${s}px ${family}`;
  while (s > size * 0.6 && ctx.measureText(text).width > maxWidth) {
    s -= 0.1;
    ctx.font = `${weight} ${s}px ${family}`;
  }
  return s;
}

/**
 * 依比例把圖放進框內。
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} img
 * @param {number} x
 * @param {number} y
 * @param {number} w
 * @param {number} h
 */
function drawFit(ctx, img, x, y, w, h) {
  const iw = /** @type {any} */ (img).naturalWidth || /** @type {any} */ (img).width;
  const ih = /** @type {any} */ (img).naturalHeight || /** @type {any} */ (img).height;
  if (!iw || !ih) {
    return;
  }
  const s = Math.min(w / iw, h / ih);
  ctx.drawImage(img, x + (w - iw * s) / 2, y + (h - ih * s) / 2, iw * s, ih * s);
}

/**
 * 畫線。
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} x1
 * @param {number} y1
 * @param {number} x2
 * @param {number} y2
 * @param {number} width
 */
function line(ctx, x1, y1, x2, y2, width) {
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/**
 * 畫一張收據。
 * @param {HTMLCanvasElement} canvas
 * @param {Receipt} r
 * @param {SealSet} seal
 * @param {'收執聯'|'存根聯'} copy
 * @param {number} [dpi] 預覽可用較低解析度
 */
export function drawReceipt(canvas, r, seal, copy, dpi = DPI) {
  const pxPerMm = dpi / 25.4;
  canvas.width = Math.round(r.org.w * pxPerMm);
  canvas.height = Math.round(r.org.h * pxPerMm);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const s = Math.min(r.org.w / DESIGN_W, r.org.h / DESIGN_H);
  ctx.setTransform(pxPerMm * s, 0, 0, pxPerMm * s, (r.org.w - DESIGN_W * s) / 2 * pxPerMm, (r.org.h - DESIGN_H * s) / 2 * pxPerMm);
  ctx.textBaseline = 'alphabetic';
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;

  // 浮水印：抬頭專用（避免挪用到其他單位）
  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.035)';
  ctx.font = `600 6px ${SANS}`;
  ctx.textAlign = 'left';
  ctx.rotate(-Math.PI / 9);
  const mark = `${r.title} 專用　`;
  const markW = ctx.measureText(mark).width;
  for (let y = -40; y < 220; y += 16) {
    for (let x = -80 + ((y / 16) % 2) * markW / 2; x < 260; x += markW) {
      ctx.fillText(mark, x, y);
    }
  }
  ctx.restore();

  // ── 左上 Logo 與名稱 ──
  ctx.fillStyle = INK;
  ctx.fillRect(7, 6, 50, 14);
  if (seal.logo) {
    drawFit(ctx, seal.logo, 9, 7.2, 46, 11.6);
  } else {
    ctx.fillStyle = '#fff';
    ctx.font = `700 9px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.fillText('基礎造形', 32, 16.5);
  }
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  fitFont(ctx, r.org.name, 4.6, 52, '700');
  ctx.fillText(r.org.name, 7, 26);
  fitFont(ctx, r.org.nameEn, 2.3, 60, '400');
  ctx.fillText(r.org.nameEn, 7, 30);

  // ── 標題 ──
  ctx.textAlign = 'center';
  ctx.font = `700 11px ${SANS}`;
  ctx.fillText('收　　據', 104, 19);
  line(ctx, 80, 23, 128, 23, 0.6);
  ctx.font = `400 2.8px ${SANS}`;
  ctx.fillText('（電子收據）', 104, 27.5);

  // ── 號碼 ──
  ctx.textAlign = 'right';
  ctx.font = `700 6px ${SANS}`;
  ctx.fillStyle = RED;
  const noW = ctx.measureText(r.no).width;
  ctx.fillText(r.no, 200, 16);
  ctx.fillStyle = INK;
  ctx.font = `700 4.6px ${SANS}`;
  ctx.fillText('NO.', 200 - noW - 1.5, 16);
  if (r.reissues > 0) {
    ctx.fillStyle = RED;
    ctx.font = `700 3.4px ${SANS}`;
    ctx.fillText(`補發（第 ${r.reissues} 次）`, 200, 22);
    ctx.fillStyle = INK;
  }

  // ── 抬頭 ──
  ctx.textAlign = 'left';
  const titleText = r.title;
  const taxText = r.titleTaxId ? `（統一編號 ${r.titleTaxId}）` : '';
  ctx.font = `400 3.2px ${SANS}`;
  const taxW = taxText ? ctx.measureText(taxText).width + 2 : 0;
  fitFont(ctx, titleText, 6, 140 - taxW, '500');
  ctx.fillText(titleText, 10, 41.5);
  if (taxText) {
    const tw = ctx.measureText(titleText).width;
    ctx.font = `400 3.2px ${SANS}`;
    ctx.fillText(taxText, 12 + tw, 41.5);
  }
  line(ctx, 7, 43.5, 150, 43.5, 0.35);
  ctx.font = `700 4.6px ${SANS}`;
  ctx.fillText('台　照', 154, 43);

  ctx.font = `700 4.4px ${SANS}`;
  ctx.fillText('茲收到下列款項', 7, 52);
  ctx.textAlign = 'right';
  ctx.font = `500 4px ${SANS}`;
  ctx.fillText(rocLong(r.date), 200, 52);

  // ── 表格 ──
  const top = 55.5;
  const headH = 7;
  const rowH = 6.2;
  const rows = RECEIPT_CATEGORIES.length + EXTRA_ROWS;
  const totalTop = top + headH + rowH * rows;
  const bottom = totalTop + 8.5;
  const colAmt = 108;
  const colRight = 150;
  const right = 200;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.5;
  ctx.strokeRect(7, top, right - 7, bottom - top);
  line(ctx, colRight, top, colRight, bottom, 0.5);
  line(ctx, colAmt, top, colAmt, totalTop, 0.3);
  line(ctx, 7, top + headH, colRight, top + headH, 0.4);
  for (let i = 1; i <= rows; i += 1) {
    line(ctx, 7, top + headH + rowH * i, colRight, top + headH + rowH * i, i === rows ? 0.4 : 0.25);
  }
  ctx.textAlign = 'center';
  ctx.font = `700 4.2px ${SANS}`;
  ctx.fillText('名　　稱', (7 + colAmt) / 2, top + 5);
  ctx.fillText('金　　額', (colAmt + colRight) / 2, top + 5);

  /**
   * 一行品項。
   * @param {number} i 行號
   * @param {boolean|null} checked null＝沒有勾選框
   * @param {string} label
   * @param {string} detail
   * @param {number|null} amount
   */
  const itemRow = (i, checked, label, detail, amount) => {
    const base = top + headH + rowH * i + 4.4;
    let x = 9;
    ctx.textAlign = 'left';
    if (checked !== null) {
      ctx.lineWidth = 0.3;
      ctx.strokeRect(x, base - 3.3, 3.4, 3.4);
      if (checked) {
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(x + 0.6, base - 1.6);
        ctx.lineTo(x + 1.5, base - 0.4);
        ctx.lineTo(x + 3.2, base - 3.4);
        ctx.stroke();
      }
      x += 5;
    }
    ctx.font = `700 3.7px ${SANS}`;
    ctx.fillText(label, x, base);
    const lw = label ? ctx.measureText(label).width + 1 : 0;
    if (detail) {
      fitFont(ctx, `（${detail}）`, 3.2, colAmt - x - lw - 1.5, '400');
      ctx.fillText(`（${detail}）`, x + lw, base);
    }
    ctx.textAlign = 'right';
    ctx.font = `500 3.9px ${SANS}`;
    ctx.fillText(amount === null ? '—' : amount.toLocaleString('en-US'), colRight - 2.5, base);
  };

  RECEIPT_CATEGORIES.forEach((cat, i) => {
    const items = r.items.filter((x) => x.cat === cat);
    const sum = items.reduce((t, x) => t + x.amount, 0);
    itemRow(i, items.length > 0, cat, items.map((x) => x.text).filter(Boolean).join('、'), items.length > 0 ? sum : null);
  });
  let extra = RECEIPT_CATEGORIES.length;
  for (const item of r.items.filter((x) => x.cat === OTHER_CATEGORY)) {
    itemRow(extra, true, item.text, '', item.amount);
    extra += 1;
  }
  if (r.payer) {
    const base = top + headH + rowH * extra + 4.4;
    ctx.textAlign = 'left';
    fitFont(ctx, `（繳款人：${r.payer}）`, 3.6, colAmt - 12, '500');
    ctx.fillText(`（繳款人：${r.payer}）`, 9, base);
    extra += 1;
  }
  if (extra < rows) {
    const y0 = top + headH + rowH * extra;
    ctx.font = `400 3.2px ${SANS}`;
    if (rows - extra >= 2) {
      ctx.textAlign = 'center';
      ctx.fillText('以 下 空 白', (7 + colAmt) / 2, y0 + 4.2);
      line(ctx, 7, totalTop, colRight, y0 + rowH, 0.25);
    } else {
      ctx.textAlign = 'left';
      ctx.fillText('以下空白', 9, y0 + 4.2);
      line(ctx, 9 + ctx.measureText('以下空白').width + 2, y0 + rowH / 2, colRight - 2, y0 + rowH / 2, 0.25);
    }
  }

  // 合計
  const totalBase = totalTop + 5.8;
  ctx.textAlign = 'left';
  fitFont(ctx, `合計新臺幣 ${toChineseAmount(r.total)}`, 4.4, colAmt - 12, '700');
  ctx.fillText(`合計新臺幣 ${toChineseAmount(r.total)}`, 9, totalBase);
  ctx.textAlign = 'right';
  ctx.font = `700 4.2px ${SANS}`;
  ctx.fillText(`NT$ ${r.total.toLocaleString('en-US')}`, colRight - 2.5, totalBase);

  // ── 右欄：統編、印章、經手人 ──
  ctx.textAlign = 'left';
  ctx.font = `700 3.2px ${SANS}`;
  ctx.fillText(`學會統一編號：${r.org.taxId}`, colRight + 2.5, top + 6);
  ctx.fillText('學會章', colRight + 2.5, top + 12);
  if (seal.stamp) {
    drawFit(ctx, seal.stamp, colRight + 9, top + 14, 30, 29);
  }
  ctx.fillText('負責人', colRight + 2.5, top + 47.5);
  if (seal.chairSeal) {
    drawFit(ctx, seal.chairSeal, colRight + 2.5, top + 49.5, 16, 15);
  }
  ctx.fillText('經手人', colRight + 24, top + 47.5);
  if (seal.signature) {
    drawFit(ctx, seal.signature, colRight + 23, top + 50, 24, 13);
  } else if (r.org.handler) {
    ctx.textAlign = 'center';
    fitFont(ctx, r.org.handler, 4.6, 23, '400', SERIF);
    ctx.fillText(r.org.handler, colRight + 35, top + 59);
  }

  // 聯別（直排）
  ctx.textAlign = 'center';
  ctx.font = `700 3.4px ${SANS}`;
  [...copy].forEach((ch, i) => ctx.fillText(ch, 204.5, top + 30 + i * 4.4));

  // ── 宣告事項 ──
  ctx.textAlign = 'left';
  ctx.fillStyle = '#222';
  let noteY = bottom + 3.8;
  const notes = receiptNotes(r);
  if (r.note) {
    notes.unshift(`備註：${r.note}`);
  }
  const contact = [r.org.address ? `地址：${r.org.address}` : '', r.org.phone ? `電話：${r.org.phone}` : ''].filter(Boolean).join('　');
  if (contact) {
    notes.push(`本會${contact}`);
  }
  ctx.font = `400 2.5px ${SANS}`;
  for (const n of notes) {
    for (const l of wrap(ctx, `・${n}`, 194)) {
      if (noteY > DESIGN_H - 1) {
        break;
      }
      ctx.fillText(l, 7, noteY);
      noteY += 3.05;
    }
  }

  // ── 作廢 ──
  if (r.status === 'void') {
    ctx.save();
    ctx.translate(DESIGN_W / 2, DESIGN_H / 2);
    ctx.rotate(-Math.PI / 9);
    ctx.fillStyle = 'rgba(192, 38, 45, 0.6)';
    ctx.font = `700 34px ${SANS}`;
    ctx.textAlign = 'center';
    ctx.fillText('作　廢', 0, 12);
    ctx.restore();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * canvas → JPEG bytes。
 * @param {HTMLCanvasElement} canvas
 * @param {number} [quality]
 * @returns {Promise<Uint8Array>}
 */
export async function canvasJpeg(canvas, quality = 0.9) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('無法產生圖片。'))), 'image/jpeg', quality);
  });
  return new Uint8Array(await /** @type {Blob} */ (blob).arrayBuffer());
}

/**
 * 收據 JPG。
 * @param {Receipt} r
 * @param {SealSet} seal
 * @param {'收執聯'|'存根聯'} copy
 * @returns {Promise<Uint8Array>}
 */
export async function receiptJpeg(r, seal, copy) {
  const canvas = document.createElement('canvas');
  drawReceipt(canvas, r, seal, copy);
  return canvasJpeg(canvas);
}

/**
 * 收據 PDF：A4 直式。一張時放在上半頁、實際尺寸；多張時每頁兩張（略縮小，留給印表機邊界）。
 * @param {Receipt[]} receipts
 * @param {SealSet} seal
 * @param {'收執聯'|'存根聯'} copy
 * @returns {Promise<Blob>}
 */
export async function receiptPdf(receipts, seal, copy) {
  /** @type {import('./pdf.js').Placement[][]} */
  const pages = [];
  const single = receipts.length === 1;
  for (const [i, r] of receipts.entries()) {
    const jpeg = await receiptJpeg(r, seal, copy);
    if (single) {
      const w = Math.min(r.org.w, 210);
      const h = r.org.h * (w / r.org.w);
      pages.push([{ jpeg, x: (210 - w) / 2, y: 4, w, h }]);
    } else {
      const scale = Math.min(200 / r.org.w, 142 / r.org.h);
      const w = r.org.w * scale;
      const h = r.org.h * scale;
      const slot = i % 2;
      if (slot === 0) {
        pages.push([]);
      }
      pages[pages.length - 1].push({ jpeg, x: (210 - w) / 2, y: slot === 0 ? 5 : 150, w, h });
    }
  }
  const first = receipts[0];
  const pdf = imagesToPdf(pages, { title: single ? `收據 ${first.no}` : `收據 ${first.no}～${receipts[receipts.length - 1].no}`, author: first.org.name });
  return new Blob([/** @type {BlobPart} */ (pdf)], { type: 'application/pdf' });
}

/**
 * 載入圖片。
 * @param {string} src
 * @returns {Promise<HTMLImageElement|null>}
 */
export function loadImage(src) {
  if (!src) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.addEventListener('load', () => resolve(img));
    img.addEventListener('error', () => resolve(null));
    img.src = src;
  });
}

/**
 * Logo 轉成白字透明底（貼在黑底上）。
 * @param {HTMLImageElement} img
 * @returns {HTMLCanvasElement}
 */
export function whiteLogo(img) {
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const dark = 255 - (px[i] + px[i + 1] + px[i + 2]) / 3;
    px[i + 3] = Math.round(dark * (px[i + 3] / 255));
    px[i] = 255;
    px[i + 1] = 255;
    px[i + 2] = 255;
  }
  ctx.putImageData(data, 0, 0);
  return canvas;
}

/**
 * 載入全部印章與 Logo。
 * @param {{stamp: string, chairSeal: string, signature: string, logo: string}} images data URL
 * @param {string} defaultLogo 網站內建 Logo 的網址
 * @returns {Promise<SealSet>}
 */
export async function loadSealSet(images, defaultLogo) {
  const [logo, stamp, chairSeal, signature] = await Promise.all([
    loadImage(images.logo || defaultLogo), loadImage(images.stamp), loadImage(images.chairSeal), loadImage(images.signature)
  ]);
  return { logo: logo ? whiteLogo(logo) : null, stamp, chairSeal, signature };
}

/**
 * 處理上傳的印章、簽名或 Logo：縮小、白底變透明，輸出 PNG data URL。
 * @param {File} file
 * @param {number} maxSize
 * @returns {Promise<string>}
 */
export async function prepareSealImage(file, maxSize = 700) {
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/avif'].includes(file.type)) {
    throw new Error('請上傳 PNG、JPG、WebP 或 AVIF 圖片。');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('圖片太大（超過 10 MB）。');
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  for (let i = 0; i < px.length; i += 4) {
    const light = (px[i] + px[i + 1] + px[i + 2]) / 3;
    if (light > 225) {
      px[i + 3] = 0;
    } else if (light > 190) {
      px[i + 3] = Math.round(px[i + 3] * (225 - light) / 35);
    }
  }
  ctx.putImageData(data, 0, 0);
  const url = canvas.toDataURL('image/png');
  if (url.length > 700 * 1024) {
    throw new Error('處理後的圖檔仍太大，請裁切到只剩印章後再上傳。');
  }
  return url;
}

