// Minimal, dependency-free CSV builder. RFC 4180 quoting + UTF-8 BOM so Excel
// opens accented French text correctly.

export interface CsvColumn<T> {
  key: string;
  header: string;
  value: (row: T) => unknown;
}

function escape(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  // Injection de formule : une cellule commençant par = + - @ (ou tabulation) s'exécute dans
  // Excel. Les exports reprennent des saisies libres (noms, formulaire public) : on la
  // neutralise par une apostrophe, sauf pour un montant négatif.
  if (/^[=+\-@\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const header = columns.map((c) => escape(c.header)).join(',');
  const body = rows.map((row) => columns.map((c) => escape(c.value(row))).join(',')).join('\r\n');
  return `﻿${header}\r\n${body}`;
}
