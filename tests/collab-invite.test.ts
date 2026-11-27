import { describe, expect, it } from "vitest";
import { greetingName, groupInvites, inviteMessage, parseInviteLinks, whatsappHref } from "@/lib/social/collab-invite-core";

describe("YouTube collab invites by WhatsApp", () => {
  it("reads the pasted invite links, cleaned and without repeats", () => {
    const r = parseInviteLinks("Invite: https://www.youtube.com/collab/invite?c=abc123. and https://www.youtube.com/collab/invite?c=abc123");
    expect(r.problem).toBeNull();
    expect(r.links).toEqual(["https://www.youtube.com/collab/invite?c=abc123"]);
  });

  it("refuses the video's Studio page or its own link", () => {
    expect(parseInviteLinks("https://studio.youtube.com/video/AbC123xyz/edit").problem).toMatch(/Studio/);
    expect(parseInviteLinks("https://www.youtube.com/watch?v=AbC123xyz").problem).toMatch(/own link/);
    expect(parseInviteLinks("https://youtu.be/AbC123xyz").problem).toMatch(/own link/);
    expect(parseInviteLinks("https://www.youtube.com/shorts/AbC123xyz").problem).toMatch(/own link/);
    expect(parseInviteLinks("no link here").problem).toMatch(/Paste/);
  });

  it("keeps at most five links", () => {
    const text = Array.from({ length: 7 }, (_, i) => `https://www.youtube.com/i/${i}`).join(" ");
    expect(parseInviteLinks(text).links).toHaveLength(5);
  });

  it("greets the collaborator by name, without handles", () => {
    expect(greetingName("Ragini (@raginivlogs)")).toBe("Ragini");
    expect(greetingName("@raginivlogs")).toBe("there");
    expect(greetingName("Ragini (@r) and Asha (@a)")).toBe("Ragini and Asha");
  });

  it("groups invites per collaborator and skips videos without a link", () => {
    const groups = groupInvites([
      { videoId: "v1", title: "A", hook: "", who: "Ragini (@r)", links: ["https://x/1"] },
      { videoId: "v2", title: "B", hook: "", who: "Ragini (@r)", links: [] },
      { videoId: "v3", title: "C", hook: "", who: "Asha (@a)", links: ["https://x/3"] },
      { videoId: "v4", title: "D", hook: "", who: "Ragini (@r)", links: ["https://x/4"] },
    ]);
    expect(groups.map((g) => [g.who, g.items.map((i) => i.videoId)])).toEqual([
      ["Ragini (@r)", ["v1", "v4"]],
      ["Asha (@a)", ["v3"]],
    ]);
  });

  it("writes one message with each title, hook and link", () => {
    const message = inviteMessage("Ragini (@r)", [
      { videoId: "v1", title: "Flying home with gold?", hook: "Carrying gold to India? Read this first.", who: "", links: ["https://x/1"] },
      { videoId: "v2", title: "CPF for NRIs", hook: "CPF for NRIs", who: "", links: ["https://x/2", "https://x/2b"] },
    ]);
    expect(message).toContain("Hi Ragini, here are YouTube collab invites for 2 videos.");
    expect(message).toContain('1. Flying home with gold?\n"Carrying gold to India? Read this first."\nhttps://x/1');
    // A hook the same as the title is not repeated.
    expect(message).toContain("2. CPF for NRIs\nhttps://x/2\nhttps://x/2b");
    expect(message.endsWith("Thank you!")).toBe(true);
  });

  it("writes a single invite without numbers", () => {
    const message = inviteMessage("Ragini", [{ videoId: "v1", title: "Gold", hook: "", who: "", links: ["https://x/1"] }]);
    expect(message).toContain("here is a YouTube collab invite. Please open it");
    expect(message).toContain("\nGold\nhttps://x/1\n");
  });

  it("opens WhatsApp with the message filled in", () => {
    expect(whatsappHref("Hi & bye")).toBe("https://wa.me/?text=Hi%20%26%20bye");
  });
});
