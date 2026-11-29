import type { Product } from "@swipeit/core/api/catalog/types";
import type { SantaView } from "@swipeit/core/api/santa/types";
import type {
  WishlistResponse,
  WishlistsResponse,
} from "@swipeit/core/api/wishlist/types";

import type { Client, Person } from "./client";
import { findNameLeaks } from "./privacy";

// Репетиция с несколькими вишлистами (auto-tasks-metrics-2 M17): то, что
// изменилось больше всего, — Санта по выбранному вишлисту, копии и брони по
// ключу. Вторая игра из тех же профилей после основной: шесть человек.
//   - организатор — с главным («Мои желания», до 0017 — «Общий»);
//   - трое создают «Новый год» с 3 желаниями в бюджете и вступают с ним;
//   - один — с пустым «Новым годом» и полным главным;
//   - один копирует желание в два вишлиста и вступает с главным.
// Функция выключена на сервере (POST /wishlists → 403) — «пропущено».

export type MultiStep = {
  api: Client;
  begin: (name: string) => void;
  budget: number;
  // Что купили в основной игре: подопечный → ключи желаний (брони Сант).
  boughtKeys: ReadonlyMap<string, ReadonlySet<string>>;
  check: (title: string, ok: boolean, detail?: string) => boolean;
  exchangeDate: string;
  log: (line: string) => void;
  must: (title: string, ok: boolean, detail?: string) => void;
  opsToken?: string;
  // Профили с 3 желаниями в бюджете в главном (шаг 3), без убранного.
  people: readonly Person[];
};

export const MULTI_PEOPLE = 6;
const TITLE = "Офис: репетиция, вишлисты";

// Названия — у каждого своё, с номером в скобках: «Новый год [1]» не
// подстрока «Новый год [12]». По ним ищем утечку в чужих ответах.
const listName = (index: number) => `Новый год [${index}]`;
const copyName = (index: number, part: string) => `Копии [${index}${part}]`;

