import { describe, expect, it } from "vitest";
import { ATTEMPT_LOST_MS, ATTEMPT_SHOWN_MS, attemptNotice, parseAttempt } from "@/lib/social/attempts-core";

const at = "2026-11-24T17:00:00.000Z";
const when = (iso: string) => iso.slice(11, 16);
const after = (ms: number) => new Date(Date.parse(at) + ms);

describe("the latest attempt to connect a service", () => {
  it("says so when Facebook never sent the owner back", () => {
    const attempt = { kind: "meta" as const, at, state: "started" as const, message: "" };
    // Still within the time a sign-in takes: nothing to say yet.
    expect(attemptNotice(attempt, false, after(60_000), when)).toBeNull();
    const lost = attemptNotice(attempt, false, after(ATTEMPT_LOST_MS + 1000), when);
    expect(lost?.tone).toBe("lost");
    expect(lost?.text).toContain("You started connecting at 17:00, but Facebook never sent you back to this app");
    expect(lost?.text).toContain("Invalid Scopes");
    expect(lost?.text).toContain("URL blocked");
  });

  it("repeats the service's own words when it refused", () => {
    const attempt = { kind: "meta" as const, at, state: "failed" as const, message: "Could not connect: No Facebook Page is available on this account." };
    expect(attemptNotice(attempt, false, after(5000), when)).toEqual({ tone: "failed", text: "Your last attempt to connect (17:00) came back from Facebook with this: Could not connect: No Facebook Page is available on this account." });
  });

  it("says nothing once connected, after a success, or a day later", () => {
    const failed = { kind: "linkedin" as const, at, state: "failed" as const, message: "x" };
    expect(attemptNotice(failed, true, after(5000), when)).toBeNull();
    expect(attemptNotice({ ...failed, state: "connected" }, false, after(5000), when)).toBeNull();
    expect(attemptNotice(failed, false, after(ATTEMPT_SHOWN_MS + 1000), when)).toBeNull();
    expect(attemptNotice(undefined, false, after(0), when)).toBeNull();
  });

  it("reads only well-formed records", () => {
    expect(parseAttempt({ kind: "instagram", at, state: "failed", message: "m" })).toEqual({ kind: "instagram", at, state: "failed", message: "m" });
    expect(parseAttempt({ kind: "tiktok", at })).toBeNull();
    expect(parseAttempt({ kind: "meta", at: "never" })).toBeNull();
    expect(parseAttempt({ kind: "meta", at })?.state).toBe("started");
  });
});
