import { DEFAULT_WISHLIST_NAME } from "@swipeit/core/logic/wishlists";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";

import type { RealtimeEvent } from "@/shared/lib/realtime/types";

import type { CatalogMeta } from "../catalog/types";
import type { SantaSummary, SantaTickResult, SantaView } from "../santa/types";
import type { User } from "../users/types";
import type { Wishlist, WishlistsResponse } from "../wishlist/types";
import {
  createFixedClock,
  createMemoryCatalog,
  createMemoryDb,
  createMemorySettings,
} from "./adapters/memory";
import { type BotScheduler, createDefaultBotEngine } from "./bots";
import {
  parseActivities,
  parseCatalogMeta,
  parseProducts,
} from "./catalog-parse";
import type { SettingsAccess } from "./context";
import { createSeededRandom } from "./random";
import { DEMO_USER_ID, createSeedDb } from "./seed";
import { type MockServer, createMockServer } from "./server";

// Тайный Санта: создание, вступление, правка, жеребьёвка (вручную и по
// дате), приватность пар, конверт и «Купил», боты.
const readStub = (file: string): unknown =>
  JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL(`../../../../catalog-stub/${file}`, import.meta.url),
      ),
      "utf8",
    ),
  );

const { items: products } = parseProducts(readStub("products.json"));
const { items: activities } = parseActivities(readStub("activities.json"));
const meta = parseCatalogMeta(readStub("meta.json")).meta as CatalogMeta;

const NOW = new Date(2026, 10, 27, 12).getTime();
const HOUR = 3600_000;
// У Тимура и Бекзата в сиде вишлиста нет — они его «собирают».
const BOTS = ["u_azamat", "u_nurai", "u_daniyar", "u_timur", "u_bekzat"];
const WITHOUT_WISHLIST = ["u_timur", "u_bekzat"];

const GAME = {
  title: "Офис, Новый год",
  budget: 2000,
  exchangeDate: "2026-12-28",
};

const createBus = () => {
  const handlers = new Set<(event: RealtimeEvent) => void>();
  const events: RealtimeEvent[] = [];
  return {
    events,
    publish(event: RealtimeEvent) {
      events.push(event);
      handlers.forEach((handler) => handler(event));
    },
    subscribe(handler: (event: RealtimeEvent) => void) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
  };
};

