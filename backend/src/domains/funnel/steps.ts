import { CLIENT_FUNNEL_STEPS } from "@swipeit/core/api/funnel";
import { toDateKey } from "@swipeit/core/format";
import { and, eq, sql } from "drizzle-orm";

import type { Tx } from "../../context";
import { funnelDaily, plans, users } from "../../db/schema";

// Воронка (auto-tasks P09, PRD §4 «найти, что в идее не работает»): где
// люди отваливаются. Шаги планов и Санты подключают B10 и B11.
export const FUNNEL_STEPS = [
  "profile_created",
  // metrics-2 M19: удалил профиль — и физически, и строкой без личного.
  // Счётчик дня без id: удалённых иначе не видно вовсе.
  "profile_deleted",
  "first_swipe",
  "share_unlocked",
  "wishlist_shared",
  "guest_opened",
  "reservation_created",
  "guest_first_swipe",
  // Петля (Q01): гость отправил свой вишлист; ссылка владельца дошла до
  // другого профиля; на вишлист владельца впервые забронировали.
  "guest_shared",
  "share_reached",
  "reservation_received",
  "plan_created",
  "plan_decided",
  "ward_empty",
  // Q02: «Выбери подарок сам» по человеку.
  "pick_created",
  "pick_opened",
  "pick_answered",
  // Q02: планы — вступил по человеку, старт и решение — по плану.
  "plan_joined",
  "plan_started_group",
  "plan_decided_group",
  // Q02: Санта по человеку; жеребьёвка — по игре.
  "santa_created",
  // metrics-3 M22: открыл приглашение в игру — с профилем раз на человека;
  // без профиля — каждый раз, счётчиком дня без id.
  "santa_invite_opened",
  "santa_invite_opened_anon",
  "santa_joined",
  "envelope_opened",
  "santa_bought",
  "santa_drawn_group",
  // Q02: исход вишлиста — подарили то, что бронировали.
  "gift_given_reserved",
  // Q03: цели PRD §4 и §7.4 в цифрах.
  "first_swipe_10s",
  // M07: знаменатель first_swipe_10s — первый свайп у профилей из ленты и по
  // ссылке на вишлист (бронь и приглашения свайпают позже по другой причине).
  "first_swipe_feed",
  "swipes_20",
  "share_with_birthday",
  // R06: участник игры Санты собрал три желания — его Санте есть из чего.
  "santa_member_wishlist",
  // R08: жеребьёвка по дате не прошла — один раз на отметку.
  "santa_draw_failed",
  // R05: организатор убрал участника после жеребьёвки.
  "santa_removed_after_draw",
  // R04: жеребьёвка в игре, где есть тёзки (двойник с другого телефона?).
  "santa_drawn_with_namesakes",
  // S10: бот отправил уведомление — только число, без текста и адресата.
  "notification_sent",
  // M04: Санта отметил «Купил» желанием из вишлиста подопечного, не «Другое».
  "santa_bought_from_wishlist",
  // M06: заходил в этот день — +1 за каждый день человека (разные люди за
  // день); вернулся на следующий день и позже, через 7 дней и позже.
  "active_day",
  "returned_d1",
  "returned_d7",
  // M10: привязал Telegram к своему профилю; вошёл в уже привязанный с
  // другого телефона или после «Сессия закончилась»; пустой профиль телефона
  // при таком входе — дубль, он удаляется (BACKEND §3.3, решение PM 29.11):
  // не «удалил профиль», и в «новых профилях» он снят (uncountCreated).
  "telegram_linked",
  "telegram_restored",
  "profile_merged",
  // spec-multi-wishlists §5.5: создал первый свой вишлист; отправил не
  // главный (до 0017 — «Общий»); «Хочу» из меню карточки в не-главный;
  // первое перемещение или копия желания. Нужны ли людям несколько
  // вишлистов (§5.4).
  "wishlist_list_created",
  "wishlist_list_shared",
  "deck_menu_to_list",
  "wishlist_item_moved",
  // R09: шаги клиента — POST /me/funnel.
  ...CLIENT_FUNNEL_STEPS,
] as const;

export type FunnelStep = (typeof FUNNEL_STEPS)[number];

// Шаг пройден впервые — +1 к счётчику дня, в той же транзакции, что и
// действие. Повтор у того же человека — ничего. В funnel_daily нет ни id, ни
// имён: какие шаги прошёл человек, знает только его строка users.
export const reachStep = async (
  tx: Tx,
  userId: string,
  step: FunnelStep,
  now: number,
  // Шаг другого человека (владельца вишлиста — Q01): его строку users может
  // держать его же запрос. Ждать её нельзя — два встречных запроса взяли бы
  // строки крест-накрест (deadlock). Занята — шаг засчитается в следующий
  // раз.
  { skipLocked = false }: { skipLocked?: boolean } = {},
): Promise<boolean> => {
  // Свой профиль команды (Q03) — ничего не считаем и не отмечаем: снял
  // пометку — шаг засчитается.
  const notYet = sql`not (${step} = any(${users.funnelSteps})) and not ${users.funnelInternal}`;
  const [first] = await tx
    .update(users)
    .set({ funnelSteps: sql`array_append(${users.funnelSteps}, ${step})` })
    .where(
      skipLocked
        ? sql`${users.id} = (
            select u.id from users u
            where u.id = ${userId} and not (${step} = any(u.funnel_steps))
              and not u.funnel_internal
            for update skip locked
          )`
        : and(eq(users.id, userId), notYet),
    )
    .returning({ id: users.id });
  if (!first) return false;
  await tx
    .insert(funnelDaily)
    .values({ day: toDateKey(now), step, count: 1 })
    .onConflictDoUpdate({
      target: [funnelDaily.day, funnelDaily.step],
      set: { count: sql`${funnelDaily.count} + 1` },
    });
  return true;
};

