'use client';

import { useEffect, useRef } from 'react';

import type { createSupabaseBrowser } from '@/lib/db/client';

/**
 * Live pings (spec 0011-18 R-9, AC-10, X-4). One private channel per tab, `notices:<own id>`, which only that user can
 * join (RLS on `realtime.messages`). A ping carries nothing; `onPing` asks the server for the truth. The id comes from
 * the server's session read, passed down as a prop. `realtime.setAuth()` with no argument reads the cookie session
 * inside supabase-js. If Realtime cannot connect, nothing is shown: the count stays right on each navigation.
 */

export const PING_DEBOUNCE_MS = 500;
/** Security review: a refused join (no policy, a bad token) stops retrying after this many errors. */
export const MAX_JOIN_ERRORS = 3;

export function useNoticePings(userId: string, onPing: () => void): void {
  const latest = useRef(onPing);
  useEffect(() => {
    latest.current = onPing;
  }, [onPing]);

  useEffect(() => {
    // The browser client (supabase-js with Realtime) loads only when a signed in header mounts the bell, as its own
    // chunk, so signed out pages such as the landing page never download it (page speed, 2026-12-20).
    let supabase: ReturnType<typeof createSupabaseBrowser> | undefined;
    let channel: ReturnType<ReturnType<typeof createSupabaseBrowser>['channel']> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    let errors = 0;

    void (async () => {
      try {
        const { createSupabaseBrowser: create } = await import('@/lib/db/client');
        if (closed) return;
        const client = create();
        supabase = client;
        const joined = client
          .channel(`notices:${userId}`, { config: { private: true } })
          .on('broadcast', { event: 'notice' }, () => {
            clearTimeout(timer);
            timer = setTimeout(() => latest.current(), PING_DEBOUNCE_MS);
          });
        channel = joined;
        await client.realtime.setAuth();
        if (closed) return;
        joined.subscribe((status) => {
          if (status !== 'CHANNEL_ERROR') return;
          errors += 1;
          // Each retry runs the policy in Postgres: give up quietly, the count still refreshes on navigation.
          if (errors >= MAX_JOIN_ERRORS) void client.removeChannel(joined);
        });
      } catch {
        // Realtime is a nicety here (AC-10): the page still works without it.
      }
    })();

    return () => {
      closed = true;
      clearTimeout(timer);
      if (supabase && channel) void supabase.removeChannel(channel);
    };
  }, [userId]);
}
