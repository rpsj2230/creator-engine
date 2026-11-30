import { describe, expect, it } from "vitest";
import { addDays, AHEAD, courseCalendar, courseTrailerNote, launchConfirmed, nextCourseStep, PREVIEW_EPISODES, type CoursePost } from "@/lib/content/course-launch-core";
import { courseCover, courseLinkLines, courseTrailerOf, courseVisualRule, episodeTitle, nextEpisodes, SERIES, seriesLabel, seriesOf } from "@/lib/content/series";

const course = SERIES.find((s) => s.key === "ai-decoded")!;
const launch = { series: "ai-decoded", start: "2026-12-03" };
const trailerTitle = episodeTitle(course, 0, course.trailer!.topic);
const ep = (n: number) => episodeTitle(course, n, course.ideas[n - 1]);

describe("the course trailer", () => {
  it("is the series' episode 0, titled by what the course teaches", () => {
    expect(trailerTitle).toBe("Learn AI From Zero to Building AI Agents: The Free 30-Episode Course | AI Decoded Trailer");
    expect(trailerTitle.length).toBeLessThanOrEqual(100);
    expect(seriesOf(trailerTitle)).toEqual({ key: "ai-decoded", name: "AI Decoded", episode: 0 });
    expect(courseTrailerOf(trailerTitle)?.key).toBe("ai-decoded");
    expect(courseTrailerOf(ep(1))).toBeNull();
    expect(seriesLabel(trailerTitle)).toBe("AI DECODED · TRAILER");
    expect(courseCover(trailerTitle)).toBe("Zero to AI agents in 30 episodes");
    // The first episode after the trailer is still number 1.
    expect(nextEpisodes([trailerTitle]).get("ai-decoded")).toBe(1);
  });

  it("names every episode, level by level, and works as a short teaser too", () => {
    const note = courseTrailerNote(course);
    for (const e of course.course!) expect(note).toContain(e.short);
    expect(note).toContain("Level 4, Memory and senses");
    expect(note).toContain("first 60 seconds must work on their own");
    expect(note).toContain("every other day");
    expect(note).toContain("Here is the AI agent we will build together: Senses, Memory, Brain, Hands, Loop, Guardrails.");
    expect(note).toContain("no promises of jobs or money");
    for (const e of course.course!) expect(e.short.length).toBeLessThanOrEqual(28);
    expect(courseVisualRule(trailerTitle)).toContain('"flow" board');
  });

  it("links its description to the whole course and the glossary", () => {
    const lines = courseLinkLines(trailerTitle, "https://example.org");
    expect(lines).toContain("https://example.org/learn/ai-decoded");
    expect(lines).toContain("https://example.org/learn/ai-decoded/glossary");
  });
});

describe("the release calendar", () => {
  it("puts the trailer on the launch day and an episode every other day", () => {
    const cal = courseCalendar(course, "2026-12-03");
    expect(cal).toHaveLength(31);
    expect(cal[0]).toMatchObject({ episode: 0, date: "2026-12-03" });
    expect(cal[1]).toMatchObject({ episode: 1, date: "2026-12-05", title: ep(1) });
    expect(cal[30]).toMatchObject({ episode: 30, date: "2027-02-01" });
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("makes the trailer first, then only the first episodes until the owner approves the trailer", () => {
    const today = "2026-11-30";
    expect(nextCourseStep(course, launch, [], today)).toEqual({ kind: "trailer", title: trailerTitle, date: "2026-12-03" });
    const posts: CoursePost[] = [{ title: trailerTitle, status: "ready_for_approval", date: "2026-12-03" }];
    expect(launchConfirmed(posts)).toBe(false);
    expect(nextCourseStep(course, launch, posts, today)).toMatchObject({ kind: "episode", episode: 1, date: "2026-12-05" });
    posts.push({ title: ep(1), status: "ready_for_approval", date: "2026-12-05" });
    expect(nextCourseStep(course, launch, posts, today)).toMatchObject({ episode: 2, date: "2026-12-07" });
    posts.push({ title: ep(2), status: "ready_for_approval", date: "2026-12-07" });
    // Two episodes to review: nothing more before the go-ahead.
    expect(PREVIEW_EPISODES).toBe(2);
    expect(nextCourseStep(course, launch, posts, today)).toBeNull();
    // The trailer approved: the course keeps four episodes ahead.
    posts[0].status = "approved";
    expect(launchConfirmed(posts)).toBe(true);
    expect(nextCourseStep(course, launch, posts, today)).toMatchObject({ episode: 3, date: "2026-12-09" });
    posts.push({ title: ep(3), status: "draft", date: "2026-12-09" }, { title: ep(4), status: "draft", date: "2026-12-11" });
    expect(AHEAD).toBe(4);
    expect(nextCourseStep(course, launch, posts, today)).toBeNull();
    // One goes out: the next is made.
    posts[1].status = "published";
    expect(nextCourseStep(course, launch, posts, today)).toMatchObject({ episode: 5, date: "2026-12-13" });
  });

  it("follows the owner's moved dates and never dates a post in the past", () => {
    const posts: CoursePost[] = [
      { title: trailerTitle, status: "approved", date: "2026-12-03" },
      { title: ep(1), status: "approved", date: "2026-12-10" },
    ];
    // Episode 1 was moved a week later: episode 2 follows two days after it.
    expect(nextCourseStep(course, launch, posts, "2026-11-30")).toMatchObject({ episode: 2, date: "2026-12-12" });
    // A course that fell behind starts again from tomorrow.
    expect(nextCourseStep(course, launch, posts, "2026-12-20")).toMatchObject({ episode: 2, date: "2026-12-21" });
    // A launch day already passed: the trailer goes on today.
    expect(nextCourseStep(course, { ...launch, start: "2026-11-01" }, [], "2026-11-30")).toMatchObject({ kind: "trailer", date: "2026-11-30" });
  });
});

describe("preparing the whole course at once (the owner's request)", () => {
  it("plans every remaining episode in turn, ignoring the review limits", () => {
    const posts: CoursePost[] = [
      { title: trailerTitle, status: "ready_for_approval", date: "2026-12-03" },
      { title: ep(1), status: "ready_for_approval", date: "2026-12-13" },
      { title: ep(2), status: "ready_for_approval", date: "2026-12-15" },
    ];
    // Normally nothing more before the trailer is approved.
    expect(nextCourseStep(course, launch, posts, "2026-11-30")).toBeNull();
    expect(nextCourseStep(course, launch, posts, "2026-11-30", { all: true })).toMatchObject({ episode: 3, date: "2026-12-17" });
    let all = [...posts];
    for (let n = 3; n <= 30; n++) {
      const step = nextCourseStep(course, launch, all, "2026-11-30", { all: true })!;
      expect(step).toMatchObject({ episode: n });
      all = [...all, { title: step.title, status: "draft", date: step.date }];
    }
    expect(all[all.length - 1].date).toBe("2027-02-09");
    expect(nextCourseStep(course, launch, all, "2026-11-30", { all: true })).toBeNull();
  });
});
