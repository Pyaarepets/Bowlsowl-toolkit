import { strFromU8, unzipSync } from 'fflate';

/**
 * Minimal .xlsx reader: returns the first worksheet as rows of strings.
 * Numbers are returned as written in the file (dates come through as Excel
 * serial numbers – the importer converts those in date columns).
 */
export function readXlsx(data: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(data);
  } catch {
    throw new Error('This Excel file could not be opened. Save it again as .xlsx or CSV and retry.');
  }
  const text = (p: string) => (files[p] ? strFromU8(files[p]) : '');

  // shared strings (text cells), including rich-text runs
  const shared: string[] = [];
  for (const si of text('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) ?? []) {
    shared.push((si.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => xmlDecode(t.replace(/<\/?t[^>]*>/g, ''))).join(''));
  }

  // first sheet path via workbook relationships
  const wb = text('xl/workbook.xml');
  const rid = wb.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1];
  const rels = text('xl/_rels/workbook.xml.rels');
  let target = rid ? rels.match(new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`))?.[1] : undefined;
  if (target) target = target.replace(/^\/?(xl\/)?/, 'xl/');
  const sheet = text(target && files[target] ? target : 'xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('No worksheet found in this Excel file.');

  const rows: string[][] = [];
  for (const rowXml of sheet.match(/<row\b[\s\S]*?<\/row>|<row\b[^>]*\/>/g) ?? []) {
    const rowNo = Number(rowXml.match(/\br="(\d+)"/)?.[1] ?? rows.length + 1);
    const row: string[] = [];
    for (const c of rowXml.match(/<c\b[^>]*\/>|<c\b[\s\S]*?<\/c>/g) ?? []) {
      const ref = c.match(/\br="([A-Z]+)\d+"/)?.[1];
      const col = ref ? colIndex(ref) : row.length;
      const type = c.match(/\bt="([^"]+)"/)?.[1];
      const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = '';
      if (type === 's' && v !== undefined) value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = (c.match(/<t[^>]*>([\s\S]*?)<\/t>/g) ?? []).map((t) => xmlDecode(t.replace(/<\/?t[^>]*>/g, ''))).join('');
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) value = xmlDecode(v);
      while (row.length < col) row.push('');
      row[col] = value;
    }
    while (rows.length < rowNo - 1) rows.push([]);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function xmlDecode(s: string): string {
  return s
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');
}
