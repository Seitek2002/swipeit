import { describe, expect, it } from "vitest";

import {
  approveWarning,
  drumLabels,
  extendLabel,
  extendRequestCopy,
  extendRequestText,
  laggingOf,
  resultNote,
  timedOutTitle,
  voteNote,
  voteProgress,
  voteStatus,
  withoutMeNote,
} from "./model";

describe("подписи барабана (P12)", () => {
  it("есть совпадения — как раньше, без пояснения", () => {
    expect(drumLabels("matches")).toEqual({
      hint: null,
      button: "Крутить барабан",
      forGuests: "Барабан крутит организатор — все увидят, что выпало.",
    });
  });

  it("только «Почти» — честно: пояснение и «Крутить среди „Почти“»", () => {
    const labels = drumLabels("almost");
    expect(labels.hint).toBe("Полных совпадений нет, ближе всего — эти");
    expect(labels.button).toBe("Крутить среди «Почти»");
    expect(labels.forGuests).toContain("среди «Почти»");
  });

  it("ничего — подписи барабана не нужны (экран «Никто не совпал»), без пояснения", () => {
    expect(drumLabels("none").hint).toBeNull();
  });
});

describe("подпись строки итогов (W05)", () => {
  it("обычные итоги — как раньше", () => {
    expect(resultNote("match", 4, 4, false)).toBe("все 4 — «Все за»");
    expect(resultNote("match", 3, 4, false)).toBe("3 из 4 — большинство за");
    expect(resultNote("almost", 3, 4, false)).toBe("3 из 4 — «Почти»");
  });

  it("после «Показать итоги сейчас» — из долиставших, без «большинства» при «Все за»", () => {
    expect(resultNote("match", 2, 2, true)).toBe("2 из 2 долиставших — все за");
    expect(resultNote("match", 2, 3, true)).toBe(
      "2 из 3 долиставших — большинство за",
    );
    expect(resultNote("almost", 2, 3, true)).toBe(
      "2 из 3 долиставших — «Почти»",
    );
  });
});

describe("кто проголосовал в «Выбрать самим» (X04)", () => {
  const PEOPLE = [
    { id: "u_aigerim", name: "Айгерим" },
    { id: "u_azamat", name: "Азамат" },
    { id: "u_timur", name: "Тимур" },
    { id: "u_meerim", name: "Мээрим" },
  ];
  const CANDIDATES = ["katok", "kino"];
  const ME = "u_aigerim";

  it("ждём троих — имена в порядке участников, «Утвердить» с подтверждением", () => {
    const progress = voteProgress(
      PEOPLE,
      { u_aigerim: "katok" },
      CANDIDATES,
      ME,
    );
    expect(progress).toEqual({
      total: 4,
      voted: 1,
      waiting: ["Азамат", "Тимур", "Мээрим"],
      waitingMe: false,
    });
    expect(voteStatus(progress)).toBe(
      "Проголосовали 1 из 4 · ждём: Азамат, Тимур, Мээрим",
    );
  });

  it("ждём двоих", () => {
    const progress = voteProgress(
      PEOPLE,
      { u_aigerim: "katok", u_azamat: "kino" },
      CANDIDATES,
      ME,
    );
    expect(voteStatus(progress)).toBe(
      "Проголосовали 2 из 4 · ждём: Тимур, Мээрим",
    );
    expect(approveWarning(progress)).toBe(
      "Не все проголосовали (ждём: Тимур, Мээрим). Утвердить сейчас?",
    );
  });

  it("ждём одного; голос не за кандидата не считается", () => {
    const progress = voteProgress(
      PEOPLE,
      {
        u_aigerim: "katok",
        u_azamat: "kino",
        u_meerim: "katok",
        u_timur: "old_card",
        u_left: "katok",
      },
      CANDIDATES,
      ME,
    );
    expect(voteStatus(progress)).toBe("Проголосовали 3 из 4 · ждём: Тимур");
    expect(approveWarning(progress)).toBe(
      "Не все проголосовали (ждём: Тимур). Утвердить сейчас?",
    );
  });

  it("никого не ждём — «Все проголосовали», без подтверждения", () => {
    const votes = Object.fromEntries(PEOPLE.map(({ id }) => [id, "kino"]));
    const progress = voteProgress(PEOPLE, votes, CANDIDATES, ME);
    expect(voteStatus(progress)).toBe("Все проголосовали");
    expect(approveWarning(progress)).toBeNull();
  });

  it("сам ещё не голосовал — «ждём тебя и ещё N», себя не по имени", () => {
    const progress = voteProgress(PEOPLE, {}, CANDIDATES, ME);
    expect(progress.waiting).toEqual(["Азамат", "Тимур", "Мээрим"]);
    expect(progress.waitingMe).toBe(true);
    expect(voteStatus(progress)).toBe(
      "Проголосовали 0 из 4 · ждём тебя и ещё 3: Азамат, Тимур, Мээрим",
    );
    expect(approveWarning(progress)).toBe(
      "Не все проголосовали (ждём тебя и ещё 3: Азамат, Тимур, Мээрим). Утвердить сейчас?",
    );
    expect(voteStatus(progress)).not.toContain("Айгерим");
  });

  it("ждём только тебя", () => {
    const votes = { u_azamat: "kino", u_timur: "kino", u_meerim: "katok" };
    const progress = voteProgress(PEOPLE, votes, CANDIDATES, ME);
    expect(voteStatus(progress)).toBe("Проголосовали 3 из 4 · ждём тебя");
    expect(approveWarning(progress)).toBe(
      "Не все проголосовали (ждём тебя). Утвердить сейчас?",
    );
  });

  it("больше пяти ждём — пять имён и «и ещё N»", () => {
    const many = Array.from({ length: 8 }, (_, index) => ({
      id: `u_${index}`,
      name: `Друг ${index + 1}`,
    }));
    expect(
      voteStatus(voteProgress(many, { u_0: "kino" }, CANDIDATES, "u_0")),
    ).toBe(
      "Проголосовали 1 из 8 · ждём: Друг 2, Друг 3, Друг 4, Друг 5, Друг 6 и ещё 2",
    );
  });
});

