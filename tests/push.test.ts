import { describe, expect, it } from "vitest";
import { activeSubscriptions, parseSubscription, pushPayload } from "@/lib/push-core";

const sub = (endpoint: string) => ({ endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } });

describe("push subscriptions and messages", () => {
  it("accepts only an https push address with its keys", () => {
    expect(parseSubscription(sub("https://fcm.googleapis.com/fcm/send/abc123"))).not.toBeNull();
    expect(parseSubscription(sub("http://insecure.example/x"))).toBeNull();
    expect(parseSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: {} })).toBeNull();
  });

  it("keeps the newest record per device and drops removed ones", () => {
    const rows = [
      { details: { endpoint: "https://push.example/one", removed: true } },
      { details: sub("https://push.example/two") },
      { details: sub("https://push.example/one") },
    ];
    expect(activeSubscriptions(rows).map((s) => s.endpoint)).toEqual(["https://push.example/two"]);
  });

  it("sends one alert as it is, several as a summary, with the icon number", () => {
    expect(pushPayload([{ title: "Could not publish to YouTube", body: "Token expired", link: "/publish" }], 3)).toEqual({ title: "Could not publish to YouTube", body: "Token expired", url: "/publish", count: 3 });
    const many = pushPayload([{ title: "A", body: null, link: null }, { title: "B", body: null, link: null }], 2);
    expect(many.title).toBe("2 new alerts");
    expect(many.url).toBe("/notifications");
  });
});