// Пустой профиль-дубль удаляется при входе через Telegram (BACKEND §3.3):
// человек уже посчитан своим первым профилем, поэтому его profile_created
// снимаем со счётчика того дня, когда дубль создан, — «новые профили» не
// считают человека дважды ни в воронке, ни в отчёте пилота. Только если шаг
// был засчитан (свой профиль команды не считался). Зовут до удаления строки.
export const uncountCreated = async (tx: Tx, userId: string) => {
  const [row] = await tx
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(
      and(
        eq(users.id, userId),
        sql`${"profile_created" satisfies FunnelStep} = any(${users.funnelSteps})`,
      ),
    )
    .limit(1);
  if (!row) return;
  await tx
    .update(funnelDaily)
    .set({ count: sql`${funnelDaily.count} - 1` })
    .where(
      and(
        eq(funnelDaily.day, toDateKey(row.createdAt.getTime())),
        eq(funnelDaily.step, "profile_created"),
        sql`${funnelDaily.count} > 0`,
      ),
    );
};

const countDay = (tx: Tx, step: FunnelStep, now: number) =>
  tx
    .insert(funnelDaily)
    .values({ day: toDateKey(now), step, count: 1 })
    .onConflictDoUpdate({
      target: [funnelDaily.day, funnelDaily.step],
      set: { count: sql`${funnelDaily.count} + 1` },
    });

// Событие без человека и без профиля (metrics-3 M22: открыли приглашение
// без профиля): +1 к счётчику дня. Запросы репетиции сюда не доходят.
export const countAnonymous = (tx: Tx, step: FunnelStep, now: number) =>
  countDay(tx, step, now);

// Свой профиль команды (Q03).
const isInternal = async (tx: Tx, userId: string) => {
  const [row] = await tx
    .select({ internal: users.funnelInternal })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return Boolean(row?.internal);
};

// Событие группы без человека (Q02): +1 к счётчику дня. Только для перехода,
// который случается один раз под FOR UPDATE строки (игра → drawn). Сделал
// его свой профиль команды — не считаем (Q03).
export const countEvent = async (
  tx: Tx,
  step: FunnelStep,
  now: number,
  initiatorId: string,
) => {
  if (await isInternal(tx, initiatorId)) return;
  await countDay(tx, step, now);
};

// Шаг плана — один раз на план (Q02), отметка в plans.funnel_steps; в
// счётчике дня id плана нет.
export const reachPlanStep = async (
  tx: Tx,
  planId: string,
  step: FunnelStep,
  now: number,
  initiatorId: string,
): Promise<boolean> => {
  if (await isInternal(tx, initiatorId)) return false;
  const [first] = await tx
    .update(plans)
    .set({ funnelSteps: sql`array_append(${plans.funnelSteps}, ${step})` })
    .where(
      and(eq(plans.id, planId), sql`not (${step} = any(${plans.funnelSteps}))`),
    )
    .returning({ id: plans.id });
  if (!first) return false;
  await countDay(tx, step, now);
  return true;
};

// Участник игры Санты дошёл до трёх активных желаний (R06) — в вишлисте,
// который видит его Санта в этой игре (spec-multi-wishlists §2.9, §5.5):
// santa_members.wishlist_id, пусто — главный (до 0017 — «Общий»). Строка
// без wishlist_id — тоже в главном. Зовут после того, как желание
// добавлено, и после смены вишлиста в игре.
export const checkSantaMemberWishlist = async (
  tx: Tx,
  userId: string,
  now: number,
) => {
  const { rows } = await tx.execute<{ reached: boolean }>(sql`
    select exists (
      select 1
      from santa_members m
      left join wishlists d on d.owner_id = m.user_id and d.is_default
      where m.user_id = ${userId} and m.state = 'joined'
        and (
          select count(*) from wishlist_items i
          where i.owner_id = m.user_id and i.status = 'active'
            and i.deleted_at is null
            and coalesce(i.wishlist_id, d.id)
              is not distinct from coalesce(m.wishlist_id, d.id)
        ) >= 3
    ) as reached
  `);
  if (rows[0]?.reached) {
    await reachStep(tx, userId, "santa_member_wishlist", now);
  }
};

// Прошёл ли человек шаг (без записи).
export const hasStep = async (tx: Tx, userId: string, step: FunnelStep) => {
  const [row] = await tx
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), sql`${step} = any(${users.funnelSteps})`))
    .limit(1);
  return Boolean(row);
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Человек зашёл (M06): первый заход за день по Бишкеку — +1 к active_day,
// так в funnel_daily получается число разных людей за день без id. Первый
// заход на следующий день после создания и позже — returned_d1, через 7
// дней и позже — returned_d7, раз на человека. Свой профиль не считаем.
// Гонка двух запросов в полночь: второй update не найдёт строку.
export const touchActiveDay = async (tx: Tx, userId: string, now: number) => {
  const today = toDateKey(now);
  const [row] = await tx
    .update(users)
    .set({ lastActiveDay: today })
    .where(
      and(
        eq(users.id, userId),
        eq(users.funnelInternal, false),
        sql`${users.lastActiveDay} is distinct from ${today}::date`,
      ),
    )
    .returning({ createdAt: users.createdAt });
  if (!row) return;
  await countDay(tx, "active_day", now);
  const days =
    (Date.parse(today) - Date.parse(toDateKey(row.createdAt.getTime()))) /
    DAY_MS;
  if (days >= 1) await reachStep(tx, userId, "returned_d1", now);
  if (days >= 7) await reachStep(tx, userId, "returned_d7", now);
};
