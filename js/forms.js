/**
 * 表單元件小工具。
 */
import { el } from './ui.js';
import { parseDateInput, toRoc } from './dates.js';

/**
 * 表單欄位（標籤＋輸入＋說明）。
 * @param {string} label
 * @param {HTMLElement} control
 * @param {string} [hint]
 * @returns {HTMLElement}
 */
export function field(label, control, hint) {
  return el('label', { class: 'field' }, [
    el('span', { text: label }), control, hint ? el('small', { class: 'hint', text: hint }) : null
  ]);
}

/**
 * 勾選欄位。
 * @param {string} label
 * @param {HTMLInputElement} control
 * @returns {HTMLElement}
 */
export function checkField(label, control) {
  return el('label', { class: 'field field-check' }, [control, el('span', { text: label })]);
}

/**
 * 文字輸入。
 * @param {Object<string, string|number|boolean|null|undefined>} [attrs]
 * @returns {HTMLInputElement}
 */
export function input(attrs = {}) {
  return /** @type {HTMLInputElement} */ (el('input', { class: 'input', autocomplete: 'off', ...attrs }));
}

/**
 * 勾選框。
 * @param {boolean} checked
 * @returns {HTMLInputElement}
 */
export function checkbox(checked) {
  const node = input({ type: 'checkbox', class: 'checkbox' });
  node.checked = checked;
  return node;
}

/**
 * 多行文字。
 * @param {string} value
 * @param {number} [rows]
 * @returns {HTMLTextAreaElement}
 */
export function textarea(value, rows = 2) {
  const node = /** @type {HTMLTextAreaElement} */ (el('textarea', { class: 'input', rows, maxlength: 1000 }));
  node.value = value;
  return node;
}

/**
 * 下拉選單。
 * @param {readonly (string|{value: string, label: string})[]} options
 * @param {string} value
 * @returns {HTMLSelectElement}
 */
export function select(options, value) {
  const node = /** @type {HTMLSelectElement} */ (el('select', { class: 'input' }, options.map((o) => (typeof o === 'string'
    ? el('option', { value: o, text: o })
    : el('option', { value: o.value, text: o.label })))));
  node.value = value;
  return node;
}

/**
 * 有建議選項的文字輸入（datalist）。
 * @param {string} id datalist 的 id
 * @param {readonly string[]} suggestions
 * @param {string} value
 * @param {Object<string, string|number|boolean>} [attrs]
 * @returns {{input: HTMLInputElement, list: HTMLElement}}
 */
export function suggestInput(id, suggestions, value, attrs = {}) {
  const list = el('datalist', { id }, [...new Set(suggestions.filter(Boolean))].slice(0, 300).map((s) => el('option', { value: s })));
  const node = input({ list: id, value, ...attrs });
  return { input: node, list };
}

/**
 * 民國日期輸入：顯示 116/01/05，存 ISO。
 * @param {string} iso
 * @returns {{input: HTMLInputElement, read: () => string|null}}
 */
export function dateInput(iso) {
  const node = input({ value: toRoc(iso), inputmode: 'numeric', placeholder: '例：116/01/05', maxlength: 10 });
  node.addEventListener('blur', () => {
    const parsed = parseDateInput(node.value);
    if (parsed) {
      node.value = toRoc(parsed);
      node.removeAttribute('aria-invalid');
    } else if (node.value.trim() !== '') {
      node.setAttribute('aria-invalid', 'true');
    }
  });
  return { input: node, read: () => (node.value.trim() === '' ? '' : parseDateInput(node.value)) };
}

/**
 * 金額輸入。
 * @param {number|null} value
 * @returns {{input: HTMLInputElement, read: () => number|null|undefined}} read：空白為 null，格式錯誤為 undefined
 */
export function moneyInput(value) {
  const node = input({ value: value === null ? '' : value.toLocaleString('en-US'), inputmode: 'numeric', maxlength: 13 });
  // 離開欄位時加千分位，方便核對位數
  node.addEventListener('blur', () => {
    const t = node.value.replace(/[,\s元]/gu, '');
    if (/^\d+$/u.test(t)) {
      node.value = Number(t).toLocaleString('en-US');
    }
  });
  return {
    input: node,
    read: () => {
      const t = node.value.replace(/[,\s元]/gu, '');
      if (t === '') {
        return null;
      }
      return /^\d+$/u.test(t) ? Number(t) : undefined;
    }
  };
}
