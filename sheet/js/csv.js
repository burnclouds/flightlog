// Comma-separated text, as spreadsheets and other logbook programs write it.

// The text of a file. One in another encoding is refused: its letters would be replaced unseen.
export function decodeText(buffer) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new Error('This file is not UTF-8 text, so some of it cannot be read. Export it again and use it without '
      + 'opening it first.');
  }
}

export function parseCsv(text) {
  return scan(text).map(({ row }) => row);
}

// Carriage returns at the end of a line, beyond the one that belongs there.
const STRAY = /\r+(?=\n|$)/y;

const strayAt = (source, at) => {
  STRAY.lastIndex = at;
  return STRAY.test(source);
};

// Each row with the line of the file it starts on.
function scan(text) {
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false; // inside quotes now
  let opened = false; // this cell began with a quote
  let line = 1;
  let start = 1;
  const endCell = () => {
    row.push(cell);
    cell = '';
    opened = false;
  };
  const endLine = () => {
    // A line with nothing on it is dropped; "" is a line with one empty cell.
    const blank = !row.length && !cell && !opened;
    endCell();
    if (!blank) rows.push({ row, line: start });
    row = [];
  };

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '\n') line++;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') cell += source[++i];
      else quoted = false;
    } else if (char === '"' && !cell && !opened) {
      quoted = opened = true;
    } else if (char === ',') {
      endCell();
    } else if (char === '\n' || (char === '\r' && source[i + 1] === '\n')) {
      if (char === '\r') {
        i++;
        line++;
      }
      endLine();
      start = line;
    } else if (char === '\r' && strayAt(source, i)) {
      // A stray one at the end of a line says nothing.
    } else if (opened) {
      throw new Error(`Line ${line} of this file has text after a closing quote, so it is damaged.`);
    } else if (char === '\r') {
      throw new Error(`Line ${line} of this file has a carriage return without a line feed, so its lines cannot be told `
        + 'apart. Export it again and use it without opening it first.');
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('This file ends inside a quoted value, so it is incomplete or damaged.');
  endLine();
  return rows;
}

export function writeCsv(rows) {
  const write = (cell, row) => {
    // Quotes keep a lone empty cell from reading as a blank line, and a leading BOM from being stripped.
    const needed = /[",\r\n]|^\uFEFF/.test(cell) || (row.length === 1 && cell === '');
    return needed ? `"${cell.replaceAll('"', '""')}"` : cell;
  };
  return rows.map(row => `${row.map(cell => write(cell, row)).join(',')}\r\n`).join('');
}

// Each row as {row, line}, the line of the file it starts on.
export const csvLines = scan;

// One object per line, keyed by the first line's names. A line whose values cannot all be placed is refused.
export const records = (text, required) => recordsOf(scan(text), required);

// The same of rows already read by csvLines, the first being the header.
export function recordsOf([{ row: header } = { row: [] }, ...lines], required) {
  const missing = required.find(name => !header.includes(name));
  if (missing !== undefined) {
    throw new Error(`This file has no "${missing}" column, so it is not the expected export.`);
  }
  const repeated = header.find((name, i) => name && header.indexOf(name) !== i);
  if (repeated !== undefined) throw new Error(`This file has more than one "${repeated}" column.`);
  const unnamed = header.map(name => name.trim() === '');
  return lines.map(({ row, line }) => {
    if (row.length < header.length && row.some(cell => cell.trim())) {
      throw new Error(`Line ${line} of this file has fewer values than there are columns, so it is incomplete or damaged.`);
    }
    if (row.some((cell, i) => cell.trim() && unnamed[i])) {
      throw new Error(`Line ${line} of this file has a value under a column with no name.`);
    }
    if (row.slice(header.length).some(cell => cell.trim())) {
      throw new Error(`Line ${line} of this file has more values than there are columns.`);
    }
    return Object.fromEntries(header.map((name, i) => [name, row[i] ?? '']));
  });
}
