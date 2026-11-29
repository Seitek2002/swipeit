import type { SantaMember, SantaView } from "@/entities/santa-game";

// Крестик «Убрать из игры» в строке участника — у организатора и до, и после
// жеребьёвки (Q05, auto-tasks-pm-3 R05): после неё пары чинит сервер, Санта
// убранного получает новое письмо. Себя организатор не убирает.
export const canRemoveMember = (
  view: Pick<SantaView, "game">,
  meId: string,
  memberId: string,
) => view.game.ownerId === meId && memberId !== view.game.ownerId;

// Подтверждение «Убрать». После жеребьёвки (R05) — что станет с парами и что
// их по-прежнему никто не увидит. Имя в именительном: пола у участника нет,
// а «Убрать Азамата» / «Убрать Айгерим» без него не угадать (core genitive).
export const removeMemberCopy = ({
  name,
  gameTitle,
  drawn,
}: {
  drawn: boolean;
  gameTitle: string;
  name: string;
}): { description: string; title: string } =>
  drawn
    ? {
        title: "Убрать после жеребьёвки?",
        description: `${name} выйдет из игры. Подопечного возьмёт другой Санта и получит новое письмо. Кто кому дарит, по-прежнему не увидит никто`,
      }
    : {
        title: "Убрать из игры?",
        description: `${name} не будет участвовать в «${gameTitle}» и не сможет вступить снова. Вернуть можно сразу, кнопкой «Отменить»`,
      };

// «Отменить» у тоста «Убрать» до жеребьёвки (auto-tasks-ux-7 OR06): столько
// же, сколько у «Отметить покупку». Запрос уходит, только когда время
// вышло, — до этого человек в игре с прежним вишлистом и исключениями, и
// возвращать на сервере нечего. 7 с — как у тостов с действием (OS09).
export const REMOVE_UNDO_MS = 7000;

export const restoredToast = (name: string) => `${name} снова в игре`;

// Экран, пока «Убрать» ждёт «Отменить»: человека уже нет ни в списке, ни в
// составе, ни в исключениях — как будет после запроса.
export const withoutMember = <
  T extends Pick<SantaView, "members"> & {
    game: Pick<
      SantaView["game"],
      "exclusions" | "invitedIds" | "participantIds"
    >;
  },
>(
  view: T,
  memberId: null | string,
): T =>
  memberId === null
    ? view
    : {
        ...view,
        members: view.members.filter((member) => member.id !== memberId),
        game: {
          ...view.game,
          participantIds: view.game.participantIds.filter(
            (id) => id !== memberId,
          ),
          invitedIds: view.game.invitedIds.filter((id) => id !== memberId),
          exclusions: view.game.exclusions.filter(
            ([a, b]) => a !== memberId && b !== memberId,
          ),
        },
      };

// Тост после «Убрать» (Z08): строка исчезает молча — а подопечный
// убранного в списке не меняется (иначе было бы видно, кто его Санта).
// Имён Сант в тосте нет. Без глаголов по роду: «больше не в игре».
export const removedToast = ({
  name,
  drawn,
}: {
  drawn: boolean;
  name: string;
}): string =>
  drawn
    ? `${name} больше не в игре. Подопечного возьмёт другой Санта — ему придёт новое письмо`
    : `${name} больше не в игре`;

// Что внизу экрана у участника (не организатора). До жеребьёвки — «Выйти из
// игры» (Q05). После — выйти самому нельзя: подопечный остался бы без
// подарка, а чинить пары может только организатор (R05), — поэтому подпись
// «напиши организатору». Жеребьёвка прошла без меня — ничего: строка «прошла
// без тебя» уже выше.
export type LeaveAction = "ask-owner" | "leave" | null;

export const leaveAction = (
  view: Pick<SantaView, "game" | "me" | "role">,
): LeaveAction => {
  if (view.role === "owner" || view.role === "guest") return null;
  if (view.game.status === "gathering") return "leave";
  return view.me ? "ask-owner" : null;
};

// Имя организатора — в скобках, чтобы не склонять (Z02): кто ведёт игру,
// знают не все, а после «Передать роль» (S04) он меняется.
export const askOwnerToRemove = (owner?: string) =>
  `Не сможешь участвовать — напиши организатору${owner ? ` (${owner})` : ""}: тебя уберут из игры, и твой подопечный не останется без подарка`;

// «Передать роль организатора» (auto-tasks-pm-4 S04): организатор потерял
// телефон, уезжает или просто хочет, чтобы игру вёл другой. Кому — только
// вступившим, кроме себя; до и после жеребьёвки.
export const handOverCandidates = (
  view: Pick<SantaView, "members" | "role">,
  meId: string,
): SantaMember[] =>
  view.role === "owner"
    ? view.members.filter((member) => member.joined && member.id !== meId)
    : [];

// Подтверждение передачи. Имя без падежа, как в R05: пола у участника нет.
// После жеребьёвки провести её уже нельзя — новый организатор переносит
// обмен и убирает участников.
export const handOverCopy = ({
  name,
  drawn,
}: {
  drawn: boolean;
  name: string;
}): { description: string; title: string } => ({
  title: `Передать игру ${name}?`,
  description: `${name} ${
    drawn
      ? "сможет переносить обмен подарками и убирать участников"
      : "сможет провести жеребьёвку, менять условия и убирать участников"
  }. Кто кому дарит, по-прежнему не увидит никто`,
});
