import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const WISHLIST_SENT_KEY = "swipeit:wishlist-sent";

type WishlistSentState = {
  // Ключ → отпечаток вишлиста в момент последней отправки (G06): какие
  // желания были в «Хочу». Ключ — «userId:wishlistId» (у каждого вишлиста
  // своя отправка, spec-multi-wishlists §4.5); старое значение под «userId»
  // — отправка до нескольких вишлистов, то есть «Общего». Ключ и отпечаток
  // считает фича отправки (features/wishlist-share), имя поля — прежнее,
  // чтобы старые записи читались.
  byUser: Record<string, string>;
  remember: (key: string, signature: string) => void;
};

// Что было в вишлисте, когда его отправили в последний раз (UX-аудит G06):
// пока ничего не поменялось, напоминание «отправь друзьям» не нужно, а после
// изменений в демо старая ссылка-снимок устарела. Хранится на устройстве:
// отправку с другого телефона экран не узнает — тогда напоминание как раньше.
export const useWishlistSentStore = create<WishlistSentState>()(
  persist(
    (set) => ({
      byUser: {},
      remember: (key, signature) =>
        set((state) => ({ byUser: { ...state.byUser, [key]: signature } })),
    }),
    {
      name: WISHLIST_SENT_KEY,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
