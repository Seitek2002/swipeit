import { describe, expect, it } from "vitest";

import { ROUTES, rendersBeforeReady, requiresProfile } from "@/shared/config";

import { isWaitingForProfile, shouldCreateProfile } from "./profile-gate";

const base = {
  expired: false,
  mounted: true,
  needsProfile: true,
  ready: true,
  userId: null,
};

describe("второй профиль не создаётся (T29)", () => {
  it("до запуска вкладки профиль не создаётся, даже если сессия пуста", () => {
    expect(shouldCreateProfile({ ...base, ready: false })).toBe(false);
    expect(isWaitingForProfile({ ...base, ready: false })).toBe(true);
  });

  it("до гидратации — тоже", () => {
    expect(shouldCreateProfile({ ...base, mounted: false })).toBe(false);
  });

  it("сессия прочитана и профиль есть — не создаётся", () => {
    expect(shouldCreateProfile({ ...base, userId: "u_1" })).toBe(false);
    expect(isWaitingForProfile({ ...base, userId: "u_1" })).toBe(false);
  });

  it("«Сессия закончилась» (remote) — спрашиваем, а не создаём", () => {
    expect(shouldCreateProfile({ ...base, expired: true })).toBe(false);
  });

  it("гостевой экран профиль не создаёт и не ждёт", () => {
    const guest = { ...base, needsProfile: false };
    expect(shouldCreateProfile(guest)).toBe(false);
    expect(isWaitingForProfile({ ...guest, ready: false })).toBe(false);
  });

  it("запущенная вкладка без сессии на экране с профилем — создаёт один", () => {
    expect(shouldCreateProfile(base)).toBe(true);
  });

  it("экраны до запуска — только гостевые (правило BEFORE_READY_PATHS)", () => {
    const paths = Object.values(ROUTES).flatMap((value) =>
      typeof value === "string" ? [value] : [],
    );
    const early = paths.filter((path) => rendersBeforeReady(path));
    expect(early).toEqual(expect.arrayContaining(["/credits/", "/privacy/"]));
    for (const path of early) expect(requiresProfile(path)).toBe(false);
  });
});
