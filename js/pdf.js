/**
 * 把 JPEG 圖片包成 PDF（A4，可指定每張圖的位置與實際尺寸）。不需要外部套件。
 * 收據先畫在 canvas 上再轉成圖片，所以產生的 PDF 內容是「壓平」的，無法直接修改文字。
 */

const encoder = new TextEncoder();

/**
 * 從 JPEG 檔頭讀出寬高。
 * @param {Uint8Array} jpeg
 * @returns {{width: number, height: number}}
 */
export function jpegSize(jpeg) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error('不是 JPEG 圖片。');
  }
  let i = 2;
  while (i + 9 < jpeg.length) {
    if (jpeg[i] !== 0xff) {
      i += 1;
      continue;
    }
    const marker = jpeg[i + 1];
    const length = (jpeg[i + 2] << 8) + jpeg[i + 3];
    // SOF0～SOF15（不含 DHT C4、JPG C8、DAC CC）
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (jpeg[i + 5] << 8) + jpeg[i + 6], width: (jpeg[i + 7] << 8) + jpeg[i + 8] };
    }
    i += 2 + length;
  }
  throw new Error('讀不到 JPEG 尺寸。');
}

/**
 * PDF 字串（只用 ASCII；中文標題用 UTF-16 十六進位）。
 * @param {string} s
 * @returns {string}
 */
function pdfText(s) {
  let hex = 'FEFF';
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0xffff) {
      const v = code - 0x10000;
      hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0') + (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
    } else {
      hex += code.toString(16).padStart(4, '0');
    }
  }
  return `<${hex.toUpperCase()}>`;
}

/**
 * @typedef {Object} Placement 一張圖在頁面上的位置（公釐，左上角為原點）
 * @property {Uint8Array} jpeg
 * @property {number} x
 * @property {number} y
 * @property {number} w
 * @property {number} h
 */

const MM = 72 / 25.4;

/**
 * 產生 PDF（A4 直式）。
 * @param {Placement[][]} pages 每頁要放的圖
 * @param {{title?: string, author?: string}} [info]
 * @returns {Uint8Array}
 */
export function imagesToPdf(pages, info = {}) {
  const A4_W = 595.28;
  const A4_H = 841.89;
  /** @type {(Uint8Array|string)[][]} 每個物件的內容片段 */
  const objects = [];
  const add = (/** @type {(Uint8Array|string)[]} */ parts) => {
    objects.push(parts);
    return objects.length;
  };
  const catalogId = add([]);
  const pagesId = add([]);
  const infoId = add([`<< /Title ${pdfText(info.title ?? '')} /Author ${pdfText(info.author ?? '')} /Producer (memberInfo) >>`]);
  const pageIds = [];
  for (const placements of pages) {
    const names = [];
    let content = '';
    for (const [i, p] of placements.entries()) {
      const { width, height } = jpegSize(p.jpeg);
      const imageId = add([`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, '\nendstream']);
      names.push(`/Im${i} ${imageId} 0 R`);
      const w = p.w * MM;
      const h = p.h * MM;
      content += `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${(p.x * MM).toFixed(2)} ${(A4_H - p.y * MM - h).toFixed(2)} cm /Im${i} Do Q\n`;
    }
    const contentId = add([`<< /Length ${content.length} >>\nstream\n${content}endstream`]);
    pageIds.push(add([`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /XObject << ${names.join(' ')} >> >> /Contents ${contentId} 0 R >>`]));
  }
  objects[catalogId - 1] = [`<< /Type /Catalog /Pages ${pagesId} 0 R >>`];
  objects[pagesId - 1] = [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`];

  /** @type {Uint8Array[]} */
  const chunks = [];
  let offset = 0;
  const push = (/** @type {Uint8Array|string} */ part) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    offset += bytes.length;
  };
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  const offsets = [];
  for (const [i, parts] of objects.entries()) {
    offsets.push(offset);
    push(`${i + 1} 0 obj\n`);
    parts.forEach(push);
    push('\nendobj\n');
  }
  const xref = offset;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (const o of offsets) {
    push(`${String(o).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
