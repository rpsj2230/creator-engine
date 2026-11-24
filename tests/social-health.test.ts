import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { connectionNotice, expiryFromGrant, hasEnded, isEndedMessage, isLinkedInReconnectError, isMetaReconnectError, isReconnectError, LINKEDIN_RECONNECT_MESSAGE, META_RECONNECT_MESSAGE, newHealth, parseHealth, reconnectMessage, RECONNECT_MESSAGE, REMOVE_ENDED_AFTER_DAYS, shouldRemove, shouldWarn, WARN_HOURS_BEFORE } from "@/lib/social/health-core";
import { metaAccessState } from "@/lib/social/meta";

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

afterEach(() => vi.unstubAllGlobals());

describe("a LinkedIn sign-in", () => {
  const sixtyDays = expiryFromGrant(60 * 86_400, connected)!;

  it("shows its 60-day end, warns the day before, and ends", () => {
    const health = newHealth(connected, sixtyDays);
    const now = connectionNotice(health, at("2026-12-01T12:00:00Z"), "Asia/Kolkata", "linkedin");
    expect(now.tone).toBe("ok");
    expect(now.text).toContain("LinkedIn ends every sign-in 60 days after it is made");
    expect(connectionNotice(health, at("2027-01-22T12:00:00Z"), null, "linkedin").tone).toBe("soon");
    expect(shouldWarn(health, at("2027-01-22T12:00:00Z"))).toBe(true);
    expect(connectionNotice(health, at("2027-01-24T12:00:00Z"), null, "linkedin")).toEqual({ tone: "ended", text: expect.stringContaining("LinkedIn has ended this sign-in") });
  });

  it("is told apart from other refusals", () => {
    expect(isLinkedInReconnectError(401, "")).toBe(true);
    expect(isLinkedInReconnectError(400, '{"code":"REVOKED_ACCESS_TOKEN"}')).toBe(true);
    expect(isLinkedInReconnectError(429, "Too many requests")).toBe(false);
    expect(isLinkedInReconnectError(500, "")).toBe(false);
  });
});

describe("a Facebook and Instagram connection", () => {
  it("has no end date, so says nothing until Meta withdraws it", () => {
    const health = newHealth(connected, null);
    expect(connectionNotice(health, at("2027-06-01T00:00:00Z"), null, "facebook")).toEqual({ tone: "ok", text: "" });
    const ended = { ...health, state: "ended" as const, endedAt: "2026-12-01T00:00:00Z" };
    expect(connectionNotice(ended, at("2026-12-01T01:00:00Z"), null, "instagram").tone).toBe("ended");
    expect(shouldRemove(ended, at("2026-12-23T00:00:00Z"))).toBe(true);
  });

  it("recognises Meta's words for a token that no longer works", () => {
    expect(isMetaReconnectError("Error validating access token: The user has not authorized application 123.")).toBe(true);
    expect(isMetaReconnectError('{"error":{"message":"x","type":"OAuthException","code":190}}')).toBe(true);
    expect(isMetaReconnectError("Facebook publish failed: (#100) Invalid parameter")).toBe(false);
  });

  it("asks Meta whether the Page token still works", async () => {
    const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status }));
    answer(200, { id: "1" });
    expect(await metaAccessState("T")).toBe("ok");
    answer(400, { error: { message: "Error validating access token: Session has expired", type: "OAuthException", code: 190 } });
    expect(await metaAccessState("T")).toBe("ended");
    answer(500, { error: { message: "An unexpected error has occurred", code: 2 } });
    expect(await metaAccessState("T")).toBe("unknown");
  });
});

describe("the message for an ended sign-in", () => {
  it("names the right service and says what to do", () => {
    expect(reconnectMessage("youtube")).toBe(RECONNECT_MESSAGE);
    expect(reconnectMessage("linkedin")).toBe(LINKEDIN_RECONNECT_MESSAGE);
    expect(reconnectMessage("facebook")).toBe(META_RECONNECT_MESSAGE);
    expect(reconnectMessage("instagram")).toBe(META_RECONNECT_MESSAGE);
    for (const message of [RECONNECT_MESSAGE, LINKEDIN_RECONNECT_MESSAGE, META_RECONNECT_MESSAGE]) {
      expect(message).toContain("Connect again");
      expect(isEndedMessage(message)).toBe(true);
    }
    expect(isEndedMessage("Facebook publish failed: (#100) Invalid parameter")).toBe(false);
  });
});
