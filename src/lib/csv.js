// Spreadsheet apps run cells that start with these characters as formulas.
// A leading apostrophe makes them plain text.
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value) {
    let text = value instanceof Date ? value.toISOString() : String(value ?? '');
    if (FORMULA_START.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
}

// The byte order mark lets Excel read non-English names correctly.
export const toCsv = (headers, rows) =>
    '﻿' + [headers, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
