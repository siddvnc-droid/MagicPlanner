"use client";

import type { ReactNode } from "react";
import { buildIcs, googleCalendarUrl, type ResolvedEvent } from "@/lib/calendar";
import { CalendarIcon, DownloadIcon } from "./icons";

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "magic-plan"
  );
}

export function downloadIcs(events: ResolvedEvent[], name: string) {
  const blob = new Blob([buildIcs(events)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug(name)}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * "Add to Google Calendar" plus an .ics download for Apple Calendar and
 * Outlook. Children go between the two, so a booking link sits second.
 */
export function CalendarActions({
  resolved,
  children,
}: {
  resolved: ResolvedEvent;
  children?: ReactNode;
}) {
  return (
    <>
      <a
        className="btn btn-calendar"
        href={googleCalendarUrl(resolved)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <CalendarIcon /> Add to Google Calendar
      </a>
      {children}
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => downloadIcs([resolved], resolved.event.title)}
        title="Download an .ics file for Apple Calendar or Outlook"
      >
        <DownloadIcon /> Apple / Outlook
      </button>
    </>
  );
}