export const runMultiWishlists = async (step: MultiStep): Promise<void> => {
  const { api, check, must, budget } = step;
  step.begin("10.1 Несколько вишлистов: Санта по выбранному вишлисту");
  if (step.people.length < MULTI_PEOPLE) {
    step.log(
      `  пропущено: нужно ${MULTI_PEOPLE} человек с желаниями — запусти с --people 8 и больше`,
    );
    return;
  }
  const [owner, a, b, c, empty, copier] = step.people as [
    Person,
    Person,
    Person,
    Person,
    Person,
    Person,
  ];
  const withNewYear = [a, b, c];
  const players = [owner, a, b, c, empty, copier];
  const names = new Map<string, string[]>();
  const own = (person: Person, name: string) =>
    names.set(person.id, [...(names.get(person.id) ?? []), name]);

  // Включено ли на сервере: первый же новый вишлист.
  const probe = await api.call<{ id: string }>(a, "POST", "/wishlists", {
    body: { name: listName(1) },
    expect: [403],
  });
  if (probe.status === 403) {
    step.log("  пропущено: функция выключена на сервере");
    return;
  }
  must("POST /wishlists — вишлист создан", probe.ok, `статус ${probe.status}`);
  own(a, listName(1));
  const listOf = new Map<string, string>([[a.id, probe.body.id]]);
  for (const [index, person] of [b, c, empty].entries()) {
    const name = listName(index + 2);
    const created = await api.call<{ id: string }>(
      person,
      "POST",
      "/wishlists",
      { body: { name } },
    );
    if (created.ok) {
      listOf.set(person.id, created.body.id);
      own(person, name);
    }
  }
  must("у четверых — свой «Новый год»", listOf.size === 4, `${listOf.size}`);

  // Трое — по 3 желания в бюджете в «Новый год» (⋮ на карточке).
  const filters = JSON.stringify({
    budget: { min: 0, max: budget },
    categories: [],
    marketplaces: [],
  });
  let filled = 0;
  for (const person of withNewYear) {
    const feed = await api.call<{ items: Product[] }>(
      person,
      "GET",
      "/catalog/feed",
      { query: { limit: "30", filters } },
    );
    const fit = (feed.body.items ?? []).filter(
      (product) => product.priceMin <= budget,
    );
    const wishlistId = listOf.get(person.id) ?? "";
    for (const product of fit.slice(0, 3)) {
      await api.call(person, "POST", "/swipes", {
        body: {
          productId: product.id,
          decision: "like",
          context: { kind: "self" },
          wishlistId,
        },
      });
    }
    const list = await api.call<WishlistResponse>(person, "GET", "/wishlist", {
      query: { list: wishlistId },
    });
    if (
      list.body.items?.filter((item) => item.status === "active").length === 3
    ) {
      filled += 1;
    }
  }
  check("в «Новый год» по 3 желания у троих", filled === 3, `${filled} из 3`);

  // Копия в два вишлиста — порог «5 желаний» не растёт (разные подарки).
  const before = await api.call<WishlistResponse>(copier, "GET", "/wishlist");
  const source = before.body.items?.find((item) => item.status === "active");
  const copies: string[] = [];
  for (const part of ["а", "б"]) {
    const name = copyName(6, part);
    const created = await api.call<{ id: string }>(
      copier,
      "POST",
      "/wishlists",
      { body: { name } },
    );
    if (!created.ok || !source) continue;
    own(copier, name);
    const copy = await api.call(copier, "POST", "/wishlist/items/:id/copy", {
      params: { id: source.id },
      body: { wishlistId: created.body.id },
    });
    if (copy.ok) copies.push(created.body.id);
  }
  const after = await api.call<WishlistResponse>(copier, "GET", "/wishlist");
  check(
    "копия в два вишлиста: wishCount не вырос",
    copies.length === 2 && after.body.wishCount === before.body.wishCount,
    `копий ${copies.length}, было ${before.body.wishCount}, стало ${after.body.wishCount}`,
  );

  // Игра: организатор и копирующий — с главным, остальные — со своим.
  const created = await api.call<SantaView>(owner, "POST", "/santa", {
    body: {
      title: TITLE,
      budget,
      exchangeDate: step.exchangeDate,
      drawMode: "manual",
      participantIds: [],
    },
  });
  must("POST /santa — вторая игра", created.ok, `статус ${created.status}`);
  const gameId = created.body.game.id;
  const params = { id: gameId };
  const link = await api.call<{ code: string }>(owner, "POST", "/share-links", {
    body: { kind: "santa", targetId: gameId },
  });
  must("ссылка на вторую игру", link.ok && Boolean(link.body.code));
  let joined = 0;
  for (const person of [a, b, c, empty, copier]) {
    const wishlistId = listOf.get(person.id);
    const join = await api.call<SantaView>(person, "POST", "/santa/:id/join", {
      params,
      body: wishlistId ? { wishlistId } : {},
    });
    if (join.ok && join.body.role === "participant") joined += 1;
  }
  must("вступили пятеро", joined === 5, `${joined}`);

  // До жеребьёвки: «вишлист готов» — по выбранному.
  const gathering = await api.call<SantaView>(owner, "GET", "/santa/:id", {
    params,
  });
  const ready = gathering.body.members.filter((member) => member.hasWishlist);
  check(
    "у организатора «с вишлистом» — 5 из 6, у «пустого Нового года» — нет",
    ready.length === 5 && !ready.some((member) => member.id === empty.id),
    `${ready.length}`,
  );
  const liveLine =
    "6 участников, с вишлистом 5, из них 3+ желания в бюджете — 5";
  if (step.opsToken) {
    const report = await api.raw(
      "/v1/ops/report?days=1&internal=1",
      step.opsToken,
    );
    check(
      `«Сейчас» по выбранному: «${liveLine}»`,
      report.text.includes(liveLine),
    );
  }

  // Жеребьёвка и письма.
  const draw = await api.call<SantaView>(owner, "POST", "/santa/:id/draw", {
    params,
  });
  must("жеребьёвка второй игры", draw.ok, `статус ${draw.status}`);
  const wardOf = new Map<string, string>();
  const letters = new Map<string, SantaView>();
  for (const person of players) {
    const opened = await api.call<SantaView>(
      person,
      "POST",
      "/santa/:id/open",
      {
        params,
      },
    );
    const ward = opened.body.me?.ward;
    if (opened.ok && ward) {
      wardOf.set(person.id, ward.id);
      letters.set(person.id, opened.body);
    }
  }
  must("письма вскрыли все шестеро", wardOf.size === 6, `${wardOf.size}`);
  const santaOf = new Map([...wardOf].map(([santa, ward]) => [ward, santa]));
  const byId = new Map(players.map((person) => [person.id, person]));
  const emptySanta = byId.get(santaOf.get(empty.id) ?? "") as Person;
  // Своя бронь из основной игры остаётся в письме («Купил: …») — не в счёт.
  const emptyLetter = letters.get(emptySanta.id)?.me?.ward?.wishlist;
  check(
    "Санта «пустого Нового года» видит пустое письмо",
    emptyLetter?.filter((wish) => !wish.reservedByMe).length === 0,
    `желаний ${emptyLetter?.length ?? "—"}`,
  );

  // Санта одного из «Нового года»: желание из невыбранного «Общего» —
  // NOT_FOUND, из письма — покупка.
  const ward = a;
  const santa = byId.get(santaOf.get(ward.id) ?? "") as Person;
  const general = await api.call<WishlistResponse>(ward, "GET", "/wishlist");
  const taken = step.boughtKeys.get(ward.id) ?? new Set<string>();
  const generalKeys = (general.body.items ?? [])
    .filter(
      (item) => item.status === "active" && item.source.kind === "product",
    )
    .map((item) =>
      item.source.kind === "product" ? item.source.productId : "",
    );
  // Не в «Новом годе» и без брони основной игры: своя бронь Санты
  // осталась бы своей и без проверки вишлиста.
  const inLetter = new Set(
    (letters.get(santa.id)?.me?.ward?.wishlist ?? []).map((wish) => wish.key),
  );
  const outside = generalKeys.find(
    (key) => !taken.has(key) && !inLetter.has(key),
  );
  const wrong = await api.call(santa, "POST", "/santa/:id/bought", {
    params,
    body: { bought: true, itemKey: outside ?? "" },
    expect: [404],
  });
  check(
    "желание из невыбранного вишлиста — 404 NOT_FOUND",
    Boolean(outside) && wrong.status === 404 && wrong.code === "NOT_FOUND",
    `статус ${wrong.status} ${wrong.code ?? ""}`,
  );
  const letterItem = letters
    .get(santa.id)
    ?.me?.ward?.wishlist.find((wish) => !wish.reserved && !wish.overBudget);
  const bought = await api.call<SantaView>(santa, "POST", "/santa/:id/bought", {
    params,
    body: { bought: true, itemKey: letterItem?.key ?? "" },
  });
  check(
    "Санта купил желание из выбранного вишлиста",
    Boolean(letterItem) && bought.ok && bought.body.me?.bought === true,
    `статус ${bought.status}`,
  );

  // Подопечный после жеребьёвки переключил игру на главный вишлист («Мои
  // желания»): Санта сразу видит его, «Купил» остался.
  const lists = await api.call<WishlistsResponse>(ward, "GET", "/wishlists");
  const generalId = lists.body.lists?.find((list) => list.isDefault)?.id ?? "";
  const switched = await api.call(ward, "POST", "/santa/:id/wishlist", {
    params,
    body: { wishlistId: generalId },
  });
  const seen = await api.call<SantaView>(santa, "GET", "/santa/:id", {
    params,
  });
  const letterKeys = new Set(
    (seen.body.me?.ward?.wishlist ?? []).map((wish) => wish.key),
  );
  check(
    "смена вишлиста после жеребьёвки: Санта видит главный вишлист, «Купил» остался",
    switched.ok &&
      generalKeys.length > 0 &&
      generalKeys.every((key) => letterKeys.has(key)) &&
      seen.body.me?.bought === true,
    `статус ${switched.status}`,
  );

  // Названия вишлистов — только владельцу: ни в ответах игры другим, ни в
  // отчёте владельца.
  const leaks = players.flatMap((person) => {
    const foreign = players
      .filter((other) => other.id !== person.id)
      .flatMap((other) => names.get(other.id) ?? []);
    return findNameLeaks(
      api
        .receivedBy(person.id)
        .filter(({ route }) => route.startsWith("/santa")),
      foreign,
    ).map((leak) => `${person.name}: ${leak.path}`);
  });
  check(
    "в ответах игры другим участникам нет названий вишлистов",
    leaks.length === 0,
    leaks.slice(0, 3).join("; "),
  );

  if (!step.opsToken) {
    step.log("  отчёт пилота пропущен: нет --ops-token");
    return;
  }
  const pilot = await api.raw(
    `/v1/ops/report?pilot=1&internal=1&game=${encodeURIComponent(link.body.code)}`,
    step.opsToken,
  );
  const lines = [
    "к жеребьёвке: с вишлистом 5 из 6 (83%), 3+ желания в бюджете 5 из 6 (83%)",
    "Санта открыл письмо — у подопечного 3+ в бюджете: 5 из 6 (83%), ничего в бюджете: 1",
    "купили 1 из 6 (17%), из них до обмена 1, из вишлиста подопечного 1",
  ];
  for (const line of lines) {
    check(`в отчёте пилота «${line}»`, pilot.text.includes(line));
  }
  const allNames = [...names.values()].flat();
  check(
    "в отчёте пилота нет названий вишлистов и игры",
    pilot.status === 200 &&
      ![...allNames, TITLE].some((name) => pilot.text.includes(name)),
    `статус ${pilot.status}`,
  );
};
