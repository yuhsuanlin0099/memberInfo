/**
 * 文件櫃：學會的計畫書、核定函、合約、表單範本、章程、會議資料，集中成一份清單。
 * 檔案放在你的雲端硬碟，系統只存名稱、分類與連結；任何一台電腦登入就找得到。
 */
import { startPage, url } from '../app.js';
import { saveSettings } from '../store.js';
import { isDriveConfigured, getToken, ensureFolder, uploadFile, prepareUpload, safeFileName, driveViewUrl, ROOT_FOLDER } from '../drive.js';
import { DOC_CATEGORIES, isSafeUrl } from '../grantwork.js';
import { todayIso, toRoc, formatTimestamp } from '../dates.js';
import { el, $, toast, confirmDialog, replace, queryParam } from '../ui.js';
import { field, input, select, textarea } from '../forms.js';

/** @typedef {import('../grantwork.js').DocItem} DocItem */

startPage('docs', ({ settings, grants }) => {
  const main = $('#main');
  const persist = async (/** @type {Partial<typeof settings>} */ patch, /** @type {string} */ label) => {
    const next = { ...settings, ...patch };
    await saveSettings(next, label);
    Object.assign(settings, next);
  };

  // ── 雲端硬碟資料夾 ──
  const folderUrl = input({ type: 'url', value: settings.docFolderUrl, maxlength: 300, placeholder: 'https://drive.google.com/drive/folders/…' });
  const folderOpen = el('a', { class: 'btn', target: '_blank', rel: 'noopener', text: '開啟資料夾' });
  const syncFolder = () => {
    if (isSafeUrl(settings.docFolderUrl)) {
      folderOpen.setAttribute('href', settings.docFolderUrl);
      folderOpen.hidden = false;
    } else {
      folderOpen.hidden = true;
    }
  };
  syncFolder();
  const folderSave = el('button', { type: 'button', class: 'btn', text: '儲存' });
  folderSave.addEventListener('click', () => {
    const v = folderUrl.value.trim();
    if (v && !isSafeUrl(v)) {
      toast('請貼 https 開頭的網址。', 'error');
      return;
    }
    persist({ docFolderUrl: v }, '文件櫃資料夾').then(() => {
      syncFolder();
      toast('已儲存。');
    }).catch((e) => toast(`儲存失敗：${e?.message ?? e}`, 'error'));
  });

  // ── 新增／編輯 ──
  const grantOptions = [{ value: '', label: '（不屬於補助案）' }, ...grants.map((g) => ({ value: g.id, label: g.name }))];
  const presetGrant = grants.some((g) => g.id === queryParam('grant')) ? queryParam('grant') : '';
  const title = input({ maxlength: 80, placeholder: '例：116 年國科會核定函' });
  const category = select([...DOC_CATEGORIES], presetGrant ? '國科會補助案' : (DOC_CATEGORIES.includes(queryParam('category')) ? queryParam('category') : DOC_CATEGORIES[0]));
  const grantSel = select(grantOptions, presetGrant);
  const year = input({ inputmode: 'numeric', maxlength: 3, placeholder: '例：116（不分年度可空白）' });
  const link = input({ type: 'url', maxlength: 500, placeholder: '雲端硬碟檔案的連結（在檔案上按右鍵 →「共用」→「複製連結」）' });
  const note = textarea('', 2);
  const fileInput = /** @type {HTMLInputElement} */ (el('input', { type: 'file', class: 'visually-hidden', id: 'doc-file' }));
  const fileLabel = el('label', { class: 'btn', for: 'doc-file', text: '或從這台電腦上傳…' });
  const status = el('p', { class: 'hint', 'aria-live': 'polite' });
  const submit = el('button', { type: 'submit', class: 'btn btn-primary', text: '加入文件櫃' });
  const cancel = el('button', { type: 'button', class: 'btn', text: '取消編輯', hidden: '' });
  /** @type {string} */
  let editingId = '';

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) {
      return;
    }
    if (!isDriveConfigured) {
      toast('還沒設定雲端硬碟上傳。', 'error');
      return;
    }
    try {
      await getToken();
      status.textContent = `上傳中：${file.name}（${Math.round(file.size / 1024 / 1024 * 10) / 10} MB）…`;
      const folder = await ensureFolder([ROOT_FOLDER, '文件', category.value]);
      const uploaded = await uploadFile(await prepareUpload(file), safeFileName(file.name), folder, file.type || 'application/octet-stream');
      link.value = driveViewUrl(uploaded.id);
      if (!title.value.trim()) {
        title.value = file.name.replace(/\.[^.]+$/u, '');
      }
      status.textContent = `已上傳到雲端硬碟「${ROOT_FOLDER}／文件／${category.value}」，按「加入文件櫃」完成。`;
    } catch (error) {
      status.textContent = `上傳失敗：${/** @type {any} */ (error)?.message ?? error}。也可以先在雲端硬碟網頁上傳，再把連結貼上。`;
    }
  });

  const resetForm = () => {
    editingId = '';
    title.value = '';
    link.value = '';
    note.value = '';
    year.value = '';
    grantSel.value = presetGrant;
    submit.textContent = '加入文件櫃';
    cancel.hidden = true;
  };
  cancel.addEventListener('click', resetForm);

  const form = el('form', { class: 'card', novalidate: '' }, [
    el('h2', { text: '加入文件' }),
    el('div', { class: 'form-grid' }, [field('名稱', title), field('分類', category), field('相關補助案', grantSel), field('年度', year)]),
    field('連結', link), el('div', { class: 'actions' }, [fileLabel, fileInput]), status,
    field('說明', note, '例：核定 283,000 元、文號、哪一次會議'),
    el('div', { class: 'form-actions' }, [cancel, submit])
  ]);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const u = link.value.trim();
    if (!title.value.trim()) {
      toast('請填名稱。', 'error');
      return;
    }
    if (!isSafeUrl(u)) {
      toast('請貼 https 開頭的連結，或用「從這台電腦上傳」。', 'error');
      return;
    }
    const y = year.value.trim();
    if (y && !/^\d{2,3}$/u.test(y)) {
      toast('年度請填民國年數字。', 'error');
      return;
    }
    /** @type {DocItem} */
    const item = {
      id: editingId || `D${Date.now().toString(36)}`, title: title.value.trim(), category: category.value, url: u, note: note.value.trim(),
      grantId: grantSel.value, year: y ? Number(y) : 0, updatedAt: new Date().toISOString()
    };
    const documents = editingId ? settings.documents.map((d) => (d.id === editingId ? item : d)) : [...settings.documents, item];
    submit.setAttribute('disabled', '');
    persist({ documents }, editingId ? '修改文件' : '新增文件').then(() => {
      toast(editingId ? '已更新。' : '已加入文件櫃。');
      resetForm();
      render();
    }).catch((e) => toast(`儲存失敗：${e?.message ?? e}`, 'error')).finally(() => submit.removeAttribute('disabled'));
  });

  // ── 清單 ──
  const search = input({ type: 'search', placeholder: '搜尋名稱、說明', 'aria-label': '搜尋文件' });
  const filterCat = select([{ value: '', label: '全部分類' }, ...DOC_CATEGORIES.map((c) => ({ value: c, label: c }))], presetGrant ? '' : (DOC_CATEGORIES.includes(queryParam('category')) ? queryParam('category') : ''));
  const listBox = el('div');
  const render = () => {
    const q = search.value.trim().toLowerCase();
    const items = settings.documents
      .filter((d) => !filterCat.value || d.category === filterCat.value)
      .filter((d) => !q || `${d.title} ${d.note} ${d.year || ''}`.toLowerCase().includes(q))
      .sort((a, b) => (b.year - a.year) || a.title.localeCompare(b.title, 'zh-Hant-TW'));
    if (items.length === 0) {
      replace(listBox, el('p', { class: 'hint', text: settings.documents.length ? '沒有符合的文件。' : '文件櫃是空的。先在上面加入第一份文件。' }));
      return;
    }
    const groups = DOC_CATEGORIES.map((c) => ({ c, list: items.filter((d) => d.category === c) })).filter((g) => g.list.length);
    replace(listBox, ...groups.map((g) => el('section', { class: 'card' }, [
      el('h2', { text: `${g.c}（${g.list.length}）` }),
      el('ul', { class: 'doc-list' }, g.list.map((d) => {
        const copy = el('button', { type: 'button', class: 'btn btn-small', text: '複製連結' });
        copy.addEventListener('click', () => {
          navigator.clipboard.writeText(d.url).then(() => toast('已複製連結。要給別人看，記得在雲端硬碟把這個檔案設成「知道連結的人可檢視」。'))
            .catch(() => toast(d.url));
        });
        const edit = el('button', { type: 'button', class: 'btn btn-small', text: '編輯' });
        edit.addEventListener('click', () => {
          editingId = d.id;
          title.value = d.title;
          category.value = d.category;
          grantSel.value = d.grantId;
          year.value = d.year ? String(d.year) : '';
          link.value = d.url;
          note.value = d.note;
          submit.textContent = '儲存修改';
          cancel.hidden = false;
          form.scrollIntoView({ behavior: 'smooth' });
        });
        const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
        remove.addEventListener('click', async () => {
          if (!(await confirmDialog(`從文件櫃移除「${d.title}」？雲端硬碟裡的檔案不會被刪除。`, { okText: '移除' }))) {
            return;
          }
          persist({ documents: settings.documents.filter((x) => x.id !== d.id) }, '移除文件').then(render)
            .catch((e) => toast(`移除失敗：${e?.message ?? e}`, 'error'));
        });
        const g2 = grants.find((x) => x.id === d.grantId);
        return el('li', {}, [
          el('div', { class: 'doc-main' }, [
            isSafeUrl(d.url) ? el('a', { href: d.url, target: '_blank', rel: 'noopener', text: d.title }) : el('span', { text: d.title }),
            d.year ? el('span', { class: 'tag', text: `${d.year} 年` }) : null,
            g2 ? el('a', { class: 'tag', href: url(`html/grant.html?id=${encodeURIComponent(g2.id)}`), text: g2.name.slice(0, 16) }) : null
          ]),
          d.note ? el('div', { class: 'hint', text: d.note }) : null,
          el('div', { class: 'actions no-print' }, [copy, edit, remove, el('span', { class: 'hint', text: d.updatedAt ? `更新 ${formatTimestamp(d.updatedAt)}` : '' })])
        ]);
      }))
    ])));
  };
  search.addEventListener('input', render);
  filterCat.addEventListener('input', render);

  main.append(
    el('div', { class: 'section-head' }, [el('h1', { text: '文件櫃' }), folderOpen]),
    el('p', { class: 'hint', text: `檔案放在你的雲端硬碟，這裡只存名稱與連結；只有登入你的 Google 帳號才打得開（除非你在雲端硬碟另外開分享）。今天 ${toRoc(todayIso())}。` }),
    form,
    el('div', { class: 'filters no-print' }, [filterCat, search]),
    listBox,
    el('details', { class: 'card more-filters' }, [
      el('summary', { text: '設定文件櫃資料夾' }),
      el('p', { class: 'hint', text: '把雲端硬碟裡放學會文件的資料夾連結貼在這裡，上方就會有「開啟資料夾」按鈕。' }),
      el('div', { class: 'form-grid' }, [field('資料夾連結', folderUrl)]),
      el('div', { class: 'form-actions' }, [folderSave])
    ])
  );
  render();
});