const createManualScheduler = () => {
  const tasks: Array<{ ms: number; task: () => void }> = [];
  const scheduler: BotScheduler = {
    after(ms, task) {
      const entry = { ms, task };
      tasks.push(entry);
      return () => {
        const index = tasks.indexOf(entry);
        if (index >= 0) tasks.splice(index, 1);
      };
    },
  };
  const runAll = async () => {
    const due = tasks.splice(0);
    due.forEach((entry) => entry.task());
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  return { scheduler, tasks, runAll };
};

let server: MockServer;
let bus: ReturnType<typeof createBus>;
let settings: SettingsAccess;
let clock: ReturnType<typeof createFixedClock>;
let db: ReturnType<typeof createMemoryDb>;

const call = <T>(
  method: "DELETE" | "GET" | "PATCH" | "POST",
  path: string,
  userId: null | string,
  body?: unknown,
) => server.handle({ method, path, userId, body }) as Promise<T>;

const gamePath = (id: string, action = "") =>
  `/santa/${encodeURIComponent(id)}${action}`;

const createGame = (extra: Record<string, unknown> = {}) =>
  call<SantaView>("POST", "/santa", DEMO_USER_ID, {
    ...GAME,
    participantIds: BOTS,
    ...extra,
  });

const joinAll = async (id: string, ids = BOTS) => {
  let view: SantaView | undefined;
  for (const userId of ids) {
    view = await call<SantaView>("POST", gamePath(id, "/join"), userId);
  }
  return view;
};

const drawnGame = async () => {
  const created = await createGame();
  await joinAll(created.game.id);
  return call<SantaView>(
    "POST",
    gamePath(created.game.id, "/draw"),
    DEMO_USER_ID,
  );
};

const newUser = (name: string) =>
  call<User>("POST", "/users", null, {
    name,
    avatarColor: "mint",
    interests: [],
    audience: "female",
  });

const triggers = (name: string) =>
  bus.events.filter((event) => event.type === "trigger" && event.name === name);

const reports = () =>
  bus.events.flatMap((event) =>
    event.type === "bot:action" ? [event.text] : [],
  );

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(async () => {
  clock = createFixedClock(NOW);
  bus = createBus();
  settings = createMemorySettings();
  db = createMemoryDb(async () => createSeedDb({ products, now: clock.now() }));
  server = createMockServer({
    catalog: createMemoryCatalog(products, activities, meta),
    clock,
    db,
    realtime: bus,
    random: createSeededRandom("santa"),
    settings,
  });
  await call("POST", "/auth/demo", null);
});

describe("создание игры", () => {
  it("организатор вступил, друзья позваны, статусы вишлиста, события", async () => {
    const view = await createGame({ exclusions: [["u_azamat", "u_nurai"]] });
    expect(view.game).toMatchObject({
      ...GAME,
      ownerId: DEMO_USER_ID,
      status: "gathering",
      participantIds: [DEMO_USER_ID],
      invitedIds: BOTS,
      exclusions: [["u_azamat", "u_nurai"]],
    });
    expect(view.game.drawAt).toBeUndefined();
    expect(view.game.id.startsWith("sg_")).toBe(true);
    expect(view.role).toBe("owner");
    // У Айгерим в сиде два вишлиста (spec-multi-wishlists §5.6): какой
    // видит её Санта, знает только она — «Общий», в нём повод «Новый год».
    expect(view.me).toEqual({
      envelope: "sealed",
      bought: false,
      ward: null,
      wishlist: { id: "wl_main_aigerim", name: DEFAULT_WISHLIST_NAME },
    });
    expect(view.members.map((m) => [m.name, m.joined, m.hasWishlist])).toEqual([
      ["Айгерим", true, true],
      ["Азамат", false, true],
      ["Нурай", false, true],
      ["Данияр", false, true],
      ["Тимур", false, false],
      ["Бекзат", false, false],
    ]);
    // Желания в бюджете (Z03): без вишлиста — 0, у остальных — число.
    for (const member of view.members) {
      expect(member.wishesInBudget).toEqual(
        member.hasWishlist ? expect.any(Number) : 0,
      );
    }
    // Пока вступил один организатор — провести нельзя: ждём позванных
    // (auto-tasks U04), а не «позови ещё друзей».
    expect(view.drawIssue).toBe(
      "Ждём, пока вступят: Азамат, Нурай, Данияр, Тимур, Бекзат",
    );
    expect(triggers("santa:created")).toEqual([
      expect.objectContaining({ id: view.game.id, by: DEMO_USER_ID }),
    ]);
    expect(
      bus.events.some(
        (event) =>
          event.type === "db:changed" &&
          event.scope.includes("santa") &&
          event.id === view.game.id,
      ),
    ).toBe(true);
  });

  it("жеребьёвка по дате: drawAt сохраняется", async () => {
    const drawAt = new Date(NOW + 24 * HOUR).toISOString();
    const view = await createGame({ drawMode: "date", drawAt });
    expect(view.game.drawAt).toBe(drawAt);
  });

  it("ошибки ввода: не друг, даты, исключения", async () => {
    const stranger = await newUser("Бакыт");
    const other = await newUser("Бермет");
    // Новички дружат только с демо-ботами, не друг с другом.
    await expect(
      call("POST", "/santa", stranger.id, {
        ...GAME,
        participantIds: [other.id],
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: "Позвать можно только друзей — остальным отправь ссылку",
    });
    await expect(
      createGame({ exchangeDate: "2026-11-01" }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: "Дата обмена уже прошла",
    });
    await expect(createGame({ drawMode: "date" })).rejects.toMatchObject({
      code: "VALIDATION",
      message: "Выбери дату жеребьёвки",
    });
    await expect(
      createGame({
        drawMode: "date",
        drawAt: new Date(NOW - HOUR).toISOString(),
      }),
    ).rejects.toMatchObject({ message: "Дата жеребьёвки уже прошла" });
    await expect(
      createGame({
        drawMode: "date",
        drawAt: new Date(2027, 0, 5).toISOString(),
      }),
    ).rejects.toMatchObject({
      message: "Жеребьёвка должна пройти до обмена подарками",
    });
    await expect(
      createGame({ exclusions: [["u_azamat", stranger.id]] }),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      message: "В исключениях — тот, кого нет в игре",
    });
    await expect(createGame({ budget: 0 })).rejects.toMatchObject({
      code: "VALIDATION",
      message: "Укажи бюджет",
    });
  });

  it("невозможные исключения — понятная ошибка сразу, до жеребьёвки", async () => {
    await expect(
      createGame({
        participantIds: ["u_azamat", "u_nurai"],
        exclusions: [
          ["u_azamat", DEMO_USER_ID],
          ["u_nurai", "u_azamat"],
        ],
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Слишком много исключений: Азамату некому дарить",
    });
  });
});

describe("вступление и список", () => {
  it("позванный вступает, чужой — по ссылке, повтор ничего не меняет", async () => {
    const { game } = await createGame();
    const joined = await call<SantaView>(
      "POST",
      gamePath(game.id, "/join"),
      "u_azamat",
    );
    expect(joined.role).toBe("participant");
    expect(joined.game.participantIds).toEqual([DEMO_USER_ID, "u_azamat"]);
    expect(joined.game.invitedIds).not.toContain("u_azamat");
    expect(joined.me?.envelope).toBe("sealed");

    const guest = await newUser("Бакыт");
    const before = await call<SantaView>("GET", gamePath(game.id), guest.id);
    expect(before.role).toBe("guest");
    expect(before.me).toBeNull();
    const viaLink = await call<SantaView>(
      "POST",
      gamePath(game.id, "/join"),
      guest.id,
    );
    expect(viaLink.game.participantIds).toContain(guest.id);

    bus.events.length = 0;
    await call("POST", gamePath(game.id, "/join"), guest.id);
    expect(bus.events).toHaveLength(0);
  });

  it("GET /santa — у организатора и позванного, новые сверху", async () => {
    const first = await createGame({ title: "Первая" });
    clock.advance(1000);
    const second = await createGame({ title: "Вторая" });
    const mine = await call<SantaSummary[]>("GET", "/santa", DEMO_USER_ID);
    expect(mine.map((s) => s.game.id)).toEqual([second.game.id, first.game.id]);
    const invited = await call<SantaSummary[]>("GET", "/santa", "u_nurai");
    expect(invited.map((s) => s.role)).toEqual(["invited", "invited"]);
    expect(invited[0]?.me).toBeNull();
    const stranger = await newUser("Бакыт");
    expect(await call("GET", "/santa", stranger.id)).toEqual([]);
  });

  it("неизвестная игра — NOT_FOUND; после жеребьёвки вступить нельзя", async () => {
    await expect(
      call("GET", gamePath("sg_nope"), DEMO_USER_ID),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const drawn = await drawnGame();
    const late = await newUser("Бакыт");
    await expect(
      call("POST", gamePath(drawn.game.id, "/join"), late.id),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Жеребьёвка уже прошла — вступить нельзя",
    });
  });
});

describe("правка до жеребьёвки", () => {
  it("только организатор, бюджет, название, даты и исключения", async () => {
    const { game } = await createGame();
    await joinAll(game.id, ["u_azamat"]);
    await expect(
      call("PATCH", gamePath(game.id), "u_azamat", { budget: 5000 }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Менять игру может только организатор",
    });
    const drawAt = new Date(NOW + 2 * HOUR).toISOString();
    const patched = await call<SantaView>(
      "PATCH",
      gamePath(game.id),
      DEMO_USER_ID,
      {
        title: "Офис",
        budget: 3000,
        exchangeDate: "2026-12-30",
        drawMode: "date",
        drawAt,
        exclusions: [
          ["u_daniyar", "u_timur"],
          ["u_timur", "u_daniyar"],
        ],
      },
    );
    expect(patched.game).toMatchObject({
      title: "Офис",
      budget: 3000,
      exchangeDate: "2026-12-30",
      drawAt,
      // Повтор пары в обратную сторону — одна пара.
      exclusions: [["u_daniyar", "u_timur"]],
    });
    const manual = await call<SantaView>(
      "PATCH",
      gamePath(game.id),
      DEMO_USER_ID,
      { drawMode: "manual" },
    );
    expect(manual.game.drawAt).toBeUndefined();
    await expect(
      call("PATCH", gamePath(game.id), DEMO_USER_ID, {
        exclusions: [
          ["u_azamat", DEMO_USER_ID],
          ["u_azamat", "u_nurai"],
          ["u_azamat", "u_daniyar"],
          ["u_azamat", "u_timur"],
          ["u_azamat", "u_bekzat"],
        ],
      }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Слишком много исключений: Азамату некому дарить",
    });
  });

  it("R03: после жеребьёвки — только дата обмена", async () => {
    const drawn = await drawnGame();
    await expect(
      call("PATCH", gamePath(drawn.game.id), DEMO_USER_ID, { budget: 1000 }),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Жеребьёвка уже прошла — менять можно только дату обмена",
    });
    const moved = await call<SantaView>(
      "PATCH",
      gamePath(drawn.game.id),
      DEMO_USER_ID,
      { exchangeDate: "2026-12-27" },
    );
    expect(moved.game).toMatchObject({
      exchangeDate: "2026-12-27",
      budget: GAME.budget,
      status: "drawn",
    });
    // Пары те же.
    expect(moved.me?.ward?.id).toBe(drawn.me?.ward?.id);
  });

  it("R03: исключение между вступившими по ссылке — 20 жеребьёвок без этой пары", async () => {
    const first = await newUser("Бакыт");
    const second = await newUser("Алина");
    for (let run = 0; run < 20; run += 1) {
      const { game } = await createGame({ participantIds: ["u_azamat"] });
      for (const userId of ["u_azamat", first.id, second.id]) {
        await call("POST", gamePath(game.id, "/join"), userId);
      }
      await call("PATCH", gamePath(game.id), DEMO_USER_ID, {
        exclusions: [[first.id, second.id]],
      });
      await call("POST", gamePath(game.id, "/draw"), DEMO_USER_ID);
      const pairs = db.snapshot()?.santaGames[game.id]?.assignments ?? {};
      expect(Object.keys(pairs)).toHaveLength(4);
      expect(pairs[first.id]).not.toBe(second.id);
      expect(pairs[second.id]).not.toBe(first.id);
    }
  });

  it("R03: бюджет или дата обмена — тост людям-участникам, не организатору и не ботам", async () => {
    const guest = await newUser("Бакыт");
    const { game } = await createGame();
    await joinAll(game.id, ["u_azamat", guest.id]);
    const toasts = () => bus.events.filter((event) => event.type === "toast");
    bus.events.length = 0;
    await call("PATCH", gamePath(game.id), DEMO_USER_ID, { title: "Офис" });
    expect(toasts()).toEqual([]);
    await call("PATCH", gamePath(game.id), DEMO_USER_ID, { budget: 3000 });
    expect(toasts()).toEqual([
      {
        type: "toast",
        text: "Организатор изменил условия «Офис»: бюджет 3 000 сом, обмен 28 декабря",
        forUserId: guest.id,
      },
    ]);
  });
});

describe("жеребьёвка", () => {
  it("только организатор и когда вступили хотя бы трое", async () => {
    const { game } = await createGame();
    await joinAll(game.id, ["u_azamat"]);
    await expect(
      call("POST", gamePath(game.id, "/draw"), "u_azamat"),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: "Жеребьёвку проводит организатор",
    });
    await expect(
      call("POST", gamePath(game.id, "/draw"), DEMO_USER_ID),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Нужно хотя бы 3 участника — позови ещё друзей",
    });
    // Ошибка ничего не записала.
    expect(db.snapshot()?.santaGames[game.id]?.status).toBe("gathering");
  });

  it("исключения среди вступивших не сходятся — CONFLICT, drawIssue заранее", async () => {
    // Все шестеро — пары сходятся, а из вступивших троих — нет.
    const { game } = await createGame({
      exclusions: [["u_azamat", "u_nurai"]],
    });
    const joined = await joinAll(game.id, ["u_azamat", "u_nurai"]);
    // Причину с именами видит только организатор (S05).
    expect(joined?.drawIssue).toBeNull();
    const view = await call<SantaView>("GET", gamePath(game.id), DEMO_USER_ID);
    expect(view.drawIssue).toMatch(
      /^Слишком много исключений: (Айгерим|Азамату|Нурай) некому дарить$/,
    );
    await expect(
      call("POST", gamePath(game.id, "/draw"), DEMO_USER_ID),
    ).rejects.toMatchObject({ code: "CONFLICT", message: view.drawIssue });
  });

  it("у каждого ровно один подопечный, себе никто не дарит, позванные выбывают", async () => {
    const { game } = await createGame();
    // Бекзат так и не вступил.
    await joinAll(game.id, ["u_azamat", "u_nurai", "u_daniyar", "u_timur"]);
    bus.events.length = 0;
    const view = await call<SantaView>(
      "POST",
      gamePath(game.id, "/draw"),
      DEMO_USER_ID,
    );
    expect(view.game.status).toBe("drawn");
    expect(view.game.drawnAt).toBe(new Date(NOW).toISOString());
    expect(view.game.invitedIds).toEqual([]);
    expect(view.members.map((m) => m.id)).not.toContain("u_bekzat");
    expect(view.drawIssue).toBeNull();
    const stored = db.snapshot()?.santaGames[game.id];
    const ids = [DEMO_USER_ID, "u_azamat", "u_nurai", "u_daniyar", "u_timur"];
    expect(Object.keys(stored?.assignments ?? {}).sort()).toEqual(
      [...ids].sort(),
    );
    expect(Object.values(stored?.assignments ?? {}).sort()).toEqual(
      [...ids].sort(),
    );
    for (const [santa, ward] of Object.entries(stored?.assignments ?? {})) {
      expect(ward).not.toBe(santa);
    }
    expect(triggers("santa:drawn")).toEqual([
      expect.objectContaining({ id: game.id, by: DEMO_USER_ID }),
    ]);
    await expect(
      call("POST", gamePath(game.id, "/draw"), DEMO_USER_ID),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });
});

