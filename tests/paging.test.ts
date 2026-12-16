import { describe, expect, it } from 'vitest';

import { lastPage, pastLastPage } from '@/lib/navigation/paging';

describe('a page past the last (R21 F9, R25 F3)', () => {
  it('counts the last page', () => {
    expect(lastPage(0, 20)).toBe(1);
    expect(lastPage(20, 20)).toBe(1);
    expect(lastPage(21, 20)).toBe(2);
  });

  it('sends a link past the end to the last page, and leaves the rest alone', () => {
    expect(pastLastPage(1, 0, 20)).toBeNull();
    expect(pastLastPage(2, 0, 20)).toBe(1);
    expect(pastLastPage(99, 41, 20)).toBe(3);
    expect(pastLastPage(3, 41, 20)).toBeNull();
  });
});
