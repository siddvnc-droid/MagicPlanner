"use client";

import { CheckIcon, PageIcon, PenIcon, SearchIcon, SparkleIcon } from "./icons";

export type FeedItem =
  | { kind: "status"; id: string; message: string }
  | { kind: "search"; id: string; query: string; results?: { title: string; url: string }[] }
  | { kind: "fetch"; id: string; url: string; ok?: boolean; title?: string };

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    const full = u.hostname.replace(/^www\./, "") + path;
    return full.length > 64 ? full.slice(0, 61) + "…" : full;
  } catch {
    return url;
  }
}

function formatElapsed(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function ResearchFeed({
  prompt,
  items,
  drafting,
  elapsed,
  onCancel,
}: {
  prompt: string;
  items: FeedItem[];
  drafting: boolean;
  elapsed: number;
  onCancel: () => void;
}) {
  const searches = items.filter((i) => i.kind === "search").length;
  const reads = items.filter((i) => i.kind === "fetch").length;
  const headline = drafting
    ? "Writing your plan"
    : searches + reads === 0
      ? "Getting started"
      : "Researching";

  return (
    <section className="research card" aria-live="polite" aria-busy="true">
      <div className="research-head">
        <div className="orb" aria-hidden="true">
          <SparkleIcon width={22} height={22} />
        </div>
        <div className="research-title">
          <p className="eyebrow">Planning</p>
          <h2 className="research-prompt">{prompt}</h2>
        </div>
      </div>

      <div className="research-meta">
        <span className="research-phase">
          {headline}
          <span className="dots" aria-hidden="true">
            <span>.</span>
            <span>.</span>
            <span>.</span>
          </span>
        </span>
        <span className="research-stats">
          {searches > 0 && `${searches} search${searches === 1 ? "" : "es"}`}
          {searches > 0 && reads > 0 && " · "}
          {reads > 0 && `${reads} page${reads === 1 ? "" : "s"} read`}
          {(searches > 0 || reads > 0) && " · "}
          {formatElapsed(elapsed)}
        </span>
      </div>

      <ol className="feed">
        {items.map((item) => (
          <li key={item.id} className={`feed-item feed-${item.kind}`}>
            {item.kind === "search" && (
              <>
                <span className="feed-icon">
                  <SearchIcon />
                </span>
                <div className="feed-body">
                  <span>
                    Searched <q>{item.query}</q>
                  </span>
                  {item.results && item.results.length > 0 && (
                    <span className="chips">
                      {[...new Set(item.results.map((r) => hostname(r.url)))].slice(0, 4).map((host) => (
                        <span key={host} className="chip">
                          {host}
                        </span>
                      ))}
                    </span>
                  )}
                </div>
              </>
            )}
            {item.kind === "fetch" && (
              <>
                <span className="feed-icon">
                  <PageIcon />
                </span>
                <div className="feed-body">
                  <span>
                    {item.ok === false ? "Couldn't open " : "Read "}
                    {item.title ? (
                      <strong>{item.title}</strong>
                    ) : (
                      <span className="mono">{shortUrl(item.url)}</span>
                    )}
                  </span>
                </div>
                {item.ok && (
                  <span className="feed-done" aria-label="done">
                    <CheckIcon width={14} height={14} />
                  </span>
                )}
              </>
            )}
            {item.kind === "status" && (
              <>
                <span className="feed-icon">
                  <SparkleIcon width={14} height={14} />
                </span>
                <div className="feed-body muted">{item.message}</div>
              </>
            )}
          </li>
        ))}
        {drafting && (
          <li className="feed-item feed-drafting">
            <span className="feed-icon">
              <PenIcon />
            </span>
            <div className="feed-body">Putting your plan together…</div>
          </li>
        )}
      </ol>

      <div className="research-foot">
        <span className="muted">Thorough research takes a minute or two. Worth it.</span>
        <button type="button" className="btn btn-text" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}