describe("приватность пар", () => {
  it("каждый видит только своего подопечного, пар в ответах нет", async () => {
    const drawn = await drawnGame();
    const id = drawn.game.id;
    const assignments = db.snapshot()?.santaGames[id]?.assignments ?? {};
    for (const userId of [DEMO_USER_ID, ...BOTS]) {
      const view = await call<SantaView>("GET", gamePath(id), userId);
      expect(view.me?.ward?.id).toBe(assignments[userId]);
      expect(view.game).not.toHaveProperty("assignments");
      expect(view.game).not.toHaveProperty("openedIds");
      expect(view.game).not.toHaveProperty("boughtIds");
      const json = JSON.stringify(view);
      expect(json).not.toContain("assignments");
      // Кому дарят другие — нигде: кроме своего подопечного, о парах нет
      // ни слова (участники — без поля «подопечный»).
      expect(view.members.every((m) => !("ward" in m))).toBe(true);
    }
    // Чужой — без пары вовсе.
    const stranger = await newUser("Бакыт");
    const outside = await call<SantaView>("GET", gamePath(id), stranger.id);
    expect(outside.me).toBeNull();
    expect(JSON.stringify(outside)).not.toContain("assignments");
  });

  it("в списке подопечный — только после вскрытия конверта", async () => {
    const drawn = await drawnGame();
    const id = drawn.game.id;
    const before = await call<SantaSummary[]>("GET", "/santa", DEMO_USER_ID);
    // Свой выбранный вишлист (OR01) — тоже в карточке, у демо-профиля их два.
    expect(before[0]?.me).toMatchObject({
      envelope: "ready",
      bought: false,
      ward: null,
    });
    await call("POST", gamePath(id, "/open"), DEMO_USER_ID);
    const after = await call<SantaSummary[]>("GET", "/santa", DEMO_USER_ID);
    expect(after[0]?.me?.envelope).toBe("opened");
    expect(after[0]?.me?.ward?.id).toBe(drawn.me?.ward?.id);
    // Вишлиста подопечного в списке нет — только профиль.
    expect(after[0]?.me?.ward).not.toHaveProperty("wishlist");
    expect(after[0]?.me?.ward).not.toHaveProperty("audience");
  });

  it("кому подарок (auto-tasks-ux-8 OS02): ward.audience — только у Санты, из профиля подопечного", async () => {
    const drawn = await drawnGame();
    const id = drawn.game.id;
    const assignments = db.snapshot()?.santaGames[id]?.assignments ?? {};
    const users = db.snapshot()?.users ?? {};
    for (const userId of [DEMO_USER_ID, ...BOTS]) {
      const view = await call<SantaView>("GET", gamePath(id), userId);
      const wardId = assignments[userId] ?? "";
      expect(view.me?.ward?.audience).toBe(users[wardId]?.audience);
      expect(JSON.stringify(view).split('"audience"')).toHaveLength(2);
    }
    const stranger = await newUser("Бакыт");
    const outside = await call<SantaView>("GET", gamePath(id), stranger.id);
    expect(JSON.stringify(outside)).not.toContain('"audience"');
  });
});

