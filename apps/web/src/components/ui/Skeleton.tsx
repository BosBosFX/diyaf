/** Loading block shaped like its content (DESIGN-SPEC 5.12). Decorative: hidden from AT. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-2xl bg-line/60 ${className}`} />;
}
