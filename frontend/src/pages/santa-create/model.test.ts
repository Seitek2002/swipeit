import { describe, expect, it } from "vitest";

import { demoFriendIds, ownerWishlistInput } from "./model";

const friend = (id: string, isBot: boolean) => ({ user: { id, isBot } });

describe("игра с демо-друзьями (Z05)", () => {
  it("первые три бота, люди не отмечаются", () => {
    expect(
      demoFriendIds([
        friend("u_human", false),
        friend("b_1", true),
        friend("b_2", true),
        friend("b_3", true),
        friend("b_4", true),
      ]),
    ).toEqual(["b_1", "b_2", "b_3"]);
  });

  it("ботов меньше трёх или нет — сколько есть", () => {
    expect(demoFriendIds([friend("b_1", true), friend("u", false)])).toEqual([
      "b_1",
    ]);
    expect(demoFriendIds([])).toEqual([]);
  });
});

describe("вишлист организатора в новой игре (spec-multi-wishlists §4.8)", () => {
  it("два вишлиста и больше — отмеченный в форме", () => {
    expect(ownerWishlistInput(3, "wl_ny")).toEqual({ wishlistId: "wl_ny" });
  });

  it("один вишлист или флаг выключен — тело POST /santa прежнее", () => {
    expect(ownerWishlistInput(1, "wl_common")).toEqual({});
    expect(ownerWishlistInput(0, undefined)).toEqual({});
  });
});