describe("конверт и «Я купил подарок»", () => {
  it("до жеребьёвки и не участнику — нельзя", async () => {
    const { game } = await createGame();
    await expect(
      call("POST", gamePath(game.id, "/open"), DEMO_USER_ID),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Жеребьёвки ещё не было",
    });
    const drawn = await drawnGame();
    const stranger = await newUser("Бакыт");
    await expect(
      call("POST", gamePath(drawn.game.id, "/open"), stranger.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      call("POST", gamePath(drawn.game.id, "/bought"), DEMO_USER_ID),
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Сначала открой конверт",
    });
  });

  it("вскрытие сохраняется, «Купил» — счётчик у всех, можно снять", async () => {
    const drawn = await drawnGame();
    const id = drawn.game.id;
    expect(drawn.me?.envelope).toBe("ready");
    const opened = await call<SantaView>(
      "POST",
      gamePath(id, "/open"),
      DEMO_USER_ID,
    );
    expect(opened.me?.envelope).toBe("opened");
    expect(opened.openedCount).toBe(1);
    bus.events.length = 0;
    await call("POST", gamePath(id, "/open"), DEMO_USER_ID);
    expect(bus.events).toHaveLength(0);
    const again = await call<SantaView>("GET", gamePath(id), DEMO_USER_ID);
    expect(again.me?.envelope).toBe("opened");

    const bought = await call<SantaView>(
      "POST",
      gamePath(id, "/bought"),
      DEMO_USER_ID,
    );
    expect(bought.me?.bought).toBe(true);
    expect(bought.boughtCount).toBe(1);
    // Другие видят только количество.
    const other = await call<SantaView>("GET", gamePath(id), "u_azamat");
    expect(other.boughtCount).toBe(1);
    expect(other.me?.bought).toBe(false);
    const undone = await call<SantaView>(
      "POST",
      gamePath(id, "/bought"),
      DEMO_USER_ID,
      { bought: false },
    );
    expect(undone.me?.bought).toBe(false);
    expect(undone.boughtCount).toBe(0);
  });

  describe("«Что купил?»: снять и сменить (Y05)", () => {
    // Подопечный выпадает случайно, а у Тимура и Бекзата вишлиста нет —
    // даём подопечному желания Азамата.
    const openedGame = async () => {
      const drawn = await drawnGame();
      const id = drawn.game.id;
      const wardOf = drawn.me?.ward?.id ?? "";
      await db.write((data) => {
        data.wishlistItems[wardOf] = (data.wishlistItems.u_azamat ?? []).map(
          (item) => ({ ...item, id: `${item.id}_ward`, userId: wardOf }),
        );
      });
      const opened = await call<SantaView>(
        "POST",
        gamePath(id, "/open"),
        DEMO_USER_ID,
      );
      const ward = opened.me?.ward;
      const free = (ward?.wishlist ?? []).filter((item) => !item.reserved);
      expect(free.length).toBeGreaterThanOrEqual(2);
      return { id, wardId: ward?.id ?? "", keys: free.map((item) => item.key) };
    };
    const bought = (id: string, body: Record<string, unknown>) =>
      call<SantaView>("POST", gamePath(id, "/bought"), DEMO_USER_ID, body);
    const openOn = async (wardId: string) =>
      (await db.read()).reservations
        .filter((entry) => entry.ownerId === wardId && !entry.closedAt)
        .map((entry) => ({ key: entry.itemKey, by: entry.reserver.userId }));
    const mine = (view: SantaView) =>
      (view.me?.ward?.wishlist ?? [])
        .filter((item) => item.reservedByMe)
        .map((item) => item.key);

    it("купил → снял отметку: брони нет, счётчик пересчитан", async () => {
      const { id, wardId, keys } = await openedGame();
      const [a = ""] = keys;
      const marked = await bought(id, { bought: true, itemKey: a });
      expect(marked.boughtCount).toBe(1);
      expect(mine(marked)).toEqual([a]);
      expect(await openOn(wardId)).toEqual([{ key: a, by: DEMO_USER_ID }]);

      const undone = await bought(id, { bought: false });
      expect(undone.me?.bought).toBe(false);
      expect(undone.boughtCount).toBe(0);
      expect(mine(undone)).toEqual([]);
      expect(await openOn(wardId)).toEqual([]);
    });

    it("купил A → сменил на B: бронь на B, A свободно", async () => {
      const { id, wardId, keys } = await openedGame();
      const [a = "", b = ""] = keys;
      await bought(id, { bought: true, itemKey: a });
      bus.events.length = 0;
      const switched = await bought(id, { bought: true, itemKey: b });
      expect(switched.me?.bought).toBe(true);
      expect(switched.boughtCount).toBe(1);
      expect(mine(switched)).toEqual([b]);
      expect(
        switched.me?.ward?.wishlist.find((item) => item.key === a),
      ).not.toHaveProperty("reserved");
      expect(await openOn(wardId)).toEqual([{ key: b, by: DEMO_USER_ID }]);
      // Гости вишлиста подопечного узнают о смене брони.
      expect(
        bus.events.some(
          (event) =>
            event.type === "db:changed" && event.scope.includes("reservations"),
        ),
      ).toBe(true);

      // «Другое» — отметка остаётся, бронь снята.
      const other = await bought(id, { bought: true });
      expect(other.me?.bought).toBe(true);
      expect(await openOn(wardId)).toEqual([]);
    });

    it("занятое другим не взять — прежняя бронь Санты остаётся", async () => {
      const { id, wardId, keys } = await openedGame();
      const [a = "", b = ""] = keys;
      await bought(id, { bought: true, itemKey: a });
      await db.write((data) => {
        data.reservations.push({
          id: "rs_friend",
          ownerId: wardId,
          itemKey: b,
          reserver: { userId: "u_friend", name: "Друг" },
          at: new Date(NOW).toISOString(),
        });
      });
      await expect(
        bought(id, { bought: true, itemKey: b }),
      ).rejects.toMatchObject({ code: "CONFLICT" });
      expect(await openOn(wardId)).toEqual([
        { key: a, by: DEMO_USER_ID },
        { key: b, by: "u_friend" },
      ]);
    });
  });

  it("вишлист подопечного: активные желания с ценами и «Дороже бюджета»", async () => {
    const created = await createGame({ budget: 1500 });
    await joinAll(created.game.id);
    const drawn = await call<SantaView>(
      "POST",
      gamePath(created.game.id, "/draw"),
      DEMO_USER_ID,
    );
    const ward = drawn.me?.ward;
    expect(ward).toBeTruthy();
    const items = db.snapshot()?.wishlistItems[ward?.id ?? ""] ?? [];
    const active = items.filter((item) => item.status === "active");
    expect(ward?.wishlist).toHaveLength(active.length);
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const item of ward?.wishlist ?? []) {
      const product = byId.get(item.productId ?? "");
      expect(item.priceMin).toBe(product?.priceMin ?? null);
      expect(item.overBudget).toBe(
        item.priceMin !== null && item.priceMin > 1500,
      );
    }
    expect(ward?.overBudgetCount).toBe(
      ward?.wishlist.filter((item) => item.overBudget).length,
    );
  });
});

