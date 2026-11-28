import type {
  MyReservation,
  Reservation,
  SwipeResponse,
} from "@swipeit/core/api/wishlist/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type ApiClient, type Caller, CLIENTS } from "./client";

// «Я дарю» — свои брони (auto-tasks P02): тот же сценарий на моке и сервере.
describe.each(CLIENTS)("«Я дарю» — %s", (_name, create) => {
  let api: ApiClient;
  beforeEach(async () => {
    api = await create();
  });
  afterEach(() => api.close());

  const person = async (patch: Record<string, unknown>) => {
    const { caller } = await api.newUser();
    await api.call(caller, "PATCH", "/me", patch);
    return caller;
  };
  // Владелец с одним желанием и поводом.
  const owner = async (
    name: string,
    productId: string,
    occasion: Record<string, unknown>,
    birthday?: string,
  ) => {
    const caller = await person({ name, ...(birthday ? { birthday } : {}) });
    const swipe = await api.call<SwipeResponse>(caller, "POST", "/swipes", {
      productId,
      decision: "like",
      context: { kind: "self" },
    });
    await api.call(caller, "PATCH", "/wishlist/meta", { occasion });
    return { caller, itemId: swipe.wishlistItemId ?? "" };
  };
  const reserve = (who: Caller, ownerId: string, itemKey: string) =>
    api.call<Reservation>(who, "POST", "/reservations", { ownerId, itemKey });
  const mine = (who: Caller) =>
    api.call<MyReservation[]>(who, "GET", "/me/reservations");

  it("брони у двух друзей — по ближайшей дате; снял — одна; «подарили» — closed", async () => {
    const aigerim = await owner(
      "Айгерим",
      "p_0001",
      { kind: "birthday" },
      "03-14",
    );
    const bakyt = await owner("Бакыт", "p_0002", { kind: "new_year" });
    const giver = await person({ name: "Нурай" });
    await api.befriend(giver, aigerim.caller);
    await api.befriend(giver, bakyt.caller);
    expect(await mine(giver)).toEqual([]);

    const first = await reserve(giver, aigerim.caller.id, "p_0001");
    await reserve(giver, bakyt.caller.id, "p_0002");
    const list = await mine(giver);
    expect(list.map((entry) => entry.owner.name)).toEqual(["Бакыт", "Айгерим"]);
    expect(list[1]).toMatchObject({
      id: first.id,
      itemKey: "p_0001",
      closed: false,
      owner: { id: aigerim.caller.id, name: "Айгерим" },
      item: { productId: "p_0001" },
      occasion: { kind: "birthday", date: "2027-03-14" },
    });

    const bakytReservation = list[0]?.id ?? "";
    await api.call(giver, "DELETE", `/reservations/${bakytReservation}`);
    expect((await mine(giver)).map((entry) => entry.owner.name)).toEqual([
      "Айгерим",
    ]);

    await api.call(
      aigerim.caller,
      "POST",
      `/wishlist/items/${aigerim.itemId}/given`,
      { at: "2026-11-27T10:00:00.000Z" },
    );
    expect(await mine(giver)).toEqual([
      expect.objectContaining({ id: first.id, closed: true }),
    ]);
  });

  it("только свои брони: чужих бронирующих в ответе нет", async () => {
    const aigerim = await owner("Айгерим", "p_0001", { kind: "march_8" });
    await api.call(aigerim.caller, "POST", "/swipes", {
      productId: "p_0002",
      decision: "like",
      context: { kind: "self" },
    });
    const giver = await person({ name: "Нурай" });
    const other = await person({ name: "Тайный Даритель" });
    await api.befriend(giver, aigerim.caller);
    await api.befriend(other, aigerim.caller);
    await reserve(giver, aigerim.caller.id, "p_0001");
    await reserve(other, aigerim.caller.id, "p_0002");
    const list = await mine(giver);
    expect(list).toHaveLength(1);
    expect(JSON.stringify(list)).not.toContain("Тайный Даритель");
    expect(JSON.stringify(list)).not.toContain(other.id);
    // У владельца своих броней нет.
    expect(await mine(aigerim.caller)).toEqual([]);
  });

  // Несколько вишлистов (spec-multi-wishlists §3.5, L06): «вернуться к
  // вишлисту» — последний открытый по ссылке вишлист владельца, если в нём
  // есть это желание. Ссылку на вишлист, который человеку не отправляли, не
  // выдаём.
  it("друг открывал ссылку «День рождения» — путь к ней только у подарка оттуда; повод — этого вишлиста", async () => {
    const owner = await person({ name: "Дана", birthday: "12-05" });
    const like = (productId: string, wishlistId?: string) =>
      api.call(owner, "POST", "/swipes", {
        productId,
        decision: "like",
        context: { kind: "self" },
        ...(wishlistId ? { wishlistId } : {}),
      });
    for (const productId of ["p_0001", "p_0002", "p_0003", "p_0004"]) {
      await like(productId);
    }
    const birthday = await api.call<{ id: string }>(
      owner,
      "POST",
      "/wishlists",
      { name: "День рождения", occasion: { kind: "birthday" } },
    );
    await like("p_0005", birthday.id);
    const shared = await api.call<{ code?: string; url: string }>(
      owner,
      "POST",
      "/wishlist/share",
      { wishlistId: birthday.id },
    );
    const giver = await person({ name: "Нурай" });
    await api.befriend(giver, owner);
    // Друг открывает ссылку так, как это делает его режим.
    const back = api.kind === "server" ? `/s/${shared.code}` : shared.url;
    if (api.kind === "server") {
      await api.call(giver, "GET", `/share/${shared.code}`);
    } else {
      await api.call(giver, "POST", "/external-wishlists", {
        encoded: shared.url.slice(shared.url.indexOf("?d=") + 3),
      });
    }
    await reserve(giver, owner.id, "p_0005");
    await reserve(giver, owner.id, "p_0001");

    const rows = await mine(giver);
    const fromBirthday = rows.find((row) => row.itemKey === "p_0005");
    const fromCommon = rows.find((row) => row.itemKey === "p_0001");
    expect(fromBirthday).toMatchObject({
      wishlistUrl: back,
      wishlistId: birthday.id,
      listName: "День рождения",
      occasion: { kind: "birthday", date: "2026-12-05" },
    });
    expect(fromBirthday).not.toHaveProperty("byLink");
    // Подарок из «Общего» в отправленном вишлисте не лежит — к профилю.
    expect(fromCommon).not.toHaveProperty("wishlistUrl");
    expect(fromCommon).not.toHaveProperty("occasion");
    // «Общий» другу открыть можно, но названия у него нет.
    expect(fromCommon).toHaveProperty("wishlistId");
    expect(fromCommon).not.toHaveProperty("listName");
  });
});
