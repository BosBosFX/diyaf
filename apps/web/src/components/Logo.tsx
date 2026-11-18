export function Logo({ size = 56 }: { size?: number }) {
  return (
    <img src="/brand/diyaf-symbol.svg" alt="" width={size} height={size} className="rounded-2xl" />
  );
}
