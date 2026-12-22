// Plays a take: steps arrive from a recording all at once or from the live
// model one by one, and are revealed at a pace people can follow.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { replay, type RecordedTake, type Take, type TakeSettings } from "../shared/take";
import { REFUSALS, ServerRefused, writeTake, type Place } from "./model/live";

const TOKEN_MS = 28;

/** The steps received so far. The arrays grow in place while a live take is
 * being written; `shown` in the hook says how much of them is on screen. */
interface Feed extends Take {
  source: "recorded" | Place;
  startedAt: number;
  tokensPerSecond: number;
}

const received = (feed: Feed) => Math.max(feed.marked.length, feed.plain.length);
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useTake(recordedId: string) {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [shown, setShown] = useState(0);
  const [arriving, setArriving] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const current = useRef(new AbortController());

  const start = useCallback(() => {
    current.current.abort();
    current.current = new AbortController();
    setError("");
    setWaiting(false);
    setArriving(false);
    return current.current.signal;
  }, []);

  const show = useCallback((next: Feed) => {
    setFeed(next);
    setShown(0);
    setSkipping(reducedMotion());
  }, []);

  const playRecorded = useCallback(async (id: string) => {
    const signal = start();
    try {
      const response = await fetch(`/recorded/${id}.json`, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const take = replay((await response.json()) as RecordedTake);
      if (!signal.aborted) show({ ...take, source: "recorded", startedAt: 0, tokensPerSecond: 0 });
    } catch {
      if (!signal.aborted) setError("The recorded run could not be loaded. Check your connection and try again.");
    }
  }, [start, show]);

  const writeLive = useCallback(async (settings: TakeSettings, place: Place) => {
    const signal = start();
    const live: Feed = { settings, marked: [], plain: [], source: place, startedAt: 0, tokensPerSecond: 0 };
    setWaiting(true);
    try {
      await writeTake(place, settings, (run, step) => {
        const count = live[run].push(step);
        if (live.startedAt === 0) {
          live.startedAt = performance.now();
          setWaiting(false);
          setArriving(true);
          show(live);
        } else if (count > 1) {
          live.tokensPerSecond = (live.marked.length + live.plain.length - 1) / ((performance.now() - live.startedAt) / 1000);
        }
      }, signal);
    } catch (failure) {
      if (!signal.aborted) setError(`${failure instanceof ServerRefused ? REFUSALS[failure.reason] : "The model stopped before it finished."} The recorded runs still work.`);
    } finally {
      if (!signal.aborted) {
        setWaiting(false);
        setArriving(false);
      }
    }
  }, [start, show]);

  useEffect(() => {
    void playRecorded(recordedId);
    return () => current.current.abort();
  }, [recordedId, playRecorded]);

  const playing = feed !== null && (arriving || shown < received(feed));
  useEffect(() => {
    if (!feed || !playing) return;
    const timer = setInterval(() => setShown((n) => Math.min(received(feed), skipping ? Infinity : n + 1)), TOKEN_MS);
    return () => clearInterval(timer);
  }, [feed, playing, skipping]);

  return {
    feed, shown, playing, waiting, error, playRecorded, writeLive,
    skip: () => setSkipping(true),
    again: () => feed && show(feed)
  };
}
