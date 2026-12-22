import { useLayoutEffect, useRef, useState } from "preact/hooks";

/** The live width of an element, so charts can draw at real pixel size and
 * keep their text readable on phones. */
export function useWidth(initial: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const sync = () => setWidth(element.clientWidth);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}
