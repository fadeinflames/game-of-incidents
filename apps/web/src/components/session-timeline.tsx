import type { SessionTimelineEntry } from "@/lib/session-timeline";

function relativeTime(totalSeconds: number) {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `+${hours ? `${hours}:` : ""}${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

export function SessionTimeline({ events }: { events: SessionTimelineEntry[] }) {
  if (!events.length) return null;
  return (
    <section className="mt-4 border-t border-[var(--border)] pt-3" aria-label="Хронология сессии" data-testid="session-timeline">
      <h2 className="mb-2 text-sm font-semibold">Хронология</h2>
      <ol className="flex flex-col gap-1.5 text-xs">
        {events.map((event, index) => (
          <li key={`${event.kind}-${index}`} className="flex gap-3">
            <time className="shrink-0 font-mono tabular-nums" style={{ color: "var(--muted)" }}>
              {relativeTime(event.offsetSeconds)}
            </time>
            <span>{event.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
