import { describe, expect, it } from 'vitest';
import { parseCsv, parseRows } from './csv';

describe('parseCsv (RFC 4180)', () => {
  it('splits records and fields, LF or CRLF, with or without a final newline', () => {
    expect(parseCsv('a,b\n1,2\n')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,b\r\n1,2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('reads quoted fields: commas, doubled quotes, line breaks inside', () => {
    expect(parseCsv('a,b\n"1,5","say ""hi"""\n"x\ny",z\n')).toEqual([['a', 'b'], ['1,5', 'say "hi"'], ['x\ny', 'z']]);
  });

  it('keeps empty fields and drops a byte order mark and blank lines', () => {
    expect(parseCsv('\uFEFFa,b,c\n\n1,,3\n\n')).toEqual([['a', 'b', 'c'], ['1', '', '3']]);
    expect(parseCsv('')).toEqual([]);
  });

  it('rejects an unterminated quote and text after a closing quote, with the line', () => {
    expect(() => parseCsv('a\n"open')).toThrow('line 2: a quote is never closed');
    expect(() => parseCsv('a\n"x"y\n')).toThrow('line 2: text after a closing quote');
    expect(() => parseCsv('a\nx"y\n')).toThrow('line 2: a quote inside an unquoted field');
  });
});

describe('parseRows', () => {
  it('turns the first line into column names', () => {
    expect(parseRows('name,ev\nsun,0.5\nshade,-1\n')).toEqual([
      { line: 2, cells: { name: 'sun', ev: '0.5' } },
      { line: 3, cells: { name: 'shade', ev: '-1' } },
    ]);
  });

  it('rejects empty files, empty or repeated column names and rows of the wrong width', () => {
    expect(() => parseRows('')).toThrow('no header line');
    expect(() => parseRows('a,,b\n1,2,3')).toThrow('column 2 has no name');
    expect(() => parseRows('a,a\n1,2')).toThrow('column "a" is named twice');
    expect(() => parseRows('a,b\n1')).toThrow('line 2: 1 field, the header has 2');
    expect(() => parseRows('a,b\n1,2,3')).toThrow('line 2: 3 fields, the header has 2');
    expect(() => parseRows('a,b\n')).toThrow('no rows');
  });
});
