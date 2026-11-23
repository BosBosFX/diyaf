import { Fragment, type ReactNode } from 'react';

/*
 * The answer renderer (ARCHITECTURE §21.7): plain text in which only `**bold**`, "- " bullets and
 * line breaks are interpreted. Every piece is a React text node: never HTML, links or images, so
 * a name written by the restaurant (or the model) can inject nothing. `dir="auto"` per block.
 */

export type AnswerBlock =
  | { type: 'p'; lines: string[] }
  | { type: 'ul'; items: string[] };

/** Splits an answer into paragraphs (consecutive lines) and bullet lists. */
export function parseAnswer(text: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let cur: AnswerBlock | null = null;
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      cur = null;
      continue;
    }
    const bullet = /^\s*-\s+(.*)$/.exec(line);
    if (bullet) {
      if (cur?.type !== 'ul') {
        cur = { type: 'ul', items: [] };
        blocks.push(cur);
      }
      cur.items.push(bullet[1] ?? '');
    } else {
      if (cur?.type !== 'p') {
        cur = { type: 'p', lines: [] };
        blocks.push(cur);
      }
      cur.lines.push(line);
    }
  }
  return blocks;
}

/** `**bold**` → <strong>; an unclosed `**` (still streaming) stays literal text. */
export function renderInline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(
      <strong key={i++} className="font-bold text-ink">
        {m[1]}
      </strong>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function AnswerText({ text }: { text: string }) {
  const blocks = parseAnswer(text);
  return (
    <div className="flex flex-col gap-2 text-base leading-relaxed text-ink" data-testid="answer-text">
      {blocks.map((b, i) =>
        b.type === 'p' ? (
          <p key={i} dir="auto" className="[overflow-wrap:anywhere]">
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {renderInline(l)}
              </Fragment>
            ))}
          </p>
        ) : (
          <ul key={i} className="flex flex-col gap-1">
            {b.items.map((it, j) => (
              <li key={j} dir="auto" className="flex gap-2 [overflow-wrap:anywhere]">
                <span aria-hidden className="mt-2.5 size-1.5 shrink-0 rounded-full bg-sand" />
                <span className="min-w-0 flex-1">{renderInline(it)}</span>
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}
