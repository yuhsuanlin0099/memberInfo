/**
 * 補助案的一場活動紀錄：基本資料、對應指標、參與人數、辦理情形、照片、相關連結。
 * 活動辦完一週內填好，年底期末報告直接用。
 */
import { startPage, url } from '../app.js';
import { saveGrant } from '../store.js';
import { isDriveConfigured, getToken, ensureFolder, uploadFile, prepareUpload, makeThumbnail, safeFileName, driveViewUrl, ROOT_FOLDER } from '../drive.js';
import { blankActivity, ACTIVITY_TYPES, isSafeUrl, yearOf } from '../grantwork.js';
import { todayIso, toRoc, rocYearOf } from '../dates.js';
import { el, $, toast, confirmDialog, replace, queryParam, formatNumber } from '../ui.js';
import { field, input, select, textarea, dateInput, checkbox } from '../forms.js';

/** 每場活動最多幾張照片（縮圖存在資料庫，避免文件過大）。 */
const MAX_PHOTOS = 8;

startPage('grants', ({ grants, ledger }) => {
  const main = $('#main');
  const grant = grants.find((g) => g.id === queryParam('grant'));
  if (!grant) {
    main.append(el('h1', { text: '找不到補助案' }), el('a', { href: url('html/grants.html'), text: '回補助案列表' }));
    return;
  }
  const existing = grant.activities.find((a) => a.id === queryParam('id'));
  const isNew = !existing;
  const act = structuredClone(existing ?? blankActivity(`A${Date.now().toString(36)}`));
  const back = url(`html/grant.html?id=${encodeURIComponent(grant.id)}#activities`);

  const name = input({ value: act.name, maxlength: 80, required: '' });
  const type = select([...ACTIVITY_TYPES], act.type);
  const date = dateInput(act.date);
  const endDate = dateInput(act.endDate);
  const place = input({ value: act.place, maxlength: 60 });
  const project = input({ value: act.project, maxlength: 40, list: 'dl-projects', placeholder: '和收支的「專案／活動」同名，支出會自動連上' });
  const projects = [...new Set(ledger.map((e) => e.project).filter(Boolean))];
  const projectList = el('datalist', { id: 'dl-projects' }, projects.map((p) => el('option', { value: p })));
  const indicatorBoxes = grant.indicators.map((i) => ({ key: i.key, box: checkbox(act.indicators.includes(i.key)), label: `${i.name}（目標 ${i.target} ${i.unit}）` }));
  const num = (/** @type {number} */ v) => input({ value: v ? String(v) : '', inputmode: 'numeric', maxlength: 6 });
  const people = {
    total: num(act.people.total), domestic: num(act.people.domestic), foreign: num(act.people.foreign), students: num(act.people.students), members: num(act.people.members)
  };
  const experts = num(act.experts);
  const quantity = num(act.quantity);
  const speakers = textarea(act.speakers, 2);
  speakers.setAttribute('placeholder', '例：李知恩教授（日本北海道教育大學）、陳○○副教授（臺灣科技大學）');
  const summary = textarea(act.summary, 6);
  summary.setAttribute('placeholder', '辦了什麼：主題、內容、進行方式（期末報告「辦理情形」會用這段）');
  const effect = textarea(act.effect, 3);
  effect.setAttribute('placeholder', '效果如何：參與回饋、產出成果、後續合作（「績效評估」會用這段）');
  const difficulty = textarea(act.difficulty, 2);
  difficulty.setAttribute('placeholder', '遇到什麼困難、怎麼解決（沒有可空白）');
  const done = checkbox(act.done);

  // 照片
  const photoBox = el('div', { class: 'activity-photos' });
  const photoStatus = el('p', { class: 'hint', 'aria-live': 'polite' });
  const drawPhotos = () => {
    replace(photoBox, ...act.photos.map((p, i) => {
      const caption = input({ value: p.caption, maxlength: 60, placeholder: '照片說明', 'aria-label': `第 ${i + 1} 張照片說明` });
      caption.addEventListener('input', () => {
        p.caption = caption.value;
      });
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
      remove.addEventListener('click', () => {
        act.photos.splice(i, 1);
        drawPhotos();
      });
      return el('figure', {}, [
        el('a', { href: driveViewUrl(p.driveId), target: '_blank', rel: 'noopener' }, [p.thumb ? el('img', { src: p.thumb, alt: p.caption || p.name }) : el('span', { text: p.name })]),
        caption, remove
      ]);
    }));
  };
  drawPhotos();
  const picker = /** @type {HTMLInputElement} */ (el('input', { type: 'file', accept: 'image/*', multiple: '', class: 'visually-hidden', id: 'photo-picker' }));
  const pickButton = el('label', { class: 'btn', for: 'photo-picker', text: '📷 上傳照片' });
  picker.addEventListener('change', async () => {
    const files = [...(picker.files ?? [])].slice(0, MAX_PHOTOS - act.photos.length);
    picker.value = '';
    if (!isDriveConfigured) {
      toast('還沒設定雲端硬碟，無法上傳照片。', 'error');
      return;
    }
    if (files.length === 0) {
      toast(`每場活動最多 ${MAX_PHOTOS} 張，其他照片請放在雲端硬碟，再加入連結。`, 'error');
      return;
    }
    try {
      await getToken();
      const y = yearOf(date.read() || '') || rocYearOf(todayIso());
      const folder = await ensureFolder([ROOT_FOLDER, `${y}年`, '活動照片']);
      for (const [i, file] of files.entries()) {
        photoStatus.textContent = `上傳中 ${i + 1}／${files.length}：${file.name}…`;
        const blob = await prepareUpload(file);
        const ext = (file.name.match(/\.[a-z0-9]+$/iu)?.[0] ?? '.jpg').toLowerCase();
        const fileName = safeFileName(`${toRoc(date.read() || todayIso()).replace(/\//gu, '')}_${name.value.trim() || '活動'}_${act.photos.length + 1}${ext}`);
        const uploaded = await uploadFile(blob, fileName, folder, file.type || 'image/jpeg');
        act.photos.push({ driveId: uploaded.id, name: fileName, thumb: await makeThumbnail(blob, 160), caption: '' });
        drawPhotos();
      }
      photoStatus.textContent = '照片已上傳到雲端硬碟（位置資訊已移除）。記得按「儲存」。';
    } catch (error) {
      photoStatus.textContent = `上傳失敗：${/** @type {any} */ (error)?.message ?? error}`;
    }
  });

  // 連結
  const fileRows = el('div');
  const drawFiles = () => {
    replace(fileRows, ...act.files.map((f, i) => {
      const remove = el('button', { type: 'button', class: 'btn btn-small btn-danger-text', text: '移除' });
      remove.addEventListener('click', () => {
        act.files.splice(i, 1);
        drawFiles();
      });
      return el('p', {}, [el('a', { href: f.url, target: '_blank', rel: 'noopener', text: f.title || f.url }), ' ', remove]);
    }));
  };
  drawFiles();
  const linkTitle = input({ maxlength: 60, placeholder: '名稱，例如 議程、海報、成果網頁' });
  const linkUrl = input({ type: 'url', maxlength: 500, placeholder: 'https://…（雲端硬碟分享連結也可以）' });
  const addLink = el('button', { type: 'button', class: 'btn', text: '加入連結' });
  addLink.addEventListener('click', () => {
    if (!isSafeUrl(linkUrl.value.trim())) {
      toast('請貼 https 開頭的網址。', 'error');
      return;
    }
    act.files.push({ title: linkTitle.value.trim() || '連結', url: linkUrl.value.trim() });
    linkTitle.value = '';
    linkUrl.value = '';
    drawFiles();
  });

  // 相關支出
  const spent = act.project ? ledger.filter((e) => e.status !== 'void' && e.kind === 'expense' && e.project === act.project) : [];

  const save = el('button', { type: 'submit', class: 'btn btn-primary btn-large', text: '儲存' });
  const form = el('form', { class: 'card', novalidate: '' }, [
    el('h2', { text: '基本資料' }),
    el('div', { class: 'form-grid' }, [
      field('活動名稱', name), field('類型', type), field('日期', date.input), field('結束日（一天的活動可空白）', endDate.input),
      field('地點', place), field('專案／活動名稱', project)
    ]),
    projectList,
    grant.indicators.length ? el('fieldset', { class: 'checks' }, [el('legend', { text: '對應的績效指標（可複選）' }),
      ...indicatorBoxes.map((b) => el('label', { class: 'field-check' }, [b.box, el('span', { text: b.label })]))]) : el('p', { class: 'hint', text: '這個補助案還沒有設定績效指標。' }),
    el('h2', { text: '參與人數（只填人數，不需要名單）' }),
    el('div', { class: 'form-grid' }, [
      field('總人數', people.total), field('國內學者專家', people.domestic), field('國外學者專家', people.foreign),
      field('學生', people.students), field('其中本會會員', people.members),
      field('邀請講者／專家人數', experts), field('數量（論文篇數、作品件數）', quantity)
    ]),
    field('講者', speakers, '公開的姓名與單位即可'),
    el('h2', { text: '辦理情形與成效' }),
    field('辦理情形', summary), field('成效', effect), field('遭遇困難', difficulty),
    el('h2', { text: '照片與資料' }),
    el('div', { class: 'actions' }, [pickButton, picker]), photoStatus, photoBox,
    el('p', { class: 'hint', text: `照片原圖存在雲端硬碟「${ROOT_FOLDER}／年度／活動照片」，這裡只留小縮圖；每場最多 ${MAX_PHOTOS} 張。` }),
    fileRows,
    el('div', { class: 'form-grid' }, [field('連結名稱', linkTitle), field('網址', linkUrl)]),
    el('div', { class: 'actions' }, [addLink]),
    act.project ? el('p', { class: 'hint', text: `「${act.project}」相關支出 ${spent.length} 筆，共 ${formatNumber(spent.reduce((s, e) => s + e.amount, 0))} 元。` }) : null,
    el('label', { class: 'field-check' }, [done, el('span', { text: '紀錄已填完（人數、照片、辦理情形都有了）' })]),
    el('div', { class: 'form-actions' }, [save])
  ]);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const d = date.read();
    const ed = endDate.read();
    if (!name.value.trim() || !d) {
      toast('請填活動名稱和日期。', 'error');
      return;
    }
    if (ed === null || (ed && ed < d)) {
      toast('結束日不正確。', 'error');
      return;
    }
    if ((grant.periodStart && d < grant.periodStart) || (grant.periodEnd && d > grant.periodEnd)) {
      if (!(await confirmDialog(`活動日期不在補助期間（${toRoc(grant.periodStart)}～${toRoc(grant.periodEnd)}）內，期末報告和指標也會算進去。確定要存嗎？`, { okText: '仍要儲存' }))) {
        return;
      }
    }
    const n = (/** @type {HTMLInputElement} */ x) => {
      const v = x.value.replace(/[,\s]/gu, '');
      return /^\d+$/u.test(v) ? Number(v) : 0;
    };
    const next = {
      ...act, name: name.value.trim(), type: type.value, date: d, endDate: ed || '', place: place.value.trim(), project: project.value.trim(),
      indicators: indicatorBoxes.filter((b) => b.box.checked).map((b) => b.key),
      people: { total: n(people.total), domestic: n(people.domestic), foreign: n(people.foreign), students: n(people.students), members: n(people.members) },
      experts: n(experts), quantity: n(quantity), speakers: speakers.value.trim(), summary: summary.value.trim(), effect: effect.value.trim(),
      difficulty: difficulty.value.trim(), done: done.checked
    };
    const activities = isNew ? [...grant.activities, next] : grant.activities.map((a) => (a.id === next.id ? next : a));
    save.setAttribute('disabled', '');
    try {
      await saveGrant({ ...grant, activities }, { action: isNew ? '新增活動紀錄' : '修改活動紀錄', reason: next.name });
      toast('已儲存活動紀錄。');
      window.location.assign(back);
    } catch (error) {
      save.removeAttribute('disabled');
      toast(`儲存失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
    }
  });

  const remove = el('button', { type: 'button', class: 'btn btn-danger-text', text: '刪除這筆活動紀錄' });
  remove.addEventListener('click', async () => {
    if (!(await confirmDialog('刪除這筆活動紀錄？照片原檔仍留在雲端硬碟。', { okText: '刪除' }))) {
      return;
    }
    try {
      await saveGrant({ ...grant, activities: grant.activities.filter((a) => a.id !== act.id) }, { action: '刪除活動紀錄', reason: act.name });
      window.location.assign(back);
    } catch (error) {
      toast(`刪除失敗：${/** @type {any} */ (error)?.message ?? error}`, 'error');
    }
  });

  main.append(
    el('p', { class: 'breadcrumb no-print' }, [el('a', { href: back, text: `← ${grant.name}` })]),
    el('h1', { text: isNew ? '新增活動紀錄' : act.name }),
    form
  );
  if (!isNew) {
    main.append(el('div', { class: 'form-actions' }, [remove]));
  }
});
