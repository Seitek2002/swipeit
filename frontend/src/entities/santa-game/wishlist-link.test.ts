import { describe, expect, it } from "vitest";

import { santaWishlistChoiceHref } from "./wishlist-link";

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
