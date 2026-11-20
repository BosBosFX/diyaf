/** Decorative "no photo" icon on a soft tile; fills its parent. */
export function ImagePlaceholder({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden
      data-testid="image-placeholder"
      className={`grid size-full place-items-center bg-primary-soft text-primary/40 ${className}`}
    >
      <svg
        aria-hidden
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
      >
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <circle cx="9" cy="10" r="1.8" />
        <path d="m4 18 5-5 4 4 3-3 4 4" />
      </svg>
    </div>
  );
}
