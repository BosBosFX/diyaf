import { describe, expect, it } from 'vitest';
import { CSV_BOM, cellText, csvFilename, decimalSar, guardText, quote, reportToCsv } from './csv';
import { date, int, money, pct, text, type ReportModel } from './model';

const col = (key: string, label = key, numeric = false) => ({ key, label, numeric });

describe('csv primitives', () => {
  it('formats money as signed decimal SAR with integer math', () => {
    expect(decimalSar(0)).toBe('0.00');
    expect(decimalSar(5)).toBe('0.05');
    expect(decimalSar(123456789)).toBe('1234567.89');
    expect(decimalSar(-1250)).toBe('-12.50');
    expect(decimalSar(-5)).toBe('-0.05');
    // beyond float-safe decimal arithmetic: stays exact
    expect(decimalSar(9_007_199_254_740_991)).toBe('90071992547409.91');
  });

  it('quotes per RFC 4180', () => {
    expect(quote('plain')).toBe('plain');
    expect(quote('a,b')).toBe('"a,b"');
    expect(quote('say "hi"')).toBe('"say ""hi"""');
    expect(quote('two\nlines')).toBe('"two\nlines"');
    expect(quote('cr\rhere')).toBe('"cr\rhere"');
    expect(quote('')).toBe('');
  });

  it('guards formula injection in text cells only', () => {
    for (const bad of ['=SUM(A1)', '+1', '-1', '@cmd', '\tx', '\rx'])
      expect(guardText(bad)).toBe(`'${bad}`);
    expect(guardText('safe = text')).toBe('safe = text');
    expect(cellText(text('=1+1'))).toBe("'=1+1");
    // numbers are never guarded: a negative amount keeps its sign
    expect(cellText(money(-1250))).toBe('-12.50');
    expect(cellText(int(-3))).toBe('-3');
    expect(cellText(pct(1234))).toBe('12.34');
    expect(cellText(date('2026-11-19'))).toBe('2026-11-19');
  });

  it('builds the filename', () => {
    expect(csvFilename('sales-summary', '2026-11-01', '2026-11-19')).toBe(
      'diyaf-sales-summary-2026-11-01_2026-11-19.csv',
    );
  });
});

describe('reportToCsv', () => {
  const single: ReportModel = {
    kind: 'sales-by-item',
    empty: false,
    sections: [
      {
        columns: [col('item', 'الصنف'), col('total', 'الإجمالي', true)],
        rows: [
          { cells: [text('شاورما دجاج, كبير'), money(150050)] },
          { cells: [text('"Special" =item'), money(-2500)] },
        ],
      },
    ],
  };

  it('starts with BOM, uses CRLF, ends with a final CRLF', () => {
    const csv = reportToCsv(single, 'القسم');
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv.split('\r\n')).toHaveLength(4); // header + 2 rows + trailing empty
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });

  it('keeps Arabic text, quotes commas and guards injection', () => {
    const lines = reportToCsv(single, 'القسم').slice(1).split('\r\n');
    expect(lines[0]).toBe('الصنف,الإجمالي');
    expect(lines[1]).toBe('"شاورما دجاج, كبير",1500.50');
    // a leading quote is not a formula char; the cell starts with a double quote -> quoted text
    expect(lines[2]).toBe('"""Special"" =item",-25.00');
  });

  it('adds a section column for multi-section reports (vat-return, profit-loss)', () => {
    const multi: ReportModel = {
      kind: 'vat-return',
      empty: false,
      sections: [
        {
          title: 'Output VAT',
          columns: [col('label', 'Item'), col('amount', 'Amount', true), col('vat', 'VAT', true)],
          rows: [{ cells: [text('Sales'), money(11500), money(1500)] }],
        },
        {
          title: '=Due',
          columns: [col('label', 'Item'), col('amount', 'Amount', true), col('vat', 'VAT', true)],
          rows: [{ cells: [text('Net VAT due'), text(''), money(-300)] }],
        },
      ],
    };
    const lines = reportToCsv(multi, 'section').slice(1).split('\r\n');
    expect(lines[0]).toBe('section,Item,Amount,VAT');
    expect(lines[1]).toBe('Output VAT,Sales,115.00,15.00');
    expect(lines[2]).toBe("'=Due,Net VAT due,,-3.00");
  });

  it('exports the BOM alone for a model without sections', () => {
    expect(reportToCsv({ kind: 'journal', empty: true, sections: [] }, 's')).toBe(CSV_BOM);
  });
});
