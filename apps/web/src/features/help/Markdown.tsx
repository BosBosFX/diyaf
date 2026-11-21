import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  plainText,
  type MdBlock,
  type MdInline,
  type MdListItem,
  type ResolvedHref,
} from './markdown';

type Resolve = (href: string) => ResolvedHref;

function Inline({ nodes, resolve }: { nodes: MdInline[]; resolve: Resolve }) {
  return (
    <>
      {nodes.map((n, i): ReactNode => {
        switch (n.type) {
          case 'text':
            return n.text;
          case 'strong':
            return (
              <strong key={i} className="font-bold">
                <Inline nodes={n.children} resolve={resolve} />
              </strong>
            );
          case 'em':
            return (
              <em key={i} className="not-italic font-medium text-primary-dark">
                <Inline nodes={n.children} resolve={resolve} />
              </em>
            );
          case 'code':
            return (
              <code
                key={i}
                dir="ltr"
                className="rounded-lg bg-sand-soft px-1.5 py-0.5 text-[0.9em]"
              >
                {n.text}
              </code>
            );
          case 'link': {
            const r = resolve(n.href);
            if (!r) return <span key={i}>{plainText(n.children)}</span>;
            const cls = 'font-medium text-primary underline underline-offset-2';
            if ('external' in r)
              return (
                <a
                  key={i}
                  href={r.external}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cls}
                >
                  <Inline nodes={n.children} resolve={resolve} />
                </a>
              );
            return (
              <Link key={i} to={r.to} className={cls}>
                <Inline nodes={n.children} resolve={resolve} />
              </Link>
            );
          }
        }
      })}
    </>
  );
}

function List({
  ordered,
  items,
  resolve,
  nested = false,
}: {
  ordered: boolean;
  items: MdListItem[];
  resolve: Resolve;
  nested?: boolean;
}) {
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag
      className={`ms-6 space-y-1.5 ${ordered ? 'list-decimal' : 'list-disc'} ${nested ? 'mt-1.5' : 'my-3'}`}
    >
      {items.map((it, i) => (
        <li key={i} className="leading-relaxed">
          <Inline nodes={it.children} resolve={resolve} />
          {it.sub && <List {...it.sub} resolve={resolve} nested />}
        </li>
      ))}
    </Tag>
  );
}

const HEADING = {
  1: 'mt-2 mb-4 text-3xl font-bold text-primary',
  2: 'mt-8 mb-3 text-2xl font-bold text-ink',
  3: 'mt-6 mb-2 text-xl font-bold text-ink',
  4: 'mt-4 mb-2 text-lg font-bold text-ink',
} as const;

function Block({ block, resolve }: { block: MdBlock; resolve: Resolve }) {
  switch (block.type) {
    case 'heading': {
      const Tag = `h${block.level}` as 'h1';
      return (
        <Tag id={block.id} className={`scroll-mt-4 leading-snug ${HEADING[block.level]}`}>
          <Inline nodes={block.children} resolve={resolve} />
        </Tag>
      );
    }
    case 'paragraph':
      return (
        <p className="my-3 text-lg leading-relaxed">
          <Inline nodes={block.children} resolve={resolve} />
        </p>
      );
    case 'list':
      return <List ordered={block.ordered} items={block.items} resolve={resolve} />;
    case 'table':
      return (
        <div className="my-4 overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full border-collapse text-start text-base">
            <thead>
              <tr>
                {block.head.map((c, i) => (
                  <th
                    key={i}
                    className="border-b border-line bg-ivory px-4 py-3 text-start text-sm font-bold text-ink-soft"
                  >
                    <Inline nodes={c} resolve={resolve} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((c, ci) => (
                    <td key={ci} className="border-b border-line/70 px-4 py-3 align-top">
                      <Inline nodes={c} resolve={resolve} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'quote':
      return (
        <blockquote className="my-4 rounded-2xl border-s-4 border-sand bg-sand/15 px-4 py-2">
          {block.children.map((b, i) => (
            <Block key={i} block={b} resolve={resolve} />
          ))}
        </blockquote>
      );
    case 'hr':
      return <hr className="my-6 border-line" />;
    case 'code':
      return (
        <pre dir="ltr" className="my-4 overflow-x-auto rounded-2xl bg-ink p-4 text-sm text-white">
          <code>{block.text}</code>
        </pre>
      );
  }
}

/** React elements only (no dangerouslySetInnerHTML): all text is escaped by React. */
export function Markdown({ blocks, resolveHref }: { blocks: MdBlock[]; resolveHref: Resolve }) {
  return (
    <div className="text-ink">
      {blocks.map((b, i) => (
        <Block key={i} block={b} resolve={resolveHref} />
      ))}
    </div>
  );
}