describe("жеребьёвка по дате (POST /santa/tick)", () => {
  it("до даты — ничего, дата наступила — жеребьёвка, повтор — ничего", async () => {
    const drawAt = new Date(NOW + HOUR).toISOString();
    const { game } = await createGame({ drawMode: "date", drawAt });
    await joinAll(game.id);
    expect(await call<SantaTickResult>("POST", "/santa/tick", null)).toEqual({
      drawn: [],
      failed: [],
    });
    clock.advance(2 * HOUR);
    bus.events.length = 0;
    const result = await call<SantaTickResult>("POST", "/santa/tick", null);
    expect(result).toEqual({ drawn: [game.id], failed: [] });
    expect(db.snapshot()?.santaGames[game.id]?.status).toBe("drawn");
    expect(triggers("santa:drawn")).toHaveLength(1);
    expect(await call<SantaTickResult>("POST", "/santa/tick", null)).toEqual({
      drawn: [],
      failed: [],
    });
  });

  it("R08: провести нельзя — одна отметка и один тост за 10 проходов, вступил третий — жеребьёвка", async () => {
    const drawAt = new Date(NOW + HOUR).toISOString();
    const { game } = await createGame({ drawMode: "date", drawAt });
    await joinAll(game.id, ["u_azamat"]);
    clock.advance(2 * HOUR);
    bus.events.length = 0;
    const reason = "Нужно хотя бы 3 участника — позови ещё друзей";
    const first = await call<SantaTickResult>("POST", "/santa/tick", null);
    expect(first).toEqual({ drawn: [], failed: [{ id: game.id, reason }] });
    for (let pass = 0; pass < 9; pass += 1) {
      clock.advance(15_000);
      expect(await call<SantaTickResult>("POST", "/santa/tick", null)).toEqual({
        drawn: [],
        failed: [],
      });
    }
    const stored = db.snapshot()?.santaGames[game.id];
    expect(stored?.status).toBe("gathering");
    expect(stored?.assignments).toBeUndefined();
    expect(stored?.drawFailed).toEqual({
      at: new Date(NOW + 2 * HOUR).toISOString(),
      reason,
    });
    expect(bus.events.filter((event) => event.type === "toast")).toEqual([
      {
        type: "toast",
        text: `Жеребьёвка по дате в «${GAME.title}» не прошла: ${reason}`,
        forUserId: DEMO_USER_ID,
      },
    ]);
    // Отметку видят все участники, причину — только организатор (S05);
    // пар нет ни у кого.
    for (const userId of [DEMO_USER_ID, "u_azamat"]) {
      const view = await call<SantaView>("GET", gamePath(game.id), userId);
      expect(view.drawFailed).toEqual(
        userId === DEMO_USER_ID
          ? stored?.drawFailed
          : { at: stored?.drawFailed?.at },
      );
      expect(view.me?.ward).toBeNull();
      expect(view.game).not.toHaveProperty("drawFailed");
      expect(JSON.stringify(view)).not.toContain("assignments");
    }
    const summary = (
      await call<SantaSummary[]>("GET", "/santa", "u_azamat")
    ).find((item) => item.game.id === game.id);
    expect(summary?.drawFailed).toEqual({ at: stored?.drawFailed?.at });

    // Вступил третий — отметка снята, следующий проход провёл жеребьёвку.
    const joined = await call<SantaView>(
      "POST",
      gamePath(game.id, "/join"),
      "u_nurai",
    );
    expect(joined.drawFailed).toBeNull();
    expect(await call<SantaTickResult>("POST", "/santa/tick", null)).toEqual({
      drawn: [game.id],
      failed: [],
    });
  });

  it("R08: отметку снимают правка, выход и «Убрать»", async () => {
    const drawAt = new Date(NOW + HOUR).toISOString();
    const { game } = await createGame({ drawMode: "date", drawAt });
    await joinAll(game.id, ["u_azamat"]);
    clock.advance(2 * HOUR);
    const failedNow = async () => {
      await call("POST", "/santa/tick", null);
      return (await call<SantaView>("GET", gamePath(game.id), DEMO_USER_ID))
        .drawFailed;
    };
    expect(await failedNow()).not.toBeNull();
    const patched = await call<SantaView>(
      "PATCH",
      gamePath(game.id),
      DEMO_USER_ID,
      { title: "Офис" },
    );
    expect(patched.drawFailed).toBeNull();
    expect(await failedNow()).not.toBeNull();
    const left = await call<SantaView>(
      "POST",
      gamePath(game.id, "/leave"),
      "u_nurai",
    );
    expect(left.drawFailed).toBeNull();
    expect(await failedNow()).not.toBeNull();
    const removed = await call<SantaView>(
      "DELETE",
      gamePath(game.id, "/members/u_daniyar"),
      DEMO_USER_ID,
    );
    expect(removed.drawFailed).toBeNull();
    // Что убрали, знает только сам убранный (Z01).
    expect(removed.removed).toBeUndefined();
    const own = await call<SantaView>("GET", gamePath(game.id), "u_daniyar");
    expect(own.removed).toBe(true);
    expect(own.role).toBe("guest");
  });
});

