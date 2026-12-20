import { useEffect, useRef, type MouseEvent } from "react";

function report(action: "empty" | "results" | "open" | "recovered") {
  void fetch("/api/catalog/events", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action }),
    keepalive: true, referrerPolicy: "no-referrer",
  }).catch(() => {});
}

/** One event per settled search. A recovery is the first briefing opened after an empty result on this page. */
export function useCatalogEvents(query: string, count: number) {
  const afterEmpty = useRef(false);
  const last = useRef("");
  function record() {
    const value = query.trim();
    if (!value) {
      last.current = "";
      return;
    }
    const key = JSON.stringify([value, count]);
    if (last.current === key) return;
    last.current = key;
    if (!count) afterEmpty.current = true;
    report(count ? "results" : "empty");
  }
  useEffect(() => {
    const timer = setTimeout(record, 600);
    return () => clearTimeout(timer);
  }, [query, count]);

  return (event: MouseEvent) => {
    if (!(event.target instanceof Element) || !event.target.closest('article a[href^="/scenarios/"]')) return;
    record();
    if (afterEmpty.current) report("recovered");
    else if (query.trim()) report("open");
    afterEmpty.current = false;
  };
}
