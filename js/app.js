/**
 * 每一頁共用的外框：標題、導覽列、全站搜尋、手機快速列、登入檢查、閒置自動登出（跨分頁、關掉 App 也算）、備份提醒、PWA。
 */
import { ADMIN_EMAIL, SITE_TITLE } from './firebase-config.js';
import { isConfigured, watchAuth, login, logout, loadAll } from './store.js';
import { el, $, replace, toast } from './ui.js';
import { isDriveConfigured } from './drive.js';
import { backupToDrive, daysSinceBackup, DRIVE_BACKUP_DAYS } from './backup.js';

/** @typedef {import('./store.js').Snapshot} Snapshot */

/** 網站根目錄的相對路徑，由 <body data-base="..."> 指定。 */
const BASE = document.body.dataset.base ?? './';

const NAV = Object.freeze([
  { href: 'index.html', label: '總覽', id: 'dashboard' },
  { href: 'html/members.html', label: '會員', id: 'members' },
  { href: 'html/lists.html', label: '名單查詢', id: 'lists' },
  { href: 'html/ledger.html', label: '收支', id: 'ledger' },
  { href: 'html/receipts.html', label: '收據', id: 'receipts' },
  { href: 'html/grants.html', label: '補助案', id: 'grants' },
  { href: 'html/reports.html', label: '報表', id: 'reports' },
  { href: 'html/docs.html', label: '文件', id: 'docs' },
  { href: 'html/import.html', label: '匯入明細', id: 'import' },
  { href: 'html/settings.html', label: '設定', id: 'settings' }
]);

const IDLE_WARNING_SECONDS = 120;
const LAST_ACTIVE_KEY = 'memberInfo.lastActive';
const IDLE_MINUTES_KEY = 'memberInfo.idleMinutes';

/** 手機底部快速列。 */
const QUICK = Object.freeze([
  { href: 'html/inbox.html', label: '拍收據', icon: '📷' },
  { href: 'html/receipt.html', label: '開收據', icon: '🧾' },
  { href: 'html/entry.html?kind=income', label: '收入', icon: '＋' },
  { href: 'html/entry.html?kind=expense', label: '支出', icon: '－' },
  { href: 'html/search.html', label: '搜尋', icon: '🔍' }
]);

/**
 * 網站內頁面的網址。
 * @param {string} path 相對於網站根目錄的路徑
 * @returns {string}
 */
export function url(path) {
  return `${BASE}${path}`;
}

/**
 * 畫出頁首與導覽列。
 * @param {string} pageId
 * @param {string|null} email
 */
function renderHeader(pageId, email) {
  const header = $('#site-header');
  const menuButton = el('button', {
    type: 'button', class: 'nav-toggle', 'aria-expanded': 'false', 'aria-controls': 'site-nav', text: '選單'
  });
  const nav = el('nav', { id: 'site-nav', class: 'site-nav', 'aria-label': '主選單' }, [
    el('ul', {}, NAV.map((item) => el('li', {}, [
      el('a', {
        href: url(item.href),
        text: item.label,
        'aria-current': item.id === pageId ? 'page' : null
      })
    ])))
  ]);
  const logoutButton = email
    ? el('button', { type: 'button', class: 'btn btn-small', text: '登出' })
    : null;
  logoutButton?.addEventListener('click', () => {
    localStorage.removeItem(LAST_ACTIVE_KEY);
    void logout().then(() => window.location.assign(url('index.html')));
  });
  menuButton.addEventListener('click', () => {
    const open = menuButton.getAttribute('aria-expanded') !== 'true';
    menuButton.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('is-open', open);
  });
  const inner = el('div', { class: 'header-inner' }, [
    el('a', { class: 'site-title', href: url('index.html'), text: SITE_TITLE }),
    email ? menuButton : null
  ]);
  const searchInput = /** @type {HTMLInputElement} */ (el('input', {
    type: 'search', name: 'q', class: 'input header-search-input', placeholder: '搜尋姓名、金額、收據號…', 'aria-label': '全站搜尋', autocomplete: 'off'
  }));
  const searchForm = el('form', { class: 'header-search no-print', role: 'search', action: url('html/search.html'), method: 'get' }, [searchInput]);
  if (email) {
    replace(header, inner, el('div', { class: 'header-nav' }, [
      nav,
      searchForm,
      el('div', { class: 'header-user' }, [el('span', { class: 'user-email', text: email }), logoutButton])
    ]));
    if (!document.querySelector('.quick-bar') && pageId !== 'print') {
      document.body.append(el('nav', { class: 'quick-bar no-print', 'aria-label': '快速功能' }, QUICK.map((q) => el('a', { href: url(q.href) }, [
        el('span', { class: 'quick-icon', 'aria-hidden': 'true', text: q.icon }), el('span', { text: q.label })
      ]))));
    }
  } else {
    replace(header, inner);
  }
}

