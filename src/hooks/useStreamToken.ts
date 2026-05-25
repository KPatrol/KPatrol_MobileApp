'use client';

import { useEffect, useRef, useState } from 'react';
import { robotsApi } from '@/lib/api';

// Refresh tokens this many seconds before they expire to absorb network jitter
// and clock skew between PWA + Pi. Pi auth_guard uses ~5s leeway, so 10s here is
// comfortable headroom.
const REFRESH_BUFFER_SECONDS = 10;

// Minimum refresh interval — guards against a backend mis-config returning a
// dangerously short TTL that would hammer the API.
const MIN_REFRESH_INTERVAL_MS = 5_000;

export interface UseStreamTokenResult {
  token: string | null;
  isLoading: boolean;
  error: Error | null;
  refresh: () => Promise<void>;
}

/**
 * Fetches and auto-refreshes a short-lived MJPEG stream JWT for the given robot.
 * Pass `null`/`undefined` when no robot is selected — the hook returns
 * `{ token: null, ... }` and does not call the API.
 */
export function useStreamToken(robotId: string | null | undefined): UseStreamTokenResult {
  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  // Track latest robotId in a ref so the refresh closure stays stable but still
  // sees the current value when fired by setTimeout.
  const robotIdRef = useRef<string | null | undefined>(robotId);
  robotIdRef.current = robotId;

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;

    const clearTimer = () => {
      if (refreshTimerRef.current) {
        clearTimeout(refreshTimerRef.current);
        refreshTimerRef.current = null;
      }
    };

    const fetchToken = async () => {
      const currentRobot = robotIdRef.current;
      if (!currentRobot) {
        setToken(null);
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      try {
        const result = await robotsApi.getStreamToken(currentRobot);
        if (cancelledRef.current) return;
        if (!result) {
          setToken(null);
          setError(new Error('Failed to fetch stream token'));
          return;
        }
        setToken(result.token);
        setError(null);

        const refreshInMs = Math.max(
          (result.expiresIn - REFRESH_BUFFER_SECONDS) * 1000,
          MIN_REFRESH_INTERVAL_MS,
        );
        clearTimer();
        refreshTimerRef.current = setTimeout(() => {
          void fetchToken();
        }, refreshInMs);
      } catch (err) {
        if (cancelledRef.current) return;
        setError(err instanceof Error ? err : new Error(String(err)));
        setToken(null);
      } finally {
        if (!cancelledRef.current) setIsLoading(false);
      }
    };

    if (robotId) {
      void fetchToken();
    } else {
      setToken(null);
      setError(null);
      setIsLoading(false);
    }

    return () => {
      cancelledRef.current = true;
      clearTimer();
    };
  }, [robotId]);

  const refresh = async () => {
    const currentRobot = robotIdRef.current;
    if (!currentRobot) return;
    try {
      setIsLoading(true);
      const result = await robotsApi.getStreamToken(currentRobot);
      if (cancelledRef.current) return;
      if (result) {
        setToken(result.token);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err : new Error(String(err)));
    } finally {
      setIsLoading(false);
    }
  };

  return { token, isLoading, error, refresh };
}
