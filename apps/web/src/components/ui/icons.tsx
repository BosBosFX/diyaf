export type IconName =
  | 'dashboard'
  | 'reports'
  | 'expenses'
  | 'menu'
  | 'modifiers'
  | 'stations'
  | 'tables'
  | 'staff'
  | 'devices'
  | 'branches'
  | 'settings'
  | 'more'
  | 'sell'
  | 'orders'
  | 'sales'
  | 'shift'
  | 'cart'
  | 'chevron'
  | 'lock'
  | 'back'
  | 'close'
  | 'help'
  | 'check'
  | 'share'
  | 'addSquare'
  | 'install';

/** 24 px stroke paths (children of an svg with a 24x24 viewBox). */
const SQUARE_PLUS = [
  'M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z',
  'M12 8.5v7',
  'M8.5 12h7',
];

const PATHS: Record<IconName, string[]> = {
  dashboard: ['M4 4h7v8H4z', 'M13 4h7v5h-7z', 'M13 11h7v9h-7z', 'M4 14h7v6H4z'],
  reports: ['M5 20V10', 'M12 20V4', 'M19 20v-7'],
  expenses: ['M3 7h18v12H3z', 'M3 11h18', 'M7 15h3'],
  menu: ['M7 3v18', 'M4 3v5a3 3 0 0 0 6 0V3', 'M17 21V3c-2.2 1.2-3 4-3 7v3h3'],
  modifiers: SQUARE_PLUS,
  stations: ['M4 11h16v8H4z', 'M7 11V8a5 5 0 0 1 10 0v3'],
  tables: ['M4 9h16', 'M6 9v10', 'M18 9v10', 'M3 9l2-4h14l2 4'],
  staff: ['M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'],
  devices: ['M6 3h12v18H6z', 'M11 18h2'],
  branches: ['M5 21V9l7-5 7 5v12', 'M3 21h18', 'M9 21v-6h6v6'],
  settings: ['M4 8h10', 'M18 8h2', 'M4 16h2', 'M10 16h10', 'M16 6v4', 'M8 14v4'],
  more: [
    'M5 12m-1.4 0a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0',
    'M12 12m-1.4 0a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0',
    'M19 12m-1.4 0a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0',
  ],
  sell: ['M5 7h14l-1 12H6z', 'M9 7a3 3 0 0 1 6 0'],
  orders: ['M7 4h10v16H7z', 'M10 8h4', 'M10 12h4', 'M10 16h2'],
  sales: ['M4 20h16', 'M6 16l4-5 3 3 5-7'],
  shift: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  cart: ['M3 4h2l2 11h11l2-8H6', 'M9 20h.01', 'M17 20h.01'],
  chevron: ['M15 6l-6 6 6 6'],
  lock: ['M6 11h12v9H6z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  back: ['M5 12h14', 'M11 6l-6 6 6 6'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  help: [
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
    'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7',
    'M12 17h.01',
  ],
  check: ['M5 12l5 5 9-10'],
  share: ['M12 15V3', 'M8 7l4-4 4 4', 'M8 11H6v10h12V11h-2'],
  addSquare: SQUARE_PLUS,
  install: ['M12 4v11', 'M7.5 10.5L12 15l4.5-4.5', 'M5 20h14'],
};

/** Directional icons mirror in RTL. */
const MIRRORED: ReadonlySet<IconName> = new Set(['chevron', 'back']);

/** Inline stroke icon: currentColor, decorative (aria-hidden). Size it with `className` (size-6 default). */
export function Icon({ name, className = 'size-6' }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${MIRRORED.has(name) ? 'rtl:-scale-x-100' : ''} ${className}`}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
