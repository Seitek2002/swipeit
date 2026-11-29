import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

export const PICK_SENT_KEY = "swipeit:pick-sent";

type PickSentState = {
  // «userId:requestId» → отпечаток выбора в момент отправки ссылки-ответа
  // (какие товары были выбраны). Ключ и отпечаток считает страница
  // приглашения (pages/pick-invite).
  byKey: Record<string, string>;
  remember: (key: string, signature: string) => void;
};

// Друг отправил выбор по ссылке «Выбери подарок сам» (T30, 3.5): при
// повторном открытии приглашения — «Выбор отправлен» и что выбрано, а не
// снова «Отправить выбор». Сервер про отправку ничего не хранит (ссылку
// собирает POST /answer, а ушла ли она в чат, знает только устройство),
// поэтому отметка — на устройстве, как отметка отправки вишлиста (G06). С
// другого телефона экран её не узнает — тогда как раньше: сразу лента.
export const usePickSentStore = create<PickSentState>()(
  persist(
    (set) => ({
      byKey: {},
      remember: (key, signature) =>
        set((state) => ({ byKey: { ...state.byKey, [key]: signature } })),
    }),
    {
      name: PICK_SENT_KEY,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);
