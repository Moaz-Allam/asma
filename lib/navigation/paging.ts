/**
 * R21 F9, R25 F3 (spec 0011-21): a `?page=` past the last page of an admin list. The list functions answer an empty
 * page there, which read as "nothing here" while the count said otherwise; the page sends such a link to the last
 * page instead. Pure, so the rule is tested on its own.
 */

/** The last page of `total` rows, `size` a page; 1 for an empty list. */
export function lastPage(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

/** The page to send a past the end link to, or null when `page` is within the list. */
export function pastLastPage(page: number, total: number, size: number): number | null {
  const last = lastPage(total, size);
  return page > last ? last : null;
}
