// Minimal, dependency-free CSV builder. RFC 4180 quoting + UTF-8 BOM so Excel
// opens accented French text correctly.

export interface CsvColumn<T> {
  key: string;
  header: string;
  value: (row: T) => unknown;
}

function escape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv<T>(rows: T[], columns: CsvColumn<T>[]): string {
  const header = columns.map((c) => escape(c.header)).join(',');
  const body = rows.map((row) => columns.map((c) => escape(c.value(row))).join(',')).join('\r\n');
  return `﻿${header}\r\n${body}`;
}
