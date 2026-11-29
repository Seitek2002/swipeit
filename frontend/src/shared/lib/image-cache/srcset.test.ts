import { describe, expect, it } from "vitest";

import { catalogSrcSet } from "./srcset";

describe("catalogSrcSet", () => {
  it("фото каталога — уменьшенные копии рядом с исходником", () => {
    expect(catalogSrcSet("/catalog/products/p_0080/1.webp")).toBe(
      "/catalog/products/p_0080/1.w240.webp 240w, /catalog/products/p_0080/1.w480.webp 480w",
    );
    expect(catalogSrcSet("/catalog/products/p_0001/2.jpg")).toBe(
      "/catalog/products/p_0001/2.w240.jpg 240w, /catalog/products/p_0001/2.w480.jpg 480w",
    );
  });

  it("не каталог — без srcset", () => {
    expect(catalogSrcSet("/api/uploads/abc")).toBeUndefined();
    expect(catalogSrcSet("blob:http://x/1")).toBeUndefined();
    expect(catalogSrcSet("/catalog/activities/a_0001/1.webp")).toBeUndefined();
  });
});
