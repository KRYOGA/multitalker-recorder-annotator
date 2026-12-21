import { describe, expect, it } from "vitest";
import { generateRecordingIcs } from "../ics";
import { jstDateTimeToUtc } from "../jst";

describe("generateRecordingIcs", () => {
  it("builds a valid RFC 5545 REQUEST event with CRLF line endings, UTC timestamps, and VALARM", () => {
    const ics = generateRecordingIcs({
      recordingId: "rec_123",
      title: "Session A; Part 1, Test",
      teamName: "Team A",
      startAt: jstDateTimeToUtc("2026-12-15", "10:00"),
      endAt: jstDateTimeToUtc("2026-12-15", "10:15"),
      beforeBufferMinutes: 0,
      afterBufferMinutes: 15,
      location: "Studio 1, Room B",
      notes: "Line1\nLine2",
      sequence: 1,
      method: "REQUEST",
      organizerEmail: "admin@example.com",
      attendees: [{ name: "Alice", email: "alice@example.com" }],
      now: new Date("2026-12-11T14:00:00.000Z"),
    });

    expect(ics.includes("\r\n")).toBe(true);
    expect(ics).toContain("METHOD:REQUEST");
    expect(ics).toContain("STATUS:CONFIRMED");
    expect(ics).toContain("UID:recording-rec_123@schedule-manager");
    expect(ics).toContain("SEQUENCE:1");
    // 2026-12-15 10:00 JST = 2026-12-15 01:00 UTC
    expect(ics).toContain("DTSTART:20261215T010000Z");
    expect(ics).toContain("DTEND:20261215T011500Z");
    expect(ics).toContain("SUMMARY:[Team A] Session A\\; Part 1\\, Test");
    expect(ics).toContain("LOCATION:Studio 1\\, Room B");
    expect(ics).toContain("BEGIN:VALARM");
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(
      "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=Alice:mailto:alice@example.com",
    );
  });

  it("builds a CANCEL event with STATUS:CANCELLED and no VALARM", () => {
    const ics = generateRecordingIcs({
      recordingId: "rec_123",
      title: "Session A",
      startAt: jstDateTimeToUtc("2026-12-15", "10:00"),
      endAt: jstDateTimeToUtc("2026-12-15", "10:15"),
      beforeBufferMinutes: 0,
      afterBufferMinutes: 15,
      sequence: 2,
      method: "CANCEL",
      now: new Date("2026-12-11T14:00:00.000Z"),
    });

    expect(ics).toContain("METHOD:CANCEL");
    expect(ics).toContain("STATUS:CANCELLED");
    expect(ics).toContain("SEQUENCE:2");
    expect(ics).not.toContain("BEGIN:VALARM");
  });
});
