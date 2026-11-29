import { getTransport } from "../transport";
import type {
  CreateSantaInput,
  JoinSantaInput,
  SantaSummary,
  SantaTickResult,
  SantaView,
  SantaWishlistInput,
  UpdateSantaInput,
} from "./types";

const gamePath = (id: string) => `/santa/${encodeURIComponent(id)}`;

// Мои игры: участвую или позван.
export const getSantaGames = (): Promise<SantaSummary[]> =>
  getTransport().request<SantaSummary[]>("GET", "/santa");

// Игра глазами текущего пользователя: свой подопечный — только участнику
// и только после жеребьёвки.
export const getSantaGame = (id: string): Promise<SantaView> =>
  getTransport().request<SantaView>("GET", gamePath(id));

export const createSantaGame = (input: CreateSantaInput): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", "/santa", input);

// Только организатор и только до жеребьёвки.
export const updateSantaGame = (
  id: string,
  patch: UpdateSantaInput,
): Promise<SantaView> =>
  getTransport().request<SantaView>("PATCH", gamePath(id), patch);

// wishlistId — какой вишлист увидит Санта (spec §2.9, §4.8); без него —
// pickSantaWishlist: «Новый год», если он есть, иначе «Общий».
export const joinSantaGame = (
  id: string,
  { wishlistId }: JoinSantaInput = {},
): Promise<SantaView> =>
  getTransport().request<SantaView>(
    "POST",
    `${gamePath(id)}/join`,
    wishlistId ? { wishlistId } : undefined,
  );

// POST /santa/:id/wishlist — сменить свой вишлист в игре, и после
// жеребьёвки тоже: Санта сразу видит новый (spec §2.9).
export const setSantaWishlist = (
  id: string,
  input: SantaWishlistInput,
): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", `${gamePath(id)}/wishlist`, input);

// «Провести жеребьёвку» — только организатор. Невозможные исключения или
// меньше 3 участников — ApiError CONFLICT с текстом для экрана.
export const drawSantaGame = (id: string): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", `${gamePath(id)}/draw`);

export const openSantaEnvelope = (id: string): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", `${gamePath(id)}/open`);

// «Выйти из игры» — до жеребьёвки, не организатор (Q05).
export const leaveSantaGame = (id: string): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", `${gamePath(id)}/leave`);

// «Убрать из игры» — организатор, до жеребьёвки (Q05).
export const removeSantaMember = (
  id: string,
  userId: string,
): Promise<SantaView> =>
  getTransport().request<SantaView>(
    "DELETE",
    `${gamePath(id)}/members/${encodeURIComponent(userId)}`,
  );

// «Передать роль организатора» — организатор, вступившему, до и после
// жеребьёвки (S04). Ответ — игра глазами уже бывшего организатора.
export const handOverSantaGame = (
  id: string,
  userId: string,
): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", `${gamePath(id)}/owner`, {
    userId,
  });

// «Я купил подарок» (bought: false — снять отметку).
// itemKey — что купил (X02): желание подопечного бронируется.
// ideaProductId — идея из письма (T32): без брони, только id каталога.
export const setSantaBought = (
  id: string,
  bought = true,
  itemKey?: string,
  ideaProductId?: string,
): Promise<SantaView> =>
  getTransport().request<SantaView>("POST", `${gamePath(id)}/bought`, {
    bought,
    ...(itemKey ? { itemKey } : {}),
    ...(ideaProductId ? { ideaProductId } : {}),
  });

// Жеребьёвка по дате: планировщик зовёт раз в 15 с и при возвращении во
// вкладку, вместе с expirePlans.
export const tickSanta = (): Promise<SantaTickResult> =>
  getTransport().request<SantaTickResult>("POST", "/santa/tick");
