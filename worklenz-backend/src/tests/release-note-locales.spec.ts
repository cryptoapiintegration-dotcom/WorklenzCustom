import {
  DEFAULT_RELEASE_NOTE_LOCALE,
  RELEASE_NOTE_LOCALES,
  normalizeReleaseNoteLocale,
} from "../shared/release-note-locales";

describe("release note locales", () => {
  it("includes Russian next to the other supported locales", () => {
    expect(RELEASE_NOTE_LOCALES).toContain("ru");
    expect(RELEASE_NOTE_LOCALES).toContain("it");
    expect(DEFAULT_RELEASE_NOTE_LOCALE).toBe("en");
  });

  it.each(["ru", "RU", "ru-RU", "ru_RU", " ru "])("normalizes %p to ru", value => {
    expect(normalizeReleaseNoteLocale(value)).toBe("ru");
  });

  it("keeps the existing special cases", () => {
    expect(normalizeReleaseNoteLocale("zh-CN")).toBe("zh_cn");
    expect(normalizeReleaseNoteLocale("sq")).toBe("alb");
    expect(normalizeReleaseNoteLocale("it-IT")).toBe("it");
  });

  it("rejects unsupported values", () => {
    expect(normalizeReleaseNoteLocale("xx")).toBeNull();
    expect(normalizeReleaseNoteLocale(42)).toBeNull();
  });
});
