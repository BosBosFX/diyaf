/** Minimal Markdown subset (ARCHITECTURE 16.1/16.3). Pure: no DOM, no HTML output. */

export type MdInline =
  | { type: 'text'; text: string }
  | { type: 'strong' | 'em'; children: MdInline[] }
  | { type: 'code'; text: string }
  | { type: 'link'; href: string; children: MdInline[] };

export interface MdListItem {
  children: MdInline[];
  sub?: { ordered: boolean; items: MdListItem[] };
}

export type MdBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; id: string; children: MdInline[] }
  | { type: 'paragraph'; children: MdInline[] }
  | { type: 'list'; ordered: boolean; items: MdListItem[] }
  | { type: 'table'; head: MdInline[][]; rows: MdInline[][][] }
  | { type: 'quote'; children: MdBlock[] }
  | { type: 'hr' }
  | { type: 'code'; text: string };

const INLINE_SRC =
  /(`[^`]+`)|(!\[[^\]]*\]\([^)]*\))|(\[([^\]]+)\]\(([^)\s]+)\))|(\*\*(.+?)\*\*)|(\*(?![\s*])(.+?)\*)|((?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}]))/u;

export function parseInline(text: string): MdInline[] {
  const out: MdInline[] = [];
  const push = (t: string) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last?.type === 'text') last.text += t;
    else out.push({ type: 'text', text: t });
  };
  let i = 0;
  // Fresh regex per call: recursive calls (strong/em/link children) must not share lastIndex.
  const re = new RegExp(INLINE_SRC.source, 'gu');
  for (let m = re.exec(text); m; m = re.exec(text)) {
    push(text.slice(i, m.index));
    i = m.index + m[0].length;
    if (m[1]) out.push({ type: 'code', text: m[1].slice(1, -1) });
    else if (m[2]) {
      /* images render as nothing */
    } else if (m[3]) out.push({ type: 'link', href: m[5]!, children: parseInline(m[4]!) });
    else if (m[6]) out.push({ type: 'strong', children: parseInline(m[7]!) });
    else if (m[8]) out.push({ type: 'em', children: parseInline(m[9]!) });
    else if (m[10]) out.push({ type: 'em', children: parseInline(m[11]!) });
  }
  push(text.slice(i));
  return out;
}

export function plainText(nodes: MdInline[]): string {
  return nodes
    .map((n) => (n.type === 'text' || n.type === 'code' ? n.text : plainText(n.children)))
    .join('');
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

const LIST_RE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HR_RE = /^\s*(-{3,}|\*{3,})\s*$/;
const HEADING_RE = /^(#{1,4})\s+(.*?)\s*#*\s*$/;

const splitRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    /^\s*```/.test(line) ||
    /^\s*>/.test(line) ||
    LIST_RE.test(line) ||
    (line.includes('|') && next !== undefined && TABLE_SEP.test(next))
  );
}

function parseBlocks(lines: string[], ids: Map<string, number>): MdBlock[] {
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (/^\s*```/.test(line)) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) body.push(lines[i++]!);
      i++;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }
    const h = HEADING_RE.exec(line);
    if (h) {
      const children = parseInline(h[2]!);
      const base = slugify(plainText(children)) || 'section';
      const n = (ids.get(base) ?? 0) + 1;
      ids.set(base, n);
      blocks.push({
        type: 'heading',
        level: h[1]!.length as 1 | 2 | 3 | 4,
        id: n === 1 ? base : `${base}-${n}`,
        children,
      });
      i++;
      continue;
    }
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!)) {
      const head = splitRow(line).map(parseInline);
      const rows: MdInline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.trim() !== '' && lines[i]!.includes('|'))
        rows.push(splitRow(lines[i++]!).map(parseInline));
      blocks.push({ type: 'table', head, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!))
        inner.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      blocks.push({ type: 'quote', children: parseBlocks(inner, ids) });
      continue;
    }
    if (LIST_RE.test(line)) {
      const baseIndent = LIST_RE.exec(line)![1]!.length;
      const root: { ordered: boolean; items: MdListItem[] } = {
        ordered: /\d/.test(LIST_RE.exec(line)![2]!),
        items: [],
      };
      while (i < lines.length) {
        const cur = lines[i]!;
        const m = LIST_RE.exec(cur);
        if (m) {
          const item: MdListItem = { children: parseInline(m[3]!) };
          if (m[1]!.length - baseIndent >= 2 && root.items.length) {
            const parent = root.items[root.items.length - 1]!;
            parent.sub ??= { ordered: /\d/.test(m[2]!), items: [] };
            parent.sub.items.push(item);
          } else root.items.push(item);
          i++;
        } else if (cur.trim() !== '' && /^\s{2,}/.test(cur) && root.items.length) {
          const parent = root.items[root.items.length - 1]!;
          const target = parent.sub ? parent.sub.items[parent.sub.items.length - 1]! : parent;
          target.children = [...target.children, ...parseInline(` ${cur.trim()}`)];
          i++;
        } else break;
      }
      blocks.push({ type: 'list', ...root });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() !== '') {
      if (para.length && startsBlock(lines[i]!, lines[i + 1])) break;
      para.push(lines[i++]!.trim());
    }
    blocks.push({ type: 'paragraph', children: parseInline(para.join(' ')) });
  }
  return blocks;
}

/** Every HTML comment (outside code fences) is dropped before parsing. */
export function parseMarkdown(src: string): MdBlock[] {
  const clean = src
    .replace(/\r\n?/g, '\n')
    .replace(/(```[\s\S]*?```)|<!--[\s\S]*?-->/g, (_m, fence?: string) => fence ?? '');
  return parseBlocks(clean.split('\n'), new Map());
}

export type ResolvedHref = { to: string } | { external: string } | null;

/**
 * Guide links: `NN-slug.md[#a]` -> `/help/slug[#a]`, `#a` -> same chapter, https -> external,
 * anything else (javascript:, data:, ...) -> null (rendered as plain text).
 */
export function resolveGuideHref(href: string, currentSlug?: string): ResolvedHref {
  if (/^https:\/\//i.test(href)) return { external: href };
  const anchor = /^#(.+)$/.exec(href);
  if (anchor) return { to: `/help/${currentSlug ?? ''}#${anchor[1]}` };
  const ch = /^(?:\.\/)?\d{2}-([a-z0-9-]+)\.md(#.+)?$/.exec(href);
  if (ch) return { to: `/help/${ch[1]}${ch[2] ?? ''}` };
  return null;
}