describe("«Время вышло» (Y02)", () => {
  const AIGERIM = { id: "me", name: "Айгерим" };
  const AZAMAT = { id: "u_azamat", name: "Азамат" };

  it("организатор: долистал только сам, кто-то другой, никто", () => {
    expect(timedOutTitle(true, "me", [AIGERIM])).toBe(
      "Время вышло: кроме тебя, никто не долистал",
    );
    expect(timedOutTitle(true, "me", [AZAMAT])).toBe(
      "Время вышло: до конца колоды — только Азамат",
    );
    expect(timedOutTitle(true, "me", [])).toContain("никто");
  });

  it("остальным — что продлить может организатор", () => {
    expect(timedOutTitle(false, "u_azamat", [AIGERIM])).toBe(
      "Время вышло — организатор может продлить план",
    );
    expect(timedOutTitle(false, "u_azamat", [AIGERIM], "Айгерим")).toBe(
      "Время вышло — организатор (Айгерим) может продлить план",
    );
  });

  it("не долиставшему — почему без него", () => {
    expect(withoutMeNote(true)).toBe("Итоги показали без тебя: время вышло");
    expect(withoutMeNote(false)).toContain("организатор не стал ждать");
  });

  it("кто отстал: без меня, сколько осталось, открывал ли", () => {
    expect(
      laggingOf(
        [AIGERIM, AZAMAT, { id: "u_nurai", name: "Нурай" }],
        { me: { a: "like", b: "pass" }, u_azamat: { a: "pass" } },
        ["a", "b"],
        "me",
      ),
    ).toEqual([
      { name: "Азамат", left: 1, started: true },
      { name: "Нурай", left: 2, started: false },
    ]);
  });
});

describe("«Попросить продлить» у участника (OR05)", () => {
  const url = "https://example.kg/plans/join/?id=p_1";

  it("с именем организатора — обращение по имени; в буфер — со ссылкой", () => {
    const text = extendRequestText({
      ownerName: "Айгерим",
      title: "Корпоратив офиса",
    });
    expect(text).toBe(
      "Айгерим, продли, пожалуйста, «Корпоратив офиса» — не успели долистать.",
    );
    expect(extendRequestCopy(text, url)).toBe(
      "Айгерим, продли, пожалуйста, «Корпоратив офиса» — не успели долистать. https://example.kg/plans/join/?id=p_1",
    );
  });

  it("без имени — без обращения", () => {
    expect(extendRequestText({ ownerName: " ", title: "Обед" })).toBe(
      "Продли, пожалуйста, «Обед» — не успели долистать.",
    );
  });
});

describe("кнопка «Продлить» называет срок (auto-tasks-ux-8 OS08)", () => {
  const at = (day: number, hour: number, minute = 0) =>
    new Date(2026, 11, day, hour, minute).getTime();

  it("утром — до 20:00 сегодня, вечером и ночью — до завтра, 20:00", () => {
    expect(extendLabel(at(1, 5, 52))).toBe("Продлить до 20:00");
    expect(extendLabel(at(1, 19))).toBe("Продлить до завтра, 20:00");
    expect(extendLabel(at(1, 23, 40))).toBe("Продлить до завтра, 20:00");
  });
});

describe("«Выбрать самим» — сколько хотят (T30, 3.15)", () => {
  it("«2 хотят, 1 голос»; без лайков — «никто не хочет»", () => {
    expect(voteNote(2, 1)).toBe("2 хотят, 1 голос");
    expect(voteNote(1, 0)).toBe("1 хочет, пока без голосов");
    expect(voteNote(5, 3)).toBe("5 хотят, 3 голоса");
    expect(voteNote(0, 0)).toBe("никто не хочет, пока без голосов");
  });
});
