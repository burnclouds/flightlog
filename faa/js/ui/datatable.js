// A report table that sorts by its headings and filters by a box under each. The head is built once, so a box
// keeps its focus and caret; only the body, the foot and the messages are drawn again. A long table lists its
// first rows, with a button for more; the foot and the lines of text are always of every row that matches. A row
// may open to more below it. Each table states its own filters and sort on paper.

import { el } from './dom.js';
import { applyTable, describeState } from '../tablefilter.js';

let count = 0;

// Rows put on screen at a time: every keystroke lays the whole body out again, which is slow with thousands.
const PAGE = 200;

// A printout has every row.
for (const [type, printing] of [['beforeprint', true], ['afterprint', false]]) {
  window.addEventListener(type, () => document.querySelectorAll('.data-table')
    .forEach(node => node.dispatchEvent(new CustomEvent('print-rows', { detail: printing }))));
}

// Whether anything is filtered, or sorted other than by `sort`, the table's own order.
export const isTableSet = (state, sort = null) => (
  Object.values(state.filters).some(text => text.trim())
  || state.sort?.key !== sort?.key || state.sort?.dir !== sort?.dir);

const say = (node, words) => {
  if (node.textContent !== words) node.textContent = words;
};

// `columns` are those of tablefilter.js, and `rows` objects they read, in the order to keep among ties.
// `state` is {filters, sort}, changed here and kept by the caller. `caption(shown)` and `note(shown)` give a
// line of text each, above and below; `footer(shown)` gives rows for the foot; `onChange(shown)` is told of
// every draw, the first too. A column with `header` heads its row. `detail` is {column, isOpen(row),
// setOpen(row, open), build(row)}: that column's cell is a button, and what build gives is shown below the row.
// `open` is {column, key(row), run(row)}: that column's cell is a button, and a tap anywhere on the row
// presses it; key is its data-drill.
export function dataTable({ columns, rows, state, caption, note, footer, onChange, detail, open: opens, label = 'Table' }) {
  const id = `table-${count += 1}`;
  const numeric = column => column.type === 'hours' || column.type === 'count';
  const cellClass = column => (numeric(column) ? 'num' : false);
  const title = el('p', { class: 'table-caption', id: `${id}-caption`, role: 'status' });
  const none = el('p', { class: 'table-none', role: 'status' });
  const foot = el('tfoot', {});
  const body = el('tbody', {});
  const below = el('p', { class: 'note table-note' });
  const printed = el('p', { class: 'note table-state' });

  const text = (column, row) => String(column.show ? column.show(row) : column.value(row) ?? '');

  // What a row opens to, built once, so it keeps its own filters and place while the rows are redrawn.
  const details = new Map();
  const detailNode = row => {
    if (!details.has(row)) {
      details.set(row, el('tr', { class: 'detail-row' },
        el('td', { colspan: String(columns.length) }, el('div', { class: 'detail' }, detail.build(row)))));
    }
    return details.get(row);
  };

  const opener = (column, row) => {
    const button = el('button', { type: 'button', class: 'row-open', 'aria-expanded': String(detail.isOpen(row)) },
      text(column, row));
    // In place, with no redraw, so the button keeps the focus.
    button.addEventListener('click', () => {
      const open = !detail.isOpen(row);
      detail.setOpen(row, open);
      button.setAttribute('aria-expanded', String(open));
      if (open) built.get(row).after(detailNode(row));
      else detailNode(row).remove();
    });
    return button;
  };

  const link = (column, row) => el('button', {
    type: 'button', class: 'row-link', 'data-drill': opens.key(row), onclick: () => opens.run(row),
  }, text(column, row));
  const content = (column, row) => {
    if (column.key === detail?.column) return opener(column, row);
    return column.key === opens?.column ? link(column, row) : text(column, row);
  };
  const rowAttrs = row => (opens ? {
    class: 'opens',
    onclick: event => {
      if (!event.target.closest('button')) opens.run(row);
    },
  } : {});

  // Each row is built once, when first shown.
  const built = new Map();
  const rowNode = row => {
    if (!built.has(row)) {
      built.set(row, el('tr', rowAttrs(row), columns.map(column => el(column.header ? 'th' : 'td',
        { class: cellClass(column), 'data-col': column.key, scope: column.header ? 'row' : false },
        content(column, row)))));
    }
    return built.get(row);
  };

  // Sorting is slow on a long table, so it is done when the order changes, not at each keystroke.
  let ordered;
  const sort = () => {
    ordered = applyTable(rows, columns, {}, state.sort).rows;
  };

  const headings = columns.map(column => el('th', { scope: 'col', class: cellClass(column), 'data-col': column.key },
    el('button', {
      type: 'button', class: 'sort', 'data-sort': column.key,
      onclick: () => {
        const dir = state.sort?.key === column.key && state.sort.dir === 'asc' ? 'desc' : 'asc';
        state.sort = { key: column.key, dir };
        sort();
        markSort();
        draw();
      },
    }, column.label)));
  const markSort = () => columns.forEach((column, i) => {
    if (state.sort?.key !== column.key) headings[i].removeAttribute('aria-sort');
    else headings[i].setAttribute('aria-sort', state.sort.dir === 'desc' ? 'descending' : 'ascending');
  });

  const boxes = columns.map(column => {
    const input = el('input', {
      type: 'text', name: `filter-${column.key}`, 'aria-label': `Filter ${column.label}, ${label}`,
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', size: '4', 'data-type': column.type,
    });
    input.value = state.filters[column.key] ?? '';
    const error = el('span', { class: 'filter-error', id: `${id}-${column.key}-error`, role: 'status' });
    input.addEventListener('input', () => {
      state.filters[column.key] = input.value;
      draw();
    });
    return { input, error, cell: el('td', { class: cellClass(column) }, input, error) };
  });

  const restText = el('span', {});
  const rest = el('p', { class: 'note table-rest', hidden: true }, restText, ' ', el('button', {
    type: 'button', class: 'button more', 'data-action': 'show-more',
    onclick: () => {
      limit += PAGE * 2;
      list();
      // With every row listed the button is hidden, and would take the focus with it.
      if (rest.hidden) scroller.focus({ preventScroll: true });
    },
  }, 'Show more'));

  // The rows that match, and those of them in the body. A keystroke that changes neither leaves it alone.
  let matched = null;
  let listed = null;
  let limit = PAGE;
  let printing = false;
  const same = (a, b) => !!a && a.length === b.length && b.every((row, i) => row === a[i]);
  function list() {
    const next = printing ? matched : matched.slice(0, limit);
    if (!same(listed, next)) {
      listed = next;
      const nodes = document.createDocumentFragment();
      for (const row of next) {
        nodes.append(rowNode(row));
        if (detail?.isOpen(row)) nodes.append(detailNode(row));
      }
      body.replaceChildren(nodes);
      // An opened row's own table may have been attached just now, too late to hear of the printing itself.
      body.querySelectorAll('.data-table')
        .forEach(node => node.dispatchEvent(new CustomEvent('print-rows', { detail: printing })));
    }
    rest.hidden = next.length === matched.length;
    // Said on paper too, should a browser print without telling the page first.
    say(restText, rest.hidden ? '' : `The first ${next.length} of ${matched.length} rows are listed.`);
  }

  function draw() {
    const { rows: shown, errors } = applyTable(ordered, columns, state.filters);
    boxes.forEach(({ input, error }, i) => {
      const message = errors[columns[i].key] ?? '';
      say(error, message);
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', error.id);
      } else {
        input.removeAttribute('aria-invalid');
        input.removeAttribute('aria-describedby');
      }
    });
    if (!same(matched, shown)) {
      matched = shown;
      limit = PAGE;
      list();
      foot.replaceChildren(...(footer && shown.length ? [footer(shown)].flat() : []));
      say(below, note?.(shown) ?? '');
      below.hidden = !below.textContent;
      say(none, shown.length ? '' : rows.length ? 'Nothing matches these filters.' : 'No flights to show.');
    }
    say(title, caption?.(shown) ?? '');
    say(printed, describeState(columns, state.filters, state.sort));
    onChange?.(shown);
  }

  const scroller = el('div', { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': label },
    el('table', { 'aria-labelledby': caption ? title.id : false, 'aria-label': caption ? false : label },
      el('thead', {}, el('tr', {}, headings), el('tr', { class: 'filter-row' }, boxes.map(box => box.cell))),
      body,
      foot));

  sort();
  markSort();
  draw();
  const node = el('div', { class: 'data-table' },
    title,
    printed,
    scroller,
    none,
    rest,
    below);
  node.addEventListener('print-rows', event => {
    printing = event.detail;
    list();
  });
  return node;
}
