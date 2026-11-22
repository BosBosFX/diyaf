/** Class strings shared by FormLayout (the page) and StickyActionBar (the bar row), so they can't drift. */
export type FormLayoutKind = 'form' | 'form-with-aside' | 'full';

export const FORM_COLUMN = 'w-full min-w-0 max-w-3xl';
export const ASIDE_GRID = 'xl:grid-cols-[minmax(0,48rem)_20rem]';
export const FULL_COLUMN = 'w-full min-w-0';
