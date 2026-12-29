"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

const IDLE_TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes
const REFRESH_INTERVAL_MS = 60 * 1000; // Refresh token every 60s when active
const CHECK_INTERVAL_MS = 5 * 1000; // Check inactivity every 5s

export function SessionTimeoutGuard() {
  const lastActivityRef = useRef<number>(Date.now());
  const lastRefreshRef = useRef<number>(Date.now());
  const isLoggingOutRef = useRef<boolean>(false);

  useEffect(() => {
    const triggerTimeoutLogout = async () => {
      if (isLoggingOutRef.current) return;
      isLoggingOutRef.current = true;

      try {
        await fetch("/api/auth/logout", { method: "POST" });
      } catch {
        // Ignore network errors during logout
      }

      toast.error("Session timed out after 3 minutes of inactivity.");
      window.location.href = "/login?reason=timeout";
    };

    const recordActivity = () => {
      if (isLoggingOutRef.current) return;
      const now = Date.now();
      if (now - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        triggerTimeoutLogout();
        return;
      }
      lastActivityRef.current = now;
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        const now = Date.now();
        if (now - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
          triggerTimeoutLogout();
        }
      }
    };

    const events: Array<keyof WindowEventMap> = [
      "mousedown",
      "keydown",
      "touchstart",
      "scroll",
      "click",
    ];

    events.forEach((event) => {
      window.addEventListener(event, recordActivity, { passive: true });
    });
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const interval = setInterval(async () => {
      if (isLoggingOutRef.current) return;
      const now = Date.now();

      // 1. Check if idle for >= 3 minutes
      if (now - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        await triggerTimeoutLogout();
        return;
      }

      // 2. If active since last refresh and >= 60s elapsed, extend sliding session
      if (
        lastActivityRef.current > lastRefreshRef.current &&
        now - lastRefreshRef.current >= REFRESH_INTERVAL_MS
      ) {
        try {
          const res = await fetch("/api/auth/refresh", { method: "POST" });
          if (res.status === 401) {
            await triggerTimeoutLogout();
            return;
          }
          if (res.ok) {
            lastRefreshRef.current = Date.now();
          }
        } catch {
          // Ignore transient network errors
        }
      }
    }, CHECK_INTERVAL_MS);

    return () => {
      clearInterval(interval);
      events.forEach((event) => {
        window.removeEventListener(event, recordActivity);
      });
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  return null;
}