/** 註冊 service worker（讓網站可以加到主畫面、離線打開外框）。只快取程式與樣式，不快取任何資料。 */
function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
    navigator.serviceWorker.register(url('sw.js'), { scope: url('') }).catch(() => undefined);
  }
}

/** 顯示登入畫面。 */
function renderLogin() {
  const main = $('#main');
  const button = el('button', { type: 'button', class: 'btn btn-primary btn-large', text: '使用 Google 帳號登入' });
  const message = el('p', { class: 'hint', role: 'alert' });
  button.addEventListener('click', () => {
    button.setAttribute('disabled', '');
    message.textContent = '';
    localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
    login().catch((error) => {
      button.removeAttribute('disabled');
      message.textContent = error?.code === 'auth/popup-closed-by-user'
        ? '登入視窗已關閉。'
        : `登入失敗：${error?.message ?? error}`;
    });
  });
  replace(main, el('section', { class: 'card login-card' }, [
    el('h1', { text: '登入' }),
    el('p', { text: '本網站僅限管理者使用。' }),
    button,
    message
  ]));
}

/**
 * 顯示錯誤訊息。
 * @param {string} title
 * @param {string} detail
 */
function renderError(title, detail) {
  replace($('#main'), el('section', { class: 'card' }, [
    el('h1', { text: title }),
    el('p', { text: detail })
  ]));
}

/**
 * 閒置自動登出：剩 2 分鐘時提醒，時間到登出。
 * @param {number} minutes
 */
function startIdleTimer(minutes) {
  const limitMs = Math.max(5, minutes) * 60 * 1000;
  const warnMs = limitMs - IDLE_WARNING_SECONDS * 1000;
  localStorage.setItem(IDLE_MINUTES_KEY, String(Math.max(5, minutes)));
  let lastActive = Date.now();
  let lastSaved = 0;
  /** @type {HTMLDialogElement|null} */
  let dialog = null;

  const reset = () => {
    lastActive = Date.now();
    // 寫進 localStorage（最多 15 秒一次），關掉 App 再打開也能判斷閒置多久
    if (lastActive - lastSaved > 15000) {
      lastSaved = lastActive;
      localStorage.setItem(LAST_ACTIVE_KEY, String(lastActive));
    }
  };
  reset();
  for (const type of ['pointerdown', 'keydown', 'scroll', 'pointermove', 'touchstart']) {
    window.addEventListener(type, () => {
      if (!dialog) {
        reset();
      }
    }, { passive: true });
  }

  window.setInterval(() => {
    const shared = Number(localStorage.getItem(LAST_ACTIVE_KEY) ?? 0);
    const idle = Date.now() - Math.max(lastActive, shared);
    if (idle >= limitMs) {
      localStorage.removeItem(LAST_ACTIVE_KEY);
      void logout().then(() => window.location.assign(url('index.html?idle=1')));
      return;
    }
    if (idle >= warnMs && !dialog) {
      const stay = el('button', { type: 'button', class: 'btn btn-primary', text: '繼續使用' });
      dialog = /** @type {HTMLDialogElement} */ (el('dialog', { class: 'dialog' }, [
        el('p', { class: 'dialog-message', text: '您已閒置一段時間，2 分鐘後將自動登出。' }),
        el('div', { class: 'dialog-actions' }, [stay])
      ]));
      stay.addEventListener('click', () => {
        dialog?.close();
        dialog?.remove();
        dialog = null;
        reset();
      });
      document.body.append(dialog);
      dialog.showModal();
    }
  }, 10 * 1000);
}

