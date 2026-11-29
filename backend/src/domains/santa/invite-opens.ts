import { eq, sql } from "drizzle-orm";

import type { ServerContext, Tx } from "../../context";
import { santaGames } from "../../db/schema";
import { countAnonymous, reachStep } from "../funnel/steps";
import { readUser } from "../users/queries";

// Открыли приглашение в игру (auto-tasks-metrics-3 M22, metrics-4 M28): кто
// открыл и мог не вступить. С профилем — строка «игра × человек» (первое
// открытие) и шаг воронки; организатор своей ссылки не в счёт. Без
// профиля — только число у игры и счётчик дня: id нет. Фоновое
// перечитывание и репетиция без профиля открытий не добавляют; открытия
// профилей репетиции — «свои», отчёт их показывает только со своими.

// Строка с профилем: повтор того же человека в той же игре — ничего.
export const recordProfileInviteOpen = async (
  tx: Tx,
  gameId: string,
  userId: string,
  now: number,
) => {
  const { rows } = await tx.execute<{ id: string }>(sql`
    insert into santa_invite_opens (game_id, user_id, opened_at)
    select g.id, ${userId}, ${new Date(now)} from santa_games g
    where g.id = ${gameId} and g.owner_id <> ${userId}
    on conflict do nothing
    returning game_id as id
  `);
  if (rows.length > 0) {
    await reachStep(tx, userId, "santa_invite_opened", now);
  }
};

// GET /share/:code ссылки на игру — с профилем или без.
export const recordSantaInviteOpen = async (
  ctx: ServerContext,
  gameId: string,
) => {
  if (ctx.isRefetch) return;
  const now = ctx.clock.now();
  if (!ctx.userId) {
    if (ctx.rehearsal) return;
    const opened = await ctx.tx
      .update(santaGames)
      .set({ inviteOpensAnon: sql`${santaGames.inviteOpensAnon} + 1` })
      .where(eq(santaGames.id, gameId))
      .returning({ id: santaGames.id });
    if (opened.length > 0) {
      await countAnonymous(ctx.tx, "santa_invite_opened_anon", now);
    }
    return;
  }
  const visitor = await readUser(ctx.tx, ctx.userId);
  if (!visitor) return;
  await recordProfileInviteOpen(ctx.tx, gameId, visitor.id, now);
};
