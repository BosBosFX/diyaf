/** Back-office order (ARCHITECTURE decision 33): sortOrder, then id (UUIDv7 = creation order). */
export function bySortOrder<T extends { sortOrder: number; id: string }>(a: T, b: T): number {
  return a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}
