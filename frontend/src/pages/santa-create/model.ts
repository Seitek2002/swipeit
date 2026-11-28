// «Создать игру с демо-друзьями» (auto-tasks-ux-6 Z05): форма открывается
// заполненной — название и три отмеченных демо-друга (боты: они вступят и
// соберут вишлист сами). Ботов меньше — сколько есть.
export const DEMO_GAME_TITLE = "Демо-игра";

const DEMO_FRIENDS = 3;

export const demoFriendIds = (
  friends: ReadonlyArray<{ user: { id: string; isBot: boolean } }>,
): string[] =>
  friends
    .filter(({ user }) => user.isBot)
    .slice(0, DEMO_FRIENDS)
    .map(({ user }) => user.id);

// Какой вишлист увидит Санта организатора (spec-multi-wishlists §4.8): при
// двух вишлистах и больше — отмеченный в форме. С одним — поля нет, тело
// POST /santa прежнее: сервер возьмёт «Общий».
export const ownerWishlistInput = (
  listCount: number,
  chosenId: string | undefined,
): { wishlistId?: string } =>
  listCount > 1 && chosenId ? { wishlistId: chosenId } : {};
