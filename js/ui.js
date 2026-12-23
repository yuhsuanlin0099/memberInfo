/**
 * 畫面小工具。所有文字一律用 textContent 放入，避免 XSS。
 */

/**
 * 建立元素。
 * @param {string} tag
 * @param {Object<string, string|number|boolean|null|undefined>} [attrs] 屬性；class 用 "class"，文字用 "text"
 * @param {(Node|string|null|undefined|false)[]} [children]
 * @returns {HTMLElement}
 */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) {
      continue;
    }
    if (name === 'text') {
      node.textContent = String(value);
    } else if (value === true) {
      node.setAttribute(name, '');
    } else {
      node.setAttribute(name, String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/**
 * 取得必定存在的元素。
 * @template {HTMLElement} T
 * @param {string} selector
 * @returns {T}
 */
export function $(selector) {
  const node = document.querySelector(selector);
  if (!node) {
    throw new Error(`找不到元素：${selector}`);
  }
  return /** @type {T} */ (node);
}

/**
 * 清空並放入新內容（略過 null）。
 * @param {Element} parent
 * @param {...(Node|string|null|undefined|false)} children
 */
export function replace(parent, ...children) {
  parent.replaceChildren(.../** @type {(Node|string)[]} */ (children.filter((c) => c !== null && c !== undefined && c !== false)));
}

/**
 * 加在最後（略過 null）。
 * @param {Element} parent
 * @param {...(Node|string|null|undefined|false)} children
 */
export function append(parent, ...children) {
  parent.append(.../** @type {(Node|string)[]} */ (children.filter((c) => c !== null && c !== undefined && c !== false)));
}

/**
 * 顯示短暫提示。
 * @param {string} message
 * @param {'ok'|'error'} [kind]
 */
export function toast(message, kind = 'ok') {
  let box = document.getElementById('toast');
  if (!box) {
    box = el('div', { id: 'toast', class: 'toast', role: 'status', 'aria-live': 'polite' });
    document.body.append(box);
  }
  box.textContent = message;
  box.dataset.kind = kind;
  box.classList.add('is-shown');
  window.clearTimeout(Number(box.dataset.timer || 0));
  box.dataset.timer = String(window.setTimeout(() => box?.classList.remove('is-shown'), 3500));
}

/**
 * 確認對話框。requireText 有值時，要輸入該文字才能確定。
 * @param {string} message
 * @param {{okText?: string, danger?: boolean, requireText?: string}} [options]
 * @returns {Promise<boolean>}
 */
export function confirmDialog(message, options = {}) {
  return new Promise((resolve) => {
    const input = options.requireText
      ? /** @type {HTMLInputElement} */ (el('input', { type: 'text', class: 'input', autocomplete: 'off', 'aria-label': '確認文字' }))
      : null;
    const ok = el('button', {
      type: 'button',
      class: options.danger ? 'btn btn-danger' : 'btn btn-primary',
      text: options.okText ?? '確定'
    });
    const cancel = el('button', { type: 'button', class: 'btn', text: '取消' });
    const dialog = /** @type {HTMLDialogElement} */ (el('dialog', { class: 'dialog' }, [
      el('p', { class: 'dialog-message', text: message }),
      options.requireText ? el('p', { class: 'hint', text: `請輸入「${options.requireText}」以確認：` }) : null,
      input,
      el('div', { class: 'dialog-actions' }, [cancel, ok])
    ]));
    const finish = (/** @type {boolean} */ result) => {
      dialog.close();
      dialog.remove();
      resolve(result);
    };
    ok.addEventListener('click', () => {
      if (input && options.requireText && input.value.trim() !== options.requireText) {
        input.focus();
        input.setAttribute('aria-invalid', 'true');
        return;
      }
      finish(true);
    });
    cancel.addEventListener('click', () => finish(false));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    document.body.append(dialog);
    dialog.showModal();
    (input ?? cancel).focus();
  });
}

/**
 * 狀態標籤。
 * @param {string} status
 * @returns {HTMLElement}
 */
export function statusBadge(status) {
  const map = {
    有效: 'ok', 待續繳: 'warn', 停繳: 'muted', 退會: 'muted', 除籍: 'muted', 歿: 'muted', 正常: 'ok',
    申請中: 'warn', 未通過: 'muted', 正式: 'ok', 執行中: 'ok', 已送件: 'warn', 已結案: 'muted', 作廢: 'danger', 待確認: 'warn', 補發: 'warn', 待整理: 'warn', 已整理: 'ok', 已捨棄: 'muted', 逾期未交: 'danger', 待收領據: 'warn', 待交報告: 'warn', 待撥款: 'warn', 已核定: 'ok'
  };
  const kind = map[/** @type {keyof typeof map} */ (status)] ?? 'muted';
  return el('span', { class: `badge badge-${kind}`, text: status });
}

/**
 * 數字加千分位。
 * @param {number|null|undefined} value
 * @returns {string}
 */
export function formatNumber(value) {
  return typeof value === 'number' ? value.toLocaleString('zh-TW') : '';
}

/**
 * 解析整數，空白或非整數回傳 null。
 * @param {string} text
 * @returns {number|null}
 */
export function parseIntOrNull(text) {
  const trimmed = text.trim();
  if (!/^-?\d+$/u.test(trimmed)) {
    return null;
  }
  return Number.parseInt(trimmed, 10);
}

/**
 * 讀取網址參數。
 * @param {string} name
 * @returns {string}
 */
export function queryParam(name) {
  return new URLSearchParams(window.location.search).get(name) ?? '';
}

/**
 * 產生可放進表格的儲存格；data-label 供手機版卡片顯示欄名。
 * @param {string} label
 * @param {Node|string} content
 * @param {string} [className]
 * @returns {HTMLElement}
 */
export function td(label, content, className) {
  return el('td', { 'data-label': label, class: className }, [content]);
}
