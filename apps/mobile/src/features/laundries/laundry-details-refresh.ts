import type { LaundryDetails } from "./laundry.types";

export const LAUNDRY_REFRESH_INTERVAL_MS = 5_000;
type Schedule = (callback: () => void, delay: number) => () => void;
interface Options {
  fetchDetails: () => Promise<LaundryDetails>;
  onDetails: (details: LaundryDetails) => void;
  onError: (message: string) => void;
  onRefreshing: (refreshing: boolean) => void;
}
const scheduleTimeout: Schedule = (callback, delay) => {
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
};

/** One instance per focused laundry. Ignore responses after pause or disposal. */
export function createLaundryDetailsRefresh(
  options: Options,
  schedule: Schedule = scheduleTimeout,
) {
  let active = false;
  let stopped = false;
  let revision = 0;
  let pending: Promise<void> | null = null;
  let cancelTimer: (() => void) | null = null;
  let refreshOnCompletion = false;

  function refresh(showSpinner = true): Promise<void> {
    if (!active || stopped) return Promise.resolve();
    if (pending) return pending;
    cancelTimer?.();
    cancelTimer = null;
    if (showSpinner) options.onRefreshing(true);
    const expected = revision;
    const isCurrent = () => active && !stopped && revision === expected;
    pending = Promise.resolve()
      .then(options.fetchDetails)
      .then((details) => {
        if (!isCurrent()) return;
        options.onDetails(details);
        options.onError("");
      })
      .catch((cause: unknown) => {
        if (isCurrent())
          options.onError(
            cause instanceof Error
              ? cause.message
              : "No pudimos consultar tu lavandería.",
          );
      })
      .finally(() => {
        pending = null;
        if (!active || stopped) return;
        if (refreshOnCompletion) {
          refreshOnCompletion = false;
          void refresh();
        } else {
          options.onRefreshing(false);
          cancelTimer = schedule(() => {
            cancelTimer = null;
            void refresh(false);
          }, LAUNDRY_REFRESH_INTERVAL_MS);
        }
      });
    return pending;
  }
  function pause() {
    active = false;
    ++revision;
    refreshOnCompletion = false;
    cancelTimer?.();
    cancelTimer = null;
  }
  return {
    refresh,
    resume() {
      if (stopped || active) return;
      active = true;
      if (pending) refreshOnCompletion = true;
      else void refresh();
    },
    pause,
    stop() {
      stopped = true;
      pause();
    },
  };
}
