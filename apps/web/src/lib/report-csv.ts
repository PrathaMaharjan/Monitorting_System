type Cell = string | number | null;

function cell(value: Cell) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  // Prevent names and titles from being evaluated as spreadsheet formulas.
  const safe = /^[\t\r\n]|^\s*[=+\-@＝＋－＠]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function csv(headers: string[], rows: Cell[][]) {
  return [headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}
