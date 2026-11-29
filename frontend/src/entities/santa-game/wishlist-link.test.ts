import { describe, expect, it } from "vitest";

import { santaCollectHref, santaWishlistChoiceHref } from "./wishlist-link";

describe("«Поменять» после удаления вишлиста (OR02)", () => {
  it("ведёт в игру со шторкой выбора вишлиста", () => {
    expect(santaWishlistChoiceHref("sg_office")).toBe(
      "/santa/game/?id=sg_office&wishlist=1",
    );
    expect(santaWishlistChoiceHref("sg a")).toBe(
      "/santa/game/?id=sg%20a&wishlist=1",
    );
  });
});

describe("«Собрать вишлист» в своей строке игры (auto-tasks-ux-9 OT01)", () => {
  it("ведёт в ленту с действием для игры — при любом числе вишлистов", () => {
    expect(santaCollectHref("sg_office")).toBe("/gifts/?santa=sg_office");
    expect(santaCollectHref("sg a&b")).toBe("/gifts/?santa=sg%20a%26b");
  });
});
