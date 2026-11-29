import { describe, expect, it } from "vitest";

import { mayBeLanPage } from "./mode";

describe("нужно ли спрашивать /api/health (T29)", () => {
  it("https — GitHub Pages, Cloudflare, Capacitor: сразу local, без запроса", () => {
    expect(mayBeLanPage("https:", "")).toBe(false);
    expect(mayBeLanPage("capacitor:", "")).toBe(false);
  });

  it("http — страницу мог отдать LAN-сервер (телефон и сам ноутбук)", () => {
    expect(mayBeLanPage("http:", "")).toBe(true);
  });

  it("next dev, направленный на LAN-сервер, спрашивает всегда", () => {
    expect(mayBeLanPage("https:", "http://192.168.1.5:4000")).toBe(true);
  });
});
