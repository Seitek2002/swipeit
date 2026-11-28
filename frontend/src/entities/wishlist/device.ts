// Что этот телефон помнит о своих вишлистах — localStorage устройства.
// Хранилища нет (приватный режим) — помнить нечего: тост может повториться,
// порядок в меню карточки — как в ряду. Это не страшно.

const read = (key: string): null | string => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const write = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Хранилище недоступно — см. выше.
  }
};

// ── Куда летят «Хочу» ───────────────────────────────────────────────────

// Главный, о котором колода уже сказала тостом «Добавлено в „…“» (spec
// §4.3).
export const WISH_TARGET_SEEN_KEY = "swipeit:wish-target-seen";
// Главный сменился не по выбору человека — удалили главный вишлист, «Хочу»
// полетят в «Общий» (UX-аудит WL02): первый «Хочу» скажет это тостом, даже
// если вишлист остался один.
export const WISH_TARGET_CHANGED = "changed";

export const readWishTargetSeen = (): null | string =>
  read(WISH_TARGET_SEEN_KEY);

export const writeWishTargetSeen = (id: string) =>
  write(WISH_TARGET_SEEN_KEY, id);

export const markWishTargetChanged = () =>
  write(WISH_TARGET_SEEN_KEY, WISH_TARGET_CHANGED);

// ── Куда клали недавно ──────────────────────────────────────────────────

// Вишлисты, куда человек что-то клал (перемещение, копия, «Хочу»), —
// свежие первыми. По ним меню ⋮ карточки показывает четыре строки (UX-аудит
// WL16), а не первые по созданию.
export const RECENT_WISHLISTS_KEY = "swipeit:recent-wishlists";
const RECENT_MAX = 10;

export const readRecentWishlists = (): string[] => {
  const raw = read(RECENT_WISHLISTS_KEY);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
};

// Свежий — первым, без повторов.
export const withRecent = (recent: readonly string[], id: string): string[] =>
  [id, ...recent.filter((entry) => entry !== id)].slice(0, RECENT_MAX);

export const noteWishlistUse = (id: string | undefined) => {
  if (!id) return;
  write(
    RECENT_WISHLISTS_KEY,
    JSON.stringify(withRecent(readRecentWishlists(), id)),
  );
};
