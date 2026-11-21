import {
  createContext,
  useContext,
  type HTMLAttributes,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';

type Align = 'start' | 'end';

/** Exactly one alignment class (two competing utilities would let the wrong one win). Numeric: 'end'. */
const alignCls = (a: Align) =>
  a === 'end' ? 'text-end tabular-nums whitespace-nowrap' : 'text-start';

const StickyCtx = createContext<{ header: boolean; firstColumn: boolean }>({
  header: false,
  firstColumn: false,
});

/**
 * `stickyHeader`: the container scrolls in both directions (max-height `maxHeight`) and the header row
 * stays visible with an opaque background. `stickyFirstColumn`: the first cell of every row sticks to
 * the inline-start edge (logical `start-0`, so it is on the right in Arabic).
 */
export function Table({
  children,
  className = '',
  stickyHeader = false,
  stickyFirstColumn = false,
  maxHeight = 'min(70dvh, 48rem)',
}: {
  children: ReactNode;
  className?: string;
  stickyHeader?: boolean;
  stickyFirstColumn?: boolean;
  maxHeight?: string;
}) {
  const both = stickyHeader || stickyFirstColumn;
  return (
    <StickyCtx.Provider value={{ header: stickyHeader, firstColumn: stickyFirstColumn }}>
      <div
        style={stickyHeader ? { maxHeight } : undefined}
        className={`relative rounded-3xl border border-line bg-white ${
          both ? 'overflow-auto overscroll-x-contain' : 'overflow-x-auto'
        } ${className}`}
      >
        <table className="w-full border-collapse text-start text-base">{children}</table>
      </div>
    </StickyCtx.Provider>
  );
}

const FIRST_COL =
  '[&:first-child]:sticky [&:first-child]:start-0 [&:first-child]:max-w-[45vw] max-md:[&:first-child]:w-[45vw] [&:first-child]:border-e [&:first-child]:border-line';

export function Th({
  className = '',
  align = 'start',
  ...rest
}: Omit<ThHTMLAttributes<HTMLTableCellElement>, 'align'> & { align?: Align }) {
  const { header, firstColumn } = useContext(StickyCtx);
  return (
    <th
      className={`border-b border-line px-4 py-3 text-sm font-medium text-ink-soft ${
        header ? 'sticky top-0 z-[2] bg-ivory' : 'bg-ivory/60'
      } ${align === 'end' ? 'text-end whitespace-nowrap' : 'text-start'} ${
        firstColumn ? `${FIRST_COL} [&:first-child]:z-[3] [&:first-child]:bg-ivory` : ''
      } ${className}`}
      {...rest}
    />
  );
}

export function Td({
  className = '',
  align = 'start',
  ...rest
}: Omit<TdHTMLAttributes<HTMLTableCellElement>, 'align'> & { align?: Align }) {
  const { firstColumn } = useContext(StickyCtx);
  return (
    <td
      className={`border-b border-line/70 px-4 py-3 align-middle ${alignCls(align)} ${
        firstColumn ? `${FIRST_COL} [&:first-child]:z-[1] [&:first-child]:bg-white` : ''
      } ${className}`}
      {...rest}
    />
  );
}

export function Tr({ className = '', ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={`last:[&>td]:border-b-0 ${className}`} {...rest} />;
}
