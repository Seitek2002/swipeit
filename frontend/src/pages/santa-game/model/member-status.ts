import {
  type SantaMember,
  memberWishlistStatus,
  santaWishesGap,
  santaWishesHint,
} from "@/entities/santa-game";

// Статус строки участника (DESIGN.md §8.8). После жеребьёвки в списке один
// вид статуса — письмо: «✓ вишлист готов» рядом с «письмо не открыто»
// читалось как «письмо не открывала, а вишлист собрала» (UX-аудит X08).
// Вишлист — только до жеребьёвки, по правилу core (Z03): 3 желания в
// бюджете — готов, вишлист есть, но в бюджете меньше — мало, вишлиста нет —
// без вишлиста (T28). Тот же статус — в подсказке «Собери вишлист» и в
// подтверждении жеребьёвки.
export type MemberStatus =
  // «Добавить желание» — у себя: вишлист есть, но всё дороже бюджета (T28).
  | "add-cheaper"
  // «Собрать вишлист» — кнопка в своей строке.
  | "collect"
  | "invited"
  | "letter-opened"
  | "letter-sealed"
  | "no-wishlist"
  | "wishlist-few"
  | "wishlist-ready";

type StatusMember = Pick<
  SantaMember,
  "hasWishlist" | "joined" | "opened" | "wishesInBudget"
>;

// Подсказка «Собери вишлист, чтобы твоему Санте было проще» в моей строке —
// до и после жеребьёвки: Санта выбирает подарок и после неё.
export const needsWishes = (member: StatusMember) =>
  member.joined && memberWishlistStatus(member) !== "ready";

// Подсказка в моей строке (R06, Z03, T28); null — подсказки нет. Текст — по
// состоянию вишлиста (auto-tasks-ux-8 WM03, santaWishesHint — тот же, что
// в карточке списка игр), длина — по short: под ней ещё «Санта увидит: …»
// (auto-tasks-ux-7 WL01) — одна строка на 360 px, что делать, говорит
// кнопка рядом с «Ты».
// - пусто — «Пока пусто» / «Собери вишлист, чтобы твоему Санте было проще»;
// - 1–2 в бюджете — «Мало желаний в бюджете» / «… 2 000 сом — добавь пару»;
// - желания есть, но все дороже — «В вишлисте ничего до 2 000 сом» /
//   «В твоём вишлисте ничего до 2 000 сом — добавь пару подешевле» (T28,
//   T30 3.9).
export const ownWishesHint = (
  member: StatusMember,
  budget: number,
  { short = false }: { short?: boolean } = {},
): null | string => {
  const gap = needsWishes(member) ? santaWishesGap(member) : null;
  return gap ? santaWishesHint(gap, budget, { short }) : null;
};

export const memberStatus = (
  member: StatusMember,
  { drawn, isMe }: { drawn: boolean; isMe: boolean },
): MemberStatus => {
  if (!member.joined) return "invited";
  if (drawn) return member.opened ? "letter-opened" : "letter-sealed";
  const wishlist = memberWishlistStatus(member);
  if (isMe && wishlist !== "ready") {
    // Вишлист есть, но в бюджете ни одного: «Собери вишлист» тут неправда —
    // нужны желания подешевле (T28).
    return santaWishesGap(member) === "over-budget" ? "add-cheaper" : "collect";
  }
  if (wishlist === "ready") return "wishlist-ready";
  return wishlist === "few" ? "wishlist-few" : "no-wishlist";
};

// Строка «Санта увидит: „Новый год“» под моим именем и тост после смены.
export const santaSeesLine = (name: string) => `Санта увидит: «${name}»`;
// Выбрал пустой вишлист (WM03) — так и говорим: Санте не из чего выбрать.
export const santaSeesToast = (name: string, empty = false) =>
  empty ? `Санта увидит «${name}» — там пока пусто` : `Санта увидит «${name}»`;

// Подпись в шторке смены после жеребьёвки (T30, 3.14): письмо уже у Санты,
// и подарок из нынешнего вишлиста он, может быть, уже выбрал — меняешь на
// свой страх. Название — того вишлиста, что Санта видит сейчас. Вторая
// фраза — прежняя подпись: новый вишлист Санта увидит сразу.
export const santaSeesAfterDraw = (current: string) =>
  `Твой Санта, возможно, уже выбрал подарок из «${current}». Новый вишлист он увидит сразу`;