/**
 * 備份提醒：超過 7 天沒有備份到雲端硬碟時，顯示一鍵備份按鈕。
 * @param {Snapshot} snapshot
 */
function renderBackupReminder(snapshot) {
  const days = Math.min(daysSinceBackup(snapshot.settings.lastDriveBackupAt), daysSinceBackup(snapshot.settings.lastBackupAt));
  if (days < DRIVE_BACKUP_DAYS || snapshot.members.length + snapshot.ledger.length === 0) {
    return;
  }
  const text = Number.isFinite(days) ? `已經 ${Math.floor(days)} 天沒有備份了。` : '還沒有備份過資料。';
  const box = el('div', { class: 'notice notice-warn no-print', role: 'note' }, [el('span', { text: `${text} ` })]);
  if (isDriveConfigured) {
    const button = el('button', { type: 'button', class: 'btn btn-small', text: '立即備份到雲端硬碟' });
    button.addEventListener('click', () => {
      button.setAttribute('disabled', '');
      backupToDrive(snapshot)
        .then((name) => {
          box.remove();
          toast(`已備份到雲端硬碟：${name}`);
        })
        .catch((error) => {
          button.removeAttribute('disabled');
          toast(`備份失敗：${error?.message ?? error}`, 'error');
        });
    });
    box.append(button);
  } else {
    box.append(el('a', { href: url('html/settings.html#backup'), text: '前往備份' }));
  }
  $('#main').before(box);
}

/**
 * 啟動頁面。登入且資料讀取完成後呼叫 render。
 * @param {string} pageId
 * @param {(snapshot: Snapshot) => void|Promise<void>} render
 */
export function startPage(pageId, render) {
  registerServiceWorker();
  renderHeader(pageId, null);
  if (!isConfigured) {
    renderError('尚未完成設定', '請先依 README.md 建立 Firebase 專案，並填寫 js/firebase-config.js。');
    return;
  }
  watchAuth((user) => {
    if (!user) {
      if (pageId === 'dashboard') {
        renderLogin();
        if (new URLSearchParams(window.location.search).has('idle')) {
          toast('閒置過久，已自動登出。');
        }
      } else {
        window.location.replace(url('index.html'));
      }
      return;
    }
    // 記住登入時：上次使用超過閒置時間（例如 App 關掉很久），先登出
    const lastSeen = Number(localStorage.getItem(LAST_ACTIVE_KEY) ?? 0);
    const idleLimit = Number(localStorage.getItem(IDLE_MINUTES_KEY) ?? 30) * 60 * 1000;
    if (lastSeen && Date.now() - lastSeen > idleLimit) {
      localStorage.removeItem(LAST_ACTIVE_KEY);
      void logout().then(() => window.location.replace(url('index.html?idle=1')));
      return;
    }
    renderHeader(pageId, user.email);
    if ((user.email ?? '').toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      renderError('沒有權限', `此帳號（${user.email ?? '未知'}）不是管理者帳號，請登出後改用管理者帳號登入。`);
      return;
    }
    replace($('#main'), el('p', { class: 'loading', text: '讀取資料中…' }));
    loadAll()
      .then(async (snapshot) => {
        startIdleTimer(snapshot.settings.idleMinutes);
        if (pageId !== 'print') {
          renderBackupReminder(snapshot);
        }
        replace($('#main'));
        await render(snapshot);
      })
      .catch((error) => {
        renderError('讀取資料失敗', error?.code === 'permission-denied'
          ? '沒有讀取權限：請確認 Firestore 安全規則已設定，且使用管理者帳號登入。'
          : String(error?.message ?? error));
      });
  });
}