describe("S04: передать роль организатора", () => {
  const handOver = (id: string, by: string, userId: unknown) =>
    call<SantaView>("POST", gamePath(id, "/owner"), by, { userId });
  const toasts = () =>
    bus.events.flatMap((event) => (event.type === "toast" ? [event] : []));

  it("до жеребьёвки: новый — owner и видит исключения, прежний — участник и может выйти", async () => {
    const { game } = await createGame({
      exclusions: [["u_azamat", "u_daniyar"]],
    });
    await joinAll(game.id);
    const before = toasts().length;
    const after = await handOver(game.id, DEMO_USER_ID, "u_nurai");
    expect(after.role).toBe("participant");
    expect(after.game.ownerId).toBe("u_nurai");
    expect(after.game.exclusions).toEqual([]);
    expect(after.members[0]?.id).toBe("u_nurai");
    expect(toasts().slice(before)).toEqual([
      {
        type: "toast",
        text: "Теперь ты организатор игры «Офис, Новый год»",
        forUserId: "u_nurai",
      },
    ]);
    const forNew = await call<SantaView>("GET", gamePath(game.id), "u_nurai");
    expect(forNew.role).toBe("owner");
    expect(forNew.game.exclusions).toEqual([["u_azamat", "u_daniyar"]]);

    await expect(
      handOver(game.id, DEMO_USER_ID, "u_azamat"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const left = await call<SantaView>(
      "POST",
      gamePath(game.id, "/leave"),
      DEMO_USER_ID,
    );
    expect(left.role).toBe("guest");
    const drawn = await call<SantaView>(
      "POST",
      gamePath(game.id, "/draw"),
      "u_nurai",
    );
    expect(drawn.game.status).toBe("drawn");
  });

  it("не организатор — FORBIDDEN; себе, позванному, чужому — VALIDATION", async () => {
    const { game } = await createGame();
    await joinAll(game.id, ["u_azamat"]);
    const stranger = await newUser("Бакыт");
    const fails = (promise: Promise<unknown>, code: string) =>
      expect(promise).rejects.toMatchObject({ code });
    await fails(handOver(game.id, "u_azamat", DEMO_USER_ID), "FORBIDDEN");
    await fails(handOver(game.id, DEMO_USER_ID, DEMO_USER_ID), "VALIDATION");
    await fails(handOver(game.id, DEMO_USER_ID, "u_nurai"), "VALIDATION");
    await fails(handOver(game.id, DEMO_USER_ID, stranger.id), "VALIDATION");
    await fails(handOver(game.id, DEMO_USER_ID, undefined), "VALIDATION");
    const view = await call<SantaView>("GET", gamePath(game.id), DEMO_USER_ID);
    expect(view.game.ownerId).toBe(DEMO_USER_ID);
  });

  it("после жеребьёвки: пары те же, новый организатор видит только своего подопечного", async () => {
    const drawn = await drawnGame();
    const id = drawn.game.id;
    const assignments = structuredClone(
      db.snapshot()?.santaGames[id]?.assignments ?? {},
    );
    await handOver(id, DEMO_USER_ID, "u_daniyar");
    expect(db.snapshot()?.santaGames[id]?.assignments).toEqual(assignments);
    const views = [
      await call<SantaView>("GET", gamePath(id), "u_daniyar"),
      ...(await call<SantaSummary[]>("GET", "/santa", "u_daniyar")).filter(
        (summary) => summary.game.id === id,
      ),
    ];
    expect(views).toHaveLength(2);
    for (const view of views) {
      expect(view.role).toBe("owner");
      const json = JSON.stringify(view);
      expect(json).not.toContain("assignments");
      expect(json.split('"ward"').length - 1).toBeLessThanOrEqual(1);
    }
    expect((views[0] as SantaView).me?.ward?.id).toBe(assignments.u_daniyar);
  });
});

describe("боты в Санте", () => {
  const startBots = () => {
    const manual = createManualScheduler();
    const engine = createDefaultBotEngine({
      clock: server.deps.clock,
      db: server.deps.db,
      handle: (request) => server.handle(request),
      publish: bus.publish,
      random: createSeededRandom("santa-bots"),
      scheduler: manual.scheduler,
      settings,
      subscribe: bus.subscribe,
    });
    engine.start();
    return { engine, manual };
  };

  it("5 ботов вступают за ~10 с, двое без вишлиста собирают его", async () => {
    const { engine, manual } = startBots();
    const { game } = await createGame();
    await tick();
    expect(manual.tasks).toHaveLength(5);
    // «Нормально»: 2–10 с × темп бота (0.7–1.4).
    for (const { ms } of manual.tasks) {
      expect(ms).toBeGreaterThanOrEqual(2_000 * 0.7);
      expect(ms).toBeLessThanOrEqual(10_000 * 1.4);
    }
    await manual.runAll();
    const joined = await call<SantaView>(
      "GET",
      gamePath(game.id),
      DEMO_USER_ID,
    );
    expect(joined.members.every((m) => m.joined)).toBe(true);
    expect(joined.drawIssue).toBeNull();
    // Имя — в именительном, без рода (P11).
    expect(reports()).toContain("Азамат теперь в игре «Офис, Новый год»");
    expect(reports()).toContain("Нурай теперь в игре «Офис, Новый год»");
    const statuses = () =>
      Object.fromEntries(joined.members.map((m) => [m.id, m.hasWishlist]));
    expect(WITHOUT_WISHLIST.map((id) => statuses()[id])).toEqual([
      false,
      false,
    ]);

    // Собирают только те, у кого вишлиста не было: 20–60 с × темп.
    expect(manual.tasks).toHaveLength(2);
    for (const { ms } of manual.tasks) {
      expect(ms).toBeGreaterThanOrEqual(20_000 * 0.7);
      expect(ms).toBeLessThanOrEqual(60_000 * 1.4);
    }
    await manual.runAll();
    const ready = await call<SantaView>("GET", gamePath(game.id), DEMO_USER_ID);
    expect(ready.members.every((m) => m.hasWishlist)).toBe(true);
    expect(reports()).toContain("Тимур собрал вишлист");
    expect(reports()).toContain("Бекзат собрал вишлист");
    // Собранный вишлист — настоящий: 5–8 «Хочу», шеринг открыт.
    const snapshot = db.snapshot();
    for (const id of WITHOUT_WISHLIST) {
      const count = snapshot?.wishlistItems[id]?.length ?? 0;
      expect(count).toBeGreaterThanOrEqual(5);
      expect(count).toBeLessThanOrEqual(8);
      expect(snapshot?.wishlistMeta[id]?.shareUnlockedAt).toBeTruthy();
    }
    expect(manual.tasks).toHaveLength(0);
    engine.stop();
  });

  it("бот собирает вишлист в тот, что выбран в игре (spec-multi-wishlists §2.9)", async () => {
    const [botId = ""] = WITHOUT_WISHLIST;
    // Пустой «Новый год» у бота: при вступлении игра выберет его по
    // названию — туда же лягут и собранные «Хочу».
    const list = await call<{ id: string }>("POST", "/wishlists", botId, {
      name: "Новый год",
    });
    const { engine, manual } = startBots();
    const { game } = await createGame();
    await tick();
    await manual.runAll();
    await manual.runAll();
    const snapshot = db.snapshot();
    expect(snapshot?.santaGames[game.id]?.memberWishlists?.[botId]).toBe(
      list.id,
    );
    const items = snapshot?.wishlistItems[botId] ?? [];
    expect(items.length).toBeGreaterThanOrEqual(5);
    expect(items.every((item) => item.wishlistId === list.id)).toBe(true);
    const ready = await call<SantaView>("GET", gamePath(game.id), DEMO_USER_ID);
    expect(ready.members.find((m) => m.id === botId)?.hasWishlist).toBe(true);
    engine.stop();
  });

  it("после жеребьёвки боты вскрывают конверты и отмечают «Купил»", async () => {
    const { engine, manual } = startBots();
    const { game } = await createGame();
    await tick();
    await manual.runAll();
    // Сбор вишлистов — не мешает.
    await manual.runAll();
    bus.events.length = 0;
    await call("POST", gamePath(game.id, "/draw"), DEMO_USER_ID);
    await tick();
    expect(manual.tasks).toHaveLength(5);
    // Вскрыть — в течение минуты (× темп).
    for (const { ms } of manual.tasks) {
      expect(ms).toBeLessThanOrEqual(60_000 * 1.4);
    }
    await manual.runAll();
    const opened = await call<SantaView>(
      "GET",
      gamePath(game.id),
      DEMO_USER_ID,
    );
    expect(opened.openedCount).toBe(5);
    expect(opened.boughtCount).toBe(0);
    expect(manual.tasks).toHaveLength(5);
    for (const { ms } of manual.tasks) {
      expect(ms).toBeGreaterThanOrEqual(30_000 * 0.7);
      expect(ms).toBeLessThanOrEqual(120_000 * 1.4);
    }
    await manual.runAll();
    const bought = await call<SantaView>(
      "GET",
      gamePath(game.id),
      DEMO_USER_ID,
    );
    expect(bought.boughtCount).toBe(5);
    expect(bought.me?.bought).toBe(false);
    expect(reports()).toContain("Данияр купил подарок в «Офис, Новый год»");
    expect(reports()).toContain("Нурай купила подарок в «Офис, Новый год»");
    // В ленте — ни слова о том, кому.
    expect(reports()).toHaveLength(5);
    engine.stop();
  });

  it("жеребьёвка по дате тоже будит ботов", async () => {
    const { engine, manual } = startBots();
    const drawAt = new Date(NOW + HOUR).toISOString();
    const { game } = await createGame({ drawMode: "date", drawAt });
    await tick();
    await manual.runAll();
    await manual.runAll();
    clock.advance(2 * HOUR);
    await call("POST", "/santa/tick", null);
    await tick();
    expect(manual.tasks).toHaveLength(5);
    await manual.runAll();
    const view = await call<SantaView>("GET", gamePath(game.id), DEMO_USER_ID);
    expect(view.openedCount).toBe(5);
    engine.stop();
  });

  it("«Выкл» — боты не вступают", async () => {
    const { engine, manual } = startBots();
    settings.update({ botSpeed: "off" });
    await createGame();
    await tick();
    expect(manual.tasks).toHaveLength(0);
    engine.stop();
  });
});

// S05: исключения и причины с именами — только организатору. Игра на 6 с
// двумя исключениями: Азамат не дарит организатору и Нурай. Пока в игре
// все шестеро, пары сходятся; Данияр и Тимур вышли — Азамату некому
// дарить, жеребьёвка по дате не прошла.
describe("исключения и причины — только организатору (S05)", () => {
  const PAIRS: Array<[string, string]> = [
    ["u_azamat", DEMO_USER_ID],
    ["u_azamat", "u_nurai"],
  ];
  // id обеих сторон исключения рядом — так пара выглядит в JSON.
  const pairTexts = PAIRS.flatMap(([a, b]) => [
    JSON.stringify([a, b]),
    JSON.stringify([b, a]),
  ]);

  const expectHidden = (view: SantaSummary | SantaView, reason: string) => {
    expect(view.role).not.toBe("owner");
    expect(view.game.exclusions).toEqual([]);
    expect(view.drawIssue).toBeNull();
    if (view.drawFailed) {
      expect(view.drawFailed).not.toHaveProperty("reason");
    }
    const json = JSON.stringify(view);
    for (const text of pairTexts) expect(json).not.toContain(text);
    expect(json).not.toContain(reason);
    expect(json).not.toContain("некому дарить");
    expect(json).not.toContain("Азамату");
  };

  it("участник, позванный, чужой и гость без профиля — без исключений, drawIssue и причины", async () => {
    const drawAt = new Date(NOW + HOUR).toISOString();
    const { game } = await createGame({
      exclusions: PAIRS,
      drawMode: "date",
      drawAt,
    });
    const id = game.id;
    await joinAll(id, ["u_azamat", "u_nurai", "u_daniyar", "u_timur"]);
    const ownerBefore = await call<SantaView>(
      "GET",
      gamePath(id),
      DEMO_USER_ID,
    );
    expect(ownerBefore.game.exclusions).toHaveLength(2);
    expect(ownerBefore.drawIssue).toBeNull();

    // Двое вышли — из вступивших троих пары не сходятся.
    await call("POST", gamePath(id, "/leave"), "u_daniyar");
    await call("POST", gamePath(id, "/leave"), "u_timur");
    clock.advance(2 * HOUR);
    const tick = await call<SantaTickResult>("POST", "/santa/tick", null);
    const reason = "Слишком много исключений: Азамату некому дарить";
    expect(tick.failed).toEqual([{ id, reason }]);

    // Организатору — всё на месте.
    const owner = await call<SantaView>("GET", gamePath(id), DEMO_USER_ID);
    expect(owner.game.exclusions).toEqual(PAIRS);
    expect(owner.drawIssue).toBe(reason);
    expect(owner.drawFailed).toEqual({
      at: new Date(NOW + 2 * HOUR).toISOString(),
      reason,
    });
    expect(
      owner.members.every((m) => "hasWishlist" in m && "opened" in m),
    ).toBe(true);
    const [ownerSummary] = await call<SantaSummary[]>(
      "GET",
      "/santa",
      DEMO_USER_ID,
    );
    expect(ownerSummary?.drawFailed?.reason).toBe(reason);
    expect(ownerSummary?.game.exclusions).toEqual(PAIRS);

    // Участник (и сам Азамат), позванный — во всех ответах.
    const stranger = await newUser("Бермет");
    for (const userId of ["u_nurai", "u_azamat", "u_bekzat"]) {
      const views: Array<SantaSummary | SantaView> = [
        await call<SantaView>("GET", gamePath(id), userId),
        ...(await call<SantaSummary[]>("GET", "/santa", userId)),
      ];
      for (const view of views) {
        expectHidden(view, reason);
        expect(view.drawFailed?.at).toBe(owner.drawFailed?.at);
      }
    }
    const repeat = await call<SantaView>(
      "POST",
      gamePath(id, "/join"),
      "u_nurai",
    );
    expectHidden(repeat, reason);

    // Чужой с профилем и гость по ссылке без профиля (X07): у людей —
    // только профиль и joined.
    for (const userId of [stranger.id, null]) {
      const view = await call<SantaView>("GET", gamePath(id), userId);
      expect(view.role).toBe("guest");
      expectHidden(view, reason);
      expect(view.members.map((member) => Object.keys(member).sort())).toEqual(
        view.members.map(() => [
          "avatarColor",
          "id",
          "isBot",
          "joined",
          "name",
        ]),
      );
    }
  });
});

// Несколько вишлистов (spec-multi-wishlists §2.9, §5.3, L07): Санта видит
// вишлист, который участник выбрал в игре. Полный набор — в
// backend/test/contract/santa.test.ts (мок и сервер).
describe("выбранный вишлист (L07)", () => {
  const createList = (userId: string, body: Record<string, unknown>) =>
    call<Wishlist>("POST", "/wishlists", userId, body);
  const defaultIdOf = async (userId: string) =>
    (await call<WishlistsResponse>("GET", "/wishlists", userId)).lists.find(
      (list) => list.isDefault,
    )?.id ?? "";
  const wishIn = (
    userId: string,
    title: string,
    wishlistId: string,
    priceMin = 500,
  ) => call("POST", "/wishlist/items", userId, { title, priceMin, wishlistId });
  const titlesOf = (view: SantaView) =>
    (view.me?.ward?.wishlist ?? [])
      .map((item) => item.custom?.title ?? "")
      .sort();

  // Игра на троих по ссылке: организатор, Азамат и Нурай с «Новым годом».
  const setup = async () => {
    const owner = await newUser("Айгерим");
    const azamat = await newUser("Азамат");
    const nurai = await newUser("Нурай");
    const newYear = await createList(nurai.id, { name: "Новый год" });
    await createList(nurai.id, { name: "Для дома" });
    const created = await call<SantaView>("POST", "/santa", owner.id, {
      ...GAME,
      participantIds: [],
    });
    const id = created.game.id;
    await call("POST", gamePath(id, "/join"), azamat.id);
    const joined = await call<SantaView>(
      "POST",
      gamePath(id, "/join"),
      nurai.id,
    );
    return { owner, azamat, nurai, newYear, created, joined, id };
  };
  const santaOf = async (id: string, callers: User[], wardId: string) => {
    for (const caller of callers) {
      const view = await call<SantaView>("GET", gamePath(id), caller.id);
      if (view.me?.ward?.id === wardId) return caller;
    }
    throw new Error("Санта не найден");
  };

  it("при вступлении — «Новый год»; Санта видит только его; смена после жеребьёвки и удаление вишлиста", async () => {
    const { owner, azamat, nurai, newYear, created, joined, id } =
      await setup();
    // У организатора один «Общий» — поля нет, ответ прежний.
    expect(created.me).not.toHaveProperty("wishlist");
    expect(joined.me?.wishlist).toEqual({ id: newYear.id, name: "Новый год" });
    const generalId = await defaultIdOf(nurai.id);
    expect((await db.read()).santaGames[id]?.memberWishlists).toEqual({
      [owner.id]: await defaultIdOf(owner.id),
      [azamat.id]: await defaultIdOf(azamat.id),
      [nurai.id]: newYear.id,
    });
    await wishIn(nurai.id, "Свитер", newYear.id);
    await wishIn(nurai.id, "Книга", generalId);
    await call("POST", gamePath(id, "/draw"), owner.id);
    const santa = await santaOf(id, [owner, azamat], nurai.id);
    const letter = await call<SantaView>(
      "POST",
      gamePath(id, "/open"),
      santa.id,
    );
    expect(titlesOf(letter)).toEqual(["Свитер"]);
    // Выбор — только мне: ни Санте, ни организатору id вишлиста не уходит.
    for (const caller of [owner, azamat]) {
      const view = await call<SantaView>("GET", gamePath(id), caller.id);
      expect(JSON.stringify(view)).not.toContain(newYear.id);
      expect(view.game).not.toHaveProperty("memberWishlists");
    }

    const switched = await call<SantaView>(
      "POST",
      gamePath(id, "/wishlist"),
      nurai.id,
      { wishlistId: generalId },
    );
    expect(switched.me?.wishlist).toEqual({
      id: generalId,
      name: DEFAULT_WISHLIST_NAME,
    });
    expect(
      titlesOf(await call<SantaView>("GET", gamePath(id), santa.id)),
    ).toEqual(["Книга"]);

    await call("POST", gamePath(id, "/wishlist"), nurai.id, {
      wishlistId: newYear.id,
    });
    await call("DELETE", `/wishlists/${newYear.id}`, nurai.id);
    expect(
      titlesOf(await call<SantaView>("GET", gamePath(id), santa.id)),
    ).toEqual(["Книга", "Свитер"]);
    expect(
      (await call<SantaView>("GET", gamePath(id), nurai.id)).me?.wishlist,
    ).toEqual({ id: generalId, name: DEFAULT_WISHLIST_NAME });

    // Чужой вишлист — NOT_FOUND, не участник — FORBIDDEN.
    await expect(
      call("POST", gamePath(id, "/wishlist"), azamat.id, {
        wishlistId: generalId,
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    const stranger = await newUser("Бермет");
    await expect(
      call("POST", gamePath(id, "/wishlist"), stranger.id, {
        wishlistId: await defaultIdOf(stranger.id),
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  // На сервере даты смены пока нет (нужна колонка santa_members), поэтому
  // тест — только мока; outsideList проверяет контракт.
  it("OR07: сменил вишлист после жеребьёвки — в письме дата, купленное из старого помечено", async () => {
    const { owner, azamat, nurai, newYear, id } = await setup();
    await wishIn(nurai.id, "Свитер", newYear.id);
    await wishIn(nurai.id, "Книга", await defaultIdOf(nurai.id));
    // До жеребьёвки смена письмо не меняет — даты нет.
    await call("POST", gamePath(id, "/wishlist"), nurai.id, {
      wishlistId: await defaultIdOf(nurai.id),
    });
    await call("POST", gamePath(id, "/wishlist"), nurai.id, {
      wishlistId: newYear.id,
    });
    await call("POST", gamePath(id, "/draw"), owner.id);
    const santa = await santaOf(id, [owner, azamat], nurai.id);
    const letter = await call<SantaView>(
      "POST",
      gamePath(id, "/open"),
      santa.id,
    );
    expect(letter.me?.ward).not.toHaveProperty("listUpdatedAt");
    const sweater = letter.me?.ward?.wishlist.find(
      (item) => item.custom?.title === "Свитер",
    );
    await call("POST", gamePath(id, "/bought"), santa.id, {
      itemKey: sweater?.key,
    });
    await call("POST", gamePath(id, "/wishlist"), nurai.id, {
      wishlistId: await defaultIdOf(nurai.id),
    });
    const after = await call<SantaView>("GET", gamePath(id), santa.id);
    expect(after.me?.ward?.listUpdatedAt).toBe(new Date(NOW).toISOString());
    expect(
      after.me?.ward?.wishlist.map((item) => [
        item.custom?.title,
        item.outsideList ?? false,
      ]),
    ).toEqual([
      ["Книга", false],
      ["Свитер", true],
    ]);
    // Название и id вишлиста — нигде в письме.
    expect(JSON.stringify(after.me?.ward)).not.toContain(newYear.id);
  });

  it("статус — по выбранному: 5 желаний в «Общем», 0 в «Новом годе» — без вишлиста", async () => {
    const { owner, nurai, id } = await setup();
    const generalId = await defaultIdOf(nurai.id);
    for (let index = 1; index <= 5; index += 1) {
      await wishIn(nurai.id, `Общее ${index}`, generalId);
    }
    const member = async () =>
      (await call<SantaView>("GET", gamePath(id), owner.id)).members.find(
        (entry) => entry.id === nurai.id,
      );
    expect(await member()).toMatchObject({
      hasWishlist: false,
      wishesInBudget: 0,
    });
    await call("POST", gamePath(id, "/wishlist"), nurai.id, {
      wishlistId: generalId,
    });
    expect(await member()).toMatchObject({
      hasWishlist: true,
      wishesInBudget: 5,
    });
  });
});
