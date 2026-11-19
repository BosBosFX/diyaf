import { useMemo } from 'react';
import QRCode from 'qrcode';

const QUIET = 3; // modules of white border (scanners need >= 2 on thermal paper)

/** Builds the SVG path of the dark modules (merged horizontal runs) + the symbol size. */
export function qrPath(payload: string): { d: string; size: number } {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  let d = '';
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.modules.get(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && qr.modules.get(r, c)) c++;
      d += `M${start + QUIET} ${r + QUIET}h${c - start}v1h-${c - start}z`;
    }
  }
  return { d, size: n + QUIET * 2 };
}

/**
 * The invoice QR as a crisp vector (no raster, so it prints sharply at any thermal DPI).
 * `mm` is the printed side including the quiet zone (>= 35 for ZATCA readers).
 */
export function QrSvg({
  payload,
  mm = 38,
  label,
}: {
  payload: string;
  mm?: number;
  label: string;
}) {
  const { d, size } = useMemo(() => qrPath(payload), [payload]);
  return (
    <svg
      role="img"
      aria-label={label}
      data-testid="receipt-qr"
      viewBox={`0 0 ${size} ${size}`}
      width={`${mm}mm`}
      height={`${mm}mm`}
      shapeRendering="crispEdges"
      style={{ display: 'block', background: '#fff' }}
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
