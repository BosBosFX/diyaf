import { DateTime } from '../../../components/ui/DateTime';

/** Meta line from separate elements (P1-01): type · table · date, never one joined string. */
export function MetaLine({
  type,
  table,
  iso,
}: {
  type?: string;
  table?: string | undefined;
  iso: string;
}) {
  const sep = (
    <span aria-hidden="true" className="mx-1">
      ·
    </span>
  );
  return (
    <div className="mt-1 text-base text-ink-soft">
      {type && <span>{type}</span>}
      {type && table && sep}
      {table && (
        <>
          <bdi dir="ltr">{table}</bdi>
        </>
      )}
      {(type || table) && sep}
      <DateTime iso={iso} />
    </div>
  );
}
