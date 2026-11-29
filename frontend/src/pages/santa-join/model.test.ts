import { describe, expect, it } from "vitest";

import {
  closedInvite,
  inviteCodes,
  inviteHeading,
  joinInput,
  lostProfileHint,
  lostProfileMessage,
  showWishlistChoice,
} from "./model";

describe("коды ссылки по адресу экрана (M29)", () => {
  it("?id=&s= из превью /s/<код> — экран по id, код только для счёта открытия", () => {
    expect(inviteCodes({ id: "sg_1", s: "Ab12Cd34" })).toEqual({
      resolve: "",
      open: "Ab12Cd34",
    });
  });

  it("только ?s= — сначала узнать игру; только ?id= — ни того, ни другого", () => {
    expect(inviteCodes({ id: "", s: "Ab12Cd34" })).toEqual({
      resolve: "Ab12Cd34",
      open: "",
    });
    expect(inviteCodes({ id: "sg_1", s: "" })).toEqual({
      resolve: "",
      open: "",
    });
  });
});

describe("приглашение, по которому не вступить (S04, Z01)", () => {
  it("не был в игре, жеребьёвка прошла — «новых не берём», потерянный профиль — тихой кнопкой", () => {
    expect(closedInvite({ drawn: true, removed: false })).toEqual({
      text: "Жеребьёвка уже прошла — новых участников не берём",
      lostProfile: true,
    });
  });

  it("убран — «Организатор убрал тебя», без сценария потерянного профиля, до и после жеребьёвки", () => {
    for (const drawn of [true, false]) {
      expect(closedInvite({ drawn, removed: true })).toEqual({
        text: "Организатор убрал тебя из этой игры",
        lostProfile: false,
      });
    }
  });

  it("до жеребьёвки и не убран — вступить можно", () => {
    expect(closedInvite({ drawn: false, removed: false })).toBeNull();
  });

  it("«я в этой игре» — сообщение из имени в поле", () => {
    expect(lostProfileMessage({ name: " Азамат К. ", title: "Офис" })).toBe(
      "Я в Тайном Санте «Офис», но телефон потерял мой профиль. Убери, пожалуйста, мой старый профиль «Азамат К.», чтобы моего подопечного взял другой Санта",
    );
    for (const name of [undefined, null, "", "  "]) {
      expect(lostProfileMessage({ name, title: "Офис" })).toBe(
        "Я в Тайном Санте «Офис», но телефон потерял мой профиль. Убери, пожалуйста, мой старый профиль, чтобы моего подопечного взял другой Санта",
      );
    }
    expect(lostProfileHint("Данияр")).toBe(
      "Напиши организатору (Данияр): старый профиль уберут из игры, и твоего подопечного возьмёт другой Санта",
    );
    expect(lostProfileHint()).toMatch(/^Напиши организатору: /);
  });
});

describe("какой вишлист увидит Санта — над «Вступить» (spec-multi-wishlists §4.8)", () => {
  it("выбор — только у профиля с двумя вишлистами и больше, пока вступить можно", () => {
    const open = { closed: false, signedIn: true };
    expect(showWishlistChoice({ ...open, listCount: 3 })).toBe(true);
    expect(showWishlistChoice({ ...open, listCount: 2 })).toBe(true);
    // Один «Общий» или флаг выключен (ряд пустой) — экран как раньше.
    expect(showWishlistChoice({ ...open, listCount: 1 })).toBe(false);
    expect(showWishlistChoice({ ...open, listCount: 0 })).toBe(false);
    // Без профиля: «Вступить» создаст новый с одним «Общим».
    expect(
      showWishlistChoice({ closed: false, signedIn: false, listCount: 3 }),
    ).toBe(false);
    // Жеребьёвка прошла или убрали (Z01) — вступать некуда.
    expect(
      showWishlistChoice({ closed: true, signedIn: true, listCount: 3 }),
    ).toBe(false);
  });

  it("«Вступить» отправляет отмеченный вишлист, без выбора — пустое тело, как раньше", () => {
    expect(joinInput({ choice: true, chosenId: "wl_ny" })).toEqual({
      wishlistId: "wl_ny",
    });
    expect(joinInput({ choice: false, chosenId: "wl_ny" })).toEqual({});
    expect(joinInput({ choice: true, chosenId: undefined })).toEqual({});
  });
});

describe("заголовок приглашения (OR08)", () => {
  it("позванному — «зовёт», убранному и опоздавшему — «Тайный Санта»", () => {
    expect(inviteHeading({ closed: false, owner: "Айгерим" })).toBe(
      "Айгерим зовёт в Тайного Санту",
    );
    expect(inviteHeading({ closed: false })).toBe("Тебя зовут в Тайного Санту");
    expect(inviteHeading({ closed: true, owner: "Айгерим" })).toBe(
      "Тайный Санта",
    );
  });
});
