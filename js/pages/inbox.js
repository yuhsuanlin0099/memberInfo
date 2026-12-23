/**
 * 待整理收據：活動現場先拍照上傳，回家再整理成收支。
 */
import { startPage, url } from '../app.js';
import { saveInbox, newId } from '../store.js';
import { isDriveConfigured, hasToken, getToken, ensureFolder, uploadFile, prepareUpload, makeThumbnail, safeFileName, driveViewUrl, ROOT_FOLDER } from '../drive.js';
import { todayIso, toRoc, rocYearOf, formatTimestamp } from '../dates.js';
import { el, $, toast, confirmDialog, formatNumber, statusBadge, append } from '../ui.js';
import { field, input, moneyInput } from '../forms.js';

/** @typedef {import('../store.js').InboxItem} InboxItem */

startPage('ledger', ({ inbox }) => {
  const main = $('#main');
  const amount = moneyInput(null);
  const note = input({ maxlength: 60, placeholder: '例：秋展布展 五金行' });
  const cameraInput = /** @type {HTMLInputElement} */ (input({ type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden', 'aria-label': '拍照' }));
  const fileInput = /** @type {HTMLInputElement} */ (input({ type: 'file', accept: 'image/*,application/pdf', multiple: true, class: 'visually-hidden', 'aria-label': '選擇檔案' }));
  const cameraButton = el('button', { type: 'button', class: 'btn btn-primary btn-large', text: '📷 拍收據' });
  const fileButton = el('button', { type: 'button', class: 'btn btn-large', text: '選擇照片／PDF' });
  const status = el('p', { class: 'hint', 'aria-live': 'polite' });

  /** @param {HTMLInputElement} picker */
  const open = (picker) => {
    if (!isDriveConfigured) {
      toast('尚未設定 Google 雲端硬碟，請依 README 設定。', 'error');
      return;
    }
    if (hasToken()) {
      picker.click();
      return;
    }
    status.textContent = '正在連結 Google 雲端硬碟…';
    getToken().then(() => {
      status.textContent = '已連結雲端硬碟，請再按一次。';
    }).catch((error) => {
      status.textContent = String(error?.message ?? error);
    });
  };
  cameraButton.addEventListener('click', () => open(cameraInput));
  fileButton.addEventListener('click', () => open(fileInput));

  /** @param {HTMLInputElement} picker */
  const upload = async (picker) => {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    if (files.length === 0) {
      return;
    }
    const amt = amount.read();
    if (amt === undefined) {
      toast('金額請填數字，或空著。', 'error');
      return;
    }
    const today = todayIso();
    const folder = await ensureFolder([ROOT_FOLDER, `${rocYearOf(today)}年`, '待整理']);
    /** @type {InboxItem} */
    const item = {
      id: newId('I'), date: today, amount: amt, note: note.value.trim(), attachments: [], status: 'open', entryId: '',
      createdAt: '', createdBy: '', updatedAt: '', updatedBy: '', rev: 0
    };
    for (const [i, file] of files.entries()) {
      status.textContent = `上傳中：${file.name}…`;
      const blob = await prepareUpload(file);
      const ext = (file.name.match(/\.[a-z0-9]+$/iu)?.[0] ?? (file.type === 'application/pdf' ? '.pdf' : '.jpg')).toLowerCase();
      const name = safeFileName(`${toRoc(today).replace(/\//gu, '')}_待整理_${item.note || '收據'}_${amt ?? ''}_${i + 1}${ext}`);
      const uploaded = await uploadFile(blob, name, folder, file.type || 'application/octet-stream');
      item.attachments.push({ driveId: uploaded.id, name, mime: file.type, thumb: await makeThumbnail(blob), uploadedAt: new Date().toISOString() });
    }
    await saveInbox(item, { isNew: true });
    toast('已存到待整理。');
    window.location.reload();
  };
  for (const picker of [cameraInput, fileInput]) {
    picker.addEventListener('change', () => {
      upload(picker).catch((error) => {
        status.textContent = `上傳失敗：${error?.message ?? error}`;
      });
    });
  }

  /**
   * 一筆待整理。
   * @param {InboxItem} item
   * @returns {HTMLElement}
   */
  const card = (item) => {
    const discard = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '捨棄' });
    discard.addEventListener('click', () => {
      void confirmDialog('捨棄這張待整理收據？（雲端硬碟裡的照片不會被刪除）', { okText: '捨棄', danger: true }).then((ok) => {
        if (ok) {
          saveInbox({ ...item, status: 'discarded' }, { action: '捨棄' }).then(() => window.location.reload())
            .catch((error) => toast(`失敗：${error?.message ?? error}`, 'error'));
        }
      });
    });
    return el('article', { class: 'inbox-item' }, [
      el('div', { class: 'attachments' }, item.attachments.map((a) => el('a', { href: driveViewUrl(a.driveId), target: '_blank', rel: 'noopener' }, [
        a.thumb ? el('img', { src: a.thumb, alt: a.name, loading: 'lazy' }) : el('span', { class: 'attachment-file', text: 'PDF' })
      ]))),
      el('p', { text: `${toRoc(item.date)}　${item.note || '（未寫說明）'}${item.amount !== null ? `　${formatNumber(item.amount)} 元` : ''}` }),
      el('p', { class: 'hint', text: `上傳：${formatTimestamp(item.createdAt)}` }),
      item.status === 'open'
        ? el('div', { class: 'actions' }, [
          el('a', { class: 'btn btn-primary btn-small', href: url(`html/entry.html?kind=expense&inbox=${encodeURIComponent(item.id)}`), text: '整理成支出' }),
          el('a', { class: 'btn btn-small', href: url(`html/entry.html?kind=income&inbox=${encodeURIComponent(item.id)}`), text: '整理成收入' }),
          discard
        ])
        : el('p', {}, [statusBadge(item.status === 'done' ? '已整理' : '已捨棄'), item.entryId ? el('a', { href: url(`html/entry.html?id=${encodeURIComponent(item.entryId)}`), text: ' 查看收支' }) : null])
    ]);
  };

  const pending = inbox.filter((x) => x.status === 'open').sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const finished = inbox.filter((x) => x.status !== 'open').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 30);
  const doneBox = el('details', {}, [el('summary', { text: `最近整理過的（${finished.length}）` }), el('div', { class: 'inbox-grid' }, finished.map(card))]);
  append(main,
    el('p', { class: 'breadcrumb' }, [el('a', { href: url('html/ledger.html'), text: '← 收支明細' })]),
    el('h1', { text: '待整理收據' }),
    el('section', { class: 'card' }, [
      el('p', { class: 'hint', text: '在活動現場先拍照存起來，回家再補科目、經手人等資料。照片存在雲端硬碟「學會財務憑證／年度／待整理」。' }),
      el('div', { class: 'form-grid' }, [field('金額（可空白）', amount.input), field('說明（可空白）', note)]),
      el('div', { class: 'actions' }, [cameraButton, fileButton]), cameraInput, fileInput, status
    ]),
    el('section', { class: 'card' }, [
      el('h2', { text: `還沒整理（${pending.length}）` }),
      pending.length ? el('div', { class: 'inbox-grid' }, pending.map(card)) : el('p', { class: 'hint', text: '沒有待整理的收據。' })
    ]),
    finished.length ? el('section', { class: 'card' }, [doneBox]) : null
  );
});
