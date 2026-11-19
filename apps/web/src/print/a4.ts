import { useEffect } from 'react';

/*
 * A4 report printing (ARCHITECTURE §13.7, same pattern as the 80 mm receipt §11.6). The report is
 * rendered into #report-print, a portal on <body>; while a report page is mounted a <style> sets
 * `@page { size: A4 portrait }` and, in print media only, hides everything but that portal. The
 * rule exists only while mounted, so receipt printing elsewhere is unaffected.
 */

const PRINT_CSS = `
@page { size: A4 portrait; margin: 12mm; }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  #root { display: none !important; }
  body > *:not(#report-print) { display: none !important; }
  #report-print { display: block !important; }
  #report-print thead { display: table-header-group; }
  #report-print tr { break-inside: avoid; }
}
@media screen { #report-print { display: none; } }
`;

/** Adds the @page / print-visibility rules for as long as the calling route is mounted. */
export function useA4PrintStyle(): void {
  useEffect(() => {
    const el = document.createElement('style');
    el.dataset.a4Print = '';
    el.textContent = PRINT_CSS;
    document.head.append(el);
    return () => el.remove();
  }, []);
}

/** Waits for fonts and one frame, then opens the system print dialog. */
export async function printA4(): Promise<void> {
  try {
    await document.fonts?.ready;
  } catch {
    // printing must never be blocked by a font hiccup
  }
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  window.print();
}
