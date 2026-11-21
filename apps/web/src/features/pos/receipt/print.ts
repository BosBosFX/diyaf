import { useEffect, useState } from 'react';

/*
 * 80 mm printing (ARCHITECTURE §11.6). The receipt is rendered into #receipt-print (a portal on
 * <body>); while the receipt route is mounted a <style> sets `@page { size: 80mm auto }` and, in
 * print media only, hides the app root so nothing but the receipt reaches the printer.
 */

const PRINT_CSS = `
@page { size: 80mm auto; margin: 0; }
@media print {
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; width: 80mm; }
  #root { display: none !important; }
  body > *:not(#receipt-print) { display: none !important; }
  #receipt-print { display: block !important; }
}
@media screen { #receipt-print { display: none; } }
`;

/** Adds the @page / print-visibility rules for as long as the calling route is mounted. */
export function useReceiptPrintStyle(): void {
  useEffect(() => {
    const el = document.createElement('style');
    el.dataset.receiptPrint = '';
    el.textContent = PRINT_CSS;
    document.head.append(el);
    return () => el.remove();
  }, []);
}

/** Waits for fonts and the receipt's images, then opens the system print dialog. */
export async function printReceipt(): Promise<void> {
  try {
    await document.fonts?.ready;
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('#receipt-print img'));
    await Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
  } catch {
    // printing must never be blocked by a font/image hiccup
  }
  await new Promise<void>((r) => requestAnimationFrame(() => r()));
  window.print();
}

const AUTOPRINT_KEY = 'diyaf.pos.autoprint';

/** Auto-print after payment: a per-device preference, default on. */
export function readAutoPrint(): boolean {
  try {
    return localStorage.getItem(AUTOPRINT_KEY) !== '0';
  } catch {
    return true;
  }
}

export function useAutoPrintPref(): [boolean, (v: boolean) => void] {
  const [value, setValue] = useState(readAutoPrint);
  return [
    value,
    (v) => {
      setValue(v);
      try {
        localStorage.setItem(AUTOPRINT_KEY, v ? '1' : '0');
      } catch {
        // storage unavailable: keep the in-memory value
      }
    },
  ];
}
