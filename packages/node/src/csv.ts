// A small RFC 4180 reader for `rullino render --rows data.csv` (#190): quoted fields, doubled quotes,
// line breaks inside quotes, CRLF or LF, an optional byte order mark. UTF-8 text in, strings out.

/** Splits CSV text into records of fields; blank lines are skipped. Errors name the line. */
export function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false; // inside "…"
  let closed = false; // just after a closing quote
  let started = false; // the record has any content (so blank lines are not records)
  let line = 1;
  const endField = () => {
    record.push(field);
    field = '';
    closed = false;
  };
  const endRecord = () => {
    if (started || record.length > 0 || field !== '') {
      endField();
      records.push(record);
    }
    record = [];
    started = false;
  };
  const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === ',') {
      started = true;
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      endRecord();
      line++;
    } else if (ch === '"') {
      if (field !== '' || closed) throw new Error(`line ${line}: ${closed ? 'text after a closing quote' : 'a quote inside an unquoted field'}`);
      started = true;
      quoted = true;
    } else {
      if (closed) throw new Error(`line ${line}: text after a closing quote`);
      started = true;
      field += ch;
    }
  }
  if (quoted) throw new Error(`line ${line}: a quote is never closed`);
  endRecord();
  return records;
}

export interface CsvRow {
  /** The line of the file the row starts on (the header is line 1), for messages. */
  readonly line: number;
  readonly cells: Readonly<Record<string, string>>;
}

/** The rows of a CSV file whose first line names the columns. */
export function parseRows(text: string): CsvRow[] {
  const records = parseCsv(text);
  const header = records[0];
  if (!header) throw new Error('no header line: the first line names the columns');
  header.forEach((name, i) => {
    if (name.trim() === '') throw new Error(`column ${i + 1} has no name`);
    if (header.indexOf(name) !== i) throw new Error(`column "${name}" is named twice`);
  });
  if (records.length === 1) throw new Error('no rows: the file has only the header line');
  return records.slice(1).map((fields, i) => {
    const line = i + 2; // good for files without blank lines or line breaks inside quotes, which is what a spreadsheet writes
    if (fields.length !== header.length) throw new Error(`line ${line}: ${fields.length} field${fields.length === 1 ? '' : 's'}, the header has ${header.length}`);
    return { line, cells: Object.fromEntries(header.map((name, c) => [name, fields[c]!])) };
  });
}
