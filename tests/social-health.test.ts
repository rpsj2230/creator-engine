import { describe, expect, it } from "vitest";
import { connectionNotice, expiryFromGrant, hasEnded, isReconnectError, newHealth, parseHealth, RECONNECT_MESSAGE, REMOVE_ENDED_AFTER_DAYS, shouldRemove, shouldWarn, WARN_HOURS_BEFORE } from "@/lib/social/health-core";

const connected = new Date("2026-11-24T12:00:00Z");
const ends = "2026-12-01T12:00:00.000Z";
const at = (iso: string) => new Date(iso);

describe("a YouTube sign-in while the Google project is in Testing", () => {
  it("takes the end date Google gives with the sign-in", () => {
    expect(expiryFromGrant(604800, connected)).toBe(ends);
    expect(expiryFromGrant("604800", connected)).toBe(ends);
    // A project in production gives none.
    expect(expiryFromGrant(undefined, connected)).toBeNull();
    expect(expiryFromGrant(0, connected)).toBeNull();
  });

  it("says when it will end, and that the owner is reminded", () => {
    const notice = connectionNotice(newHealth(connected, ends), at("2026-11-25T12:00:00Z"), "Asia/Kolkata");
    expect(notice.tone).toBe("ok");
    expect(notice.text).toContain("Tue, 1 Dec, 5:30 pm IST");
    expect(notice.text).toContain("in 6 days");
  });

  it("asks for a new sign-in the day before, once", () => {
    const health = newHealth(connected, ends);
    expect(shouldWarn(health, at("2026-11-29T12:00:00Z"))).toBe(false);
    expect(shouldWarn(health, at("2026-11-30T06:00:00Z"))).toBe(true);
    expect(connectionNotice(health, at("2026-11-30T06:00:00Z")).tone).toBe("soon");
    expect(shouldWarn({ ...health, warned: true }, at("2026-11-30T06:00:00Z"))).toBe(false);
    expect(WARN_HOURS_BEFORE).toBeGreaterThanOrEqual(24);
  });

  it("knows it has ended, by the date or by Google's refusal", () => {
    const health = newHealth(connected, ends);
    expect(hasEnded(health, at("2026-12-01T11:59:00Z"))).toBe(false);
    expect(hasEnded(health, at("2026-12-01T12:01:00Z"))).toBe(true);
    expect(hasEnded({ ...newHealth(connected, null), state: "ended", endedAt: "2026-11-26T00:00:00Z" }, at("2026-11-26T01:00:00Z"))).toBe(true);
    expect(connectionNotice(health, at("2026-12-02T00:00:00Z")).tone).toBe("ended");
    expect(shouldWarn(health, at("2026-12-02T00:00:00Z"))).toBe(false);
  });

  it("removes what is stored about a sign-in that stayed ended", () => {
    const health = newHealth(connected, ends);
    expect(shouldRemove(health, at("2026-12-10T12:00:00Z"))).toBe(false);
    expect(shouldRemove(health, at("2026-12-23T12:00:00Z"))).toBe(true);
    expect(shouldRemove(newHealth(connected, null), at("2027-06-01T00:00:00Z"))).toBe(false);
    // Well inside the 30 days the privacy policy promises.
    expect(REMOVE_ENDED_AFTER_DAYS).toBeLessThan(30);
  });

  it("has nothing to say for a sign-in with no end date, or one it knows nothing about", () => {
    expect(connectionNotice(null, connected).text).toBe("");
    expect(connectionNotice(newHealth(connected, null), connected).tone).toBe("ok");
  });

  it("recognises Google's ways of saying: sign in again", () => {
    expect(isReconnectError('{"error": "invalid_grant", "error_description": "Token has been expired or revoked."}')).toBe(true);
    expect(isReconnectError("fetch failed")).toBe(false);
    expect(isReconnectError('{"error": "internal_failure"}')).toBe(false);
    expect(RECONNECT_MESSAGE).toContain("Connect again");
  });

  it("reads back only what it wrote", () => {
    expect(parseHealth(null)).toBeNull();
    expect(parseHealth({ state: "ok" })).toBeNull();
    expect(parseHealth({ state: "weird", connectedAt: "2026-11-24T12:00:00Z", refreshExpiresAt: "nonsense", warned: "yes" })).toEqual({ state: "ok", connectedAt: "2026-11-24T12:00:00Z", refreshExpiresAt: null, endedAt: null, warned: false });
  });
});
