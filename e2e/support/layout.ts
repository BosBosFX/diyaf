// Shared layout checks for the M6.4c spec (ARCHITECTURE 15.8.12): one scroll region, fixed chrome, touch sizes.
import { expect, type Page } from '@playwright/test';

export const TIERS = [
  { name: '1440', w: 1440, h: 900 },
  { name: '1280', w: 1280, h: 800 },
  { name: '1024', w: 1024, h: 768 },
  { name: '768', w: 768, h: 1024 },
  { name: '390', w: 390, h: 844 },
] as const;
export type Tier = (typeof TIERS)[number];

type Rect = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  w: number;
  h: number;
} | null;
const rectOf = (page: Page, testid: string): Promise<Rect> =>
  page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, w: r.width, h: r.height };
  }, testid);

export const problems: string[] = [];
/** Collects a problem instead of aborting, so one run lists every layout failure. */
function bad(msg: string) {
  problems.push(msg);
  console.log(`LAYOUT PROBLEM: ${msg}`);
}

/**
 * Checks 1-3 of 15.8.12 on the screen currently shown. `label` = "<screen> @<tier>".
 * (4, dialogs as bottom sheets, is checked in the behaviour tests.)
 */
export async function checkScreen(page: Page, label: string, tier: Tier) {
  await page.waitForTimeout(400);
  const doc = await page.evaluate(() => {
    const e = document.scrollingElement!;
    return {
      sh: e.scrollHeight,
      ih: window.innerHeight,
      sw: e.scrollWidth,
      iw: window.innerWidth,
    };
  });
  if (doc.sh > doc.ih + 1) bad(`${label}: document scrolls vertically (${doc.sh} > ${doc.ih})`);
  if (doc.sw > doc.iw + 1) bad(`${label}: document scrolls horizontally (${doc.sw} > ${doc.iw})`);

  // fixed chrome: scroll the content region to the bottom, nothing else may move
  const header = await rectOf(page, 'app-header');
  const side = await rectOf(page, 'app-sidebar');
  const tabs = await rectOf(page, 'app-tabbar');
  const scrolled = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="app-content"]') as HTMLElement | null;
    if (!el) return false;
    el.scrollTop = el.scrollHeight;
    return el.scrollHeight > el.clientHeight;
  });
  await page.waitForTimeout(150);
  const header2 = await rectOf(page, 'app-header');
  if (header) {
    if (!header2) bad(`${label}: header disappeared after scrolling`);
    else {
      if (Math.abs(header2.top) > 1) bad(`${label}: header moved (top ${header2.top})`);
      if (header.top !== header2.top)
        bad(`${label}: header top changed ${header.top} -> ${header2.top}`);
    }
  }
  if (side) {
    const s2 = await rectOf(page, 'app-sidebar');
    if (!s2 || Math.abs(s2.top - side.top) > 1 || Math.abs(s2.left - side.left) > 1)
      bad(`${label}: sidebar moved after scrolling`);
  }
  if (tabs) {
    const t2 = await rectOf(page, 'app-tabbar');
    if (!t2 || Math.abs(t2.bottom - doc.ih) > 1)
      bad(`${label}: tab bar not at the bottom (${t2?.bottom} vs ${doc.ih})`);
  }
  void scrolled;

  if (tier.w <= 430) {
    const small = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>('input, select, textarea'))
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && (e as HTMLInputElement).type !== 'hidden';
        })
        .map((e) => ({ f: parseFloat(getComputedStyle(e).fontSize), n: e.id || e.tagName }))
        .filter((x) => x.f < 16),
    );
    if (small.length) bad(`${label}: inputs under 16px font: ${JSON.stringify(small)}`);
    const tabBtns = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-testid="app-tabbar"] a, [data-testid="app-tabbar"] button',
        ),
      )
        .map((e) => e.getBoundingClientRect().height)
        .filter((h) => h < 48),
    );
    if (tabBtns.length) bad(`${label}: tab bar targets under 48px: ${tabBtns.join(',')}`);
  }
}

export const expectNoProblems = () =>
  expect(problems, `layout problems:\n${problems.join('\n')}`).toEqual([]);
