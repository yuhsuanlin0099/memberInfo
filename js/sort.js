/**
 * 表格排序：點欄位標題切換升冪／降冪，手機用下拉選單。排序設定記在這台裝置。
 */
import { el, replace } from './ui.js';

/**
 * @template T
 * @typedef {object} SortColumn
 * @property {string} label 欄位標題
 * @property {(item: T) => string|number} [value] 排序值；沒有就不能排序
 */

/**
 * @template T
 * @param {string} storeKey localStorage 鍵
 * @param {SortColumn<T>[]} columns
 * @param {() => void} onChange
 * @returns {{thead: HTMLElement, mobile: HTMLElement, apply: (list: T[]) => T[], refresh: (cols?: SortColumn<T>[]) => void}}
 */
export function sortable(storeKey, columns, onChange) {
  const key = `memberInfo.sort.${storeKey}`;
  /** @type {{col: string, dir: 'asc'|'desc'}|null} */
  let state = null;
  try {
    state = JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    state = null;
  }
  let cols = columns;
  const thead = el('thead');
  const mobileSelect = /** @type {HTMLSelectElement} */ (el('select', { class: 'input', 'aria-label': '排序' }));
  const mobile = el('label', { class: 'field sort-mobile no-print' }, [el('span', { text: '排序' }), mobileSelect]);
  const save = () => {
    try {
      if (state) {
        localStorage.setItem(key, JSON.stringify(state));
      } else {
        localStorage.removeItem(key);
      }
    } catch {
      // 無痕模式等情況存不了，沒關係
    }
  };
  const set = (/** @type {{col: string, dir: 'asc'|'desc'}|null} */ next) => {
    state = next;
    save();
    refresh();
    onChange();
  };
  /** @param {SortColumn<T>[]} [next] */
  const refresh = (next) => {
    if (next) {
      cols = next;
    }
    if (state && !cols.some((c) => c.label === state?.col && c.value)) {
      state = null;
    }
    replace(thead, el('tr', {}, cols.map((c) => {
      if (!c.value) {
        return el('th', { scope: 'col', text: c.label });
      }
      const active = state?.col === c.label;
      const btn = el('button', { type: 'button', class: 'th-sort', text: `${c.label}${active ? (state?.dir === 'asc' ? ' ▲' : ' ▼') : ''}` });
      btn.addEventListener('click', () => {
        set(!active ? { col: c.label, dir: 'asc' } : state?.dir === 'asc' ? { col: c.label, dir: 'desc' } : null);
      });
      return el('th', { scope: 'col', 'aria-sort': active ? (state?.dir === 'asc' ? 'ascending' : 'descending') : 'none' }, [btn]);
    })));
    replace(mobileSelect,
      el('option', { value: '', text: '預設順序' }),
      ...cols.filter((c) => c.value).flatMap((c) => [
        el('option', { value: `${c.label}|asc`, text: `${c.label} ↑` }),
        el('option', { value: `${c.label}|desc`, text: `${c.label} ↓` })
      ]));
    mobileSelect.value = state ? `${state.col}|${state.dir}` : '';
  };
  mobileSelect.addEventListener('input', () => {
    const [col, dir] = mobileSelect.value.split('|');
    set(col ? { col, dir: dir === 'desc' ? 'desc' : 'asc' } : null);
  });
  refresh();
  return {
    thead,
    mobile,
    refresh,
    apply: (list) => {
      const col = state ? cols.find((c) => c.label === state?.col) : undefined;
      if (!col?.value || !state) {
        return list;
      }
      const get = col.value;
      const sign = state.dir === 'asc' ? 1 : -1;
      return [...list].sort((a, b) => {
        const x = get(a);
        const y = get(b);
        const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'zh-Hant-TW', { numeric: true });
        return c * sign;
      });
    }
  };
}

/**
 * 快速篩選按鈕列（單選）。
 * @param {{value: string, label: string}[]} chips
 * @param {string} initial
 * @param {(value: string) => void} onChange
 * @returns {{node: HTMLElement, value: () => string}}
 */
export function chipBar(chips, initial, onChange) {
  let current = initial;
  const node = el('div', { class: 'chips no-print', role: 'group', 'aria-label': '快速篩選' });
  const draw = () => replace(node, ...chips.map((c) => {
    const b = el('button', { type: 'button', class: `chip${c.value === current ? ' is-on' : ''}`, 'aria-pressed': c.value === current ? 'true' : 'false', text: c.label });
    b.addEventListener('click', () => {
      current = current === c.value ? '' : c.value;
      draw();
      onChange(current);
    });
    return b;
  }));
  draw();
  return { node, value: () => current };
}
