"use client";

import { Suspense, useEffect, useState } from "react";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, Check, Crown, Gift } from "lucide-react";

import { AppHeader } from "@/widgets/app-header";
import { SantaEnvelope } from "@/widgets/santa-envelope";

import { buildIcs, dayOf, downloadIcs } from "@/features/calendar-export";
import { SantaDrawButton } from "@/features/santa-draw";

import {
  InviteFriendsButton,
  SANTA_WISHLIST_PARAM,
  type SantaView,
  canDrawEarly,
  drawFailedNote,
  drawLabel,
  gatheringIssue,
  needsMoreMembers,
  ownerName,
  santaCollectHref,
  santaInviteText,
  santaMainAction,
  santaOwnerLine,
  santaTerms,
  useSantaGame,
} from "@/entities/santa-game";
import { useMultiWishlists } from "@/entities/wishlist";

import {
  isApiError,
  joinSantaGame,
  openSantaEnvelope,
  santaKeys,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";
import { clock } from "@/shared/lib/clock";
import { inviteUrl, usePrefetchInvite } from "@/shared/lib/dom";
import { cn } from "@/shared/lib/utils";
import { useSessionStore } from "@/shared/store";
import {
  Avatar,
  Button,
  ContentSkeleton,
  DemoLinkNote,
  EmptyState,
  Screen,
  ScreenBody,
  ShareActions,
  Skeleton,
  buttonClassName,
  toast,
} from "@/shared/ui";

import { withPendingBought } from "../model/bought";
import { remindWishlistNames } from "../model/letters";
import {
  askOwnerToRemove,
  canRemoveMember,
  leaveAction,
  withoutMember,
} from "../model/member-actions";
import {
  type MemberStatus,
  memberStatus,
  ownWishesHint,
} from "../model/member-status";
import {
  STALE_LETTERS_HINT,
  sealedLetterText,
  staleLetters,
} from "../model/stale-letters";
import { wardLetterLine } from "../model/ward";
import { BoughtSection, usePendingBought } from "./BoughtSheet";
import { EditGameAction, EditGameLink } from "./EditGame";
import { Exclusions } from "./Exclusions";
import { LettersReady } from "./LettersReady";
import {
  HandOverButton,
  LeaveGameButton,
  type PendingRemoval,
  RemoveMemberButton,
  usePendingRemoval,
} from "./MemberActions";
import { OwnWishlist } from "./OwnWishlist";
import { RemindWithoutWishlist } from "./RemindWithoutWishlist";
import { WardWishlist } from "./WardWishlist";

// Готово — мятной галочкой, ждём — пыльной розой (DESIGN.md §8.8).
const MemberStatusCell = ({
  status,
  staleDays,
  wishesHref,
}: {
  // Сколько дней письмо не открыто — у организатора (S04).
  staleDays?: number;
  status: MemberStatus;
  // «Собрать вишлист» и «Добавить желание» — в ленту с действием плашки
  // Санты (auto-tasks-ux-9 OT01, santaCollectHref): «Хочу» — в выбранный в
  // игре вишлист, фильтр «до бюджета». Раньше вели в «Мой вишлист», где
  // собирать нечем, или в ленту без фильтра.
  wishesHref: string;
}) => {
  switch (status) {
    case "add-cheaper":
    case "collect":
      return (
        <Link
          href={wishesHref}
          className={buttonClassName({ size: "sm", variant: "secondary" })}
        >
          {status === "add-cheaper" ? "Добавить желание" : "Собрать вишлист"}
        </Link>
      );
    case "invited":
      return <span className="text-caption text-rose">ещё не в игре</span>;
    case "letter-opened":
    case "wishlist-ready":
      return (
        <span className="text-caption text-mint inline-flex items-center gap-1">
          <Check aria-hidden size={16} strokeWidth={2.25} />
          {status === "letter-opened" ? "письмо открыто" : "вишлист готов"}
        </span>
      );
    case "letter-sealed":
      return (
        <span className="text-caption text-rose text-right">
          {sealedLetterText(staleDays)}
        </span>
      );
    case "no-wishlist":
      return <span className="text-caption text-rose">без вишлиста</span>;
    case "wishlist-few":
      return (
        <span className="text-caption text-rose max-w-[8.5rem] text-right">
          мало желаний в бюджете
        </span>
      );
  }
};

// Участники со статусами (DESIGN.md §8.8): до жеребьёвки — вишлист, после —
// письмо (X08); у себя — «Собрать вишлист». Организатору после жеребьёвки —
// сколько дней письмо не открыто (S04): потерянный профиль так видно. У
// организатора — корона, как в лобби плана (Z02): тексты отправляют к нему.
const Members = ({
  view,
  meId,
  removal,
  openChoice,
}: {
  meId: string;
  // Пришли из тоста «Санта теперь видит …» (OR02) — сразу шторка выбора.
  openChoice: boolean;
  removal: PendingRemoval;
  view: SantaView;
}) => {
  const joined = view.members.filter((member) => member.joined);
  const stale =
    view.role === "owner"
      ? staleLetters(view, clock.now())
      : new Map<string, number>();
  stale.delete(meId);
  const invited = view.members.filter((member) => !member.joined);
  const drawn = view.game.status === "drawn";
  const me = view.members.find((member) => member.id === meId);
  // Мой вишлист в игре (spec-multi-wishlists §4.8): поле есть только при
  // двух вишлистах и больше. Флаг выключен — как раньше.
  const multi = useMultiWishlists();
  const chosen = multi ? view.me?.wishlist : undefined;
  // С «Санта увидит: …» — короткая подсказка: строка не выше 4 строк (WL01).
  const hint = me
    ? ownWishesHint(me, view.game.budget, { short: Boolean(chosen) })
    : null;
  return (
    <section>
      <h2 className="text-label mb-1">
        Участники <span className="text-rose">{joined.length}</span>
      </h2>
      {drawn && (
        // Кому напомнить (Q06): кто открыл письмо — видно всем, пар — нет.
        <p className="text-caption text-rose mb-1">
          Открыли письмо: {view.openedCount} из {joined.length}
        </p>
      )}
      {stale.size > 0 && (
        <p className="text-caption text-rose mb-1">{STALE_LETTERS_HINT}</p>
      )}
      <ul>
        {[...joined, ...invited].map((member) => {
          const isMe = member.id === meId;
          const name = (
            <span className="inline-flex max-w-full items-center gap-1.5">
              <span className="truncate">{isMe ? "Ты" : member.name}</span>
              {member.id === view.game.ownerId && (
                <Crown
                  role="img"
                  aria-label="организатор"
                  size={16}
                  strokeWidth={1.75}
                  className="text-champagne flex-none"
                />
              )}
            </span>
          );
          const status = (
            <MemberStatusCell
              status={memberStatus(member, { drawn, isMe })}
              staleDays={stale.get(member.id)}
              wishesHref={santaCollectHref(view.game.id)}
            />
          );
          const avatar = (
            <Avatar
              name={member.name}
              color={member.avatarColor}
              size={36}
              decorative
            />
          );
          if (isMe) {
            // Своя строка (auto-tasks-ux-7 WL01): кнопка «Собрать вишлист» —
            // в строке с коротким «Ты», а подсказка и «Санта увидит: …» —
            // под ними во всю ширину. Раньше кнопка справа сжимала колонку
            // текста до 100 px на 360 px, и названия вишлиста не было видно.
            return (
              <li
                key={member.id}
                className="border-line flex min-h-[56px] items-start gap-3 border-b py-2.5"
              >
                {avatar}
                <div className="text-body text-paper min-w-0 flex-1 font-semibold">
                  <div className="flex min-h-9 items-center justify-between gap-3">
                    {name}
                    {status}
                  </div>
                  {/* Мне мало желаний в бюджете этой игры (R06, Z03, T28). */}
                  {hint && (
                    <p className="text-caption text-rose font-normal">{hint}</p>
                  )}
                  {chosen && (
                    <OwnWishlist
                      view={view}
                      wishlist={chosen}
                      initialOpen={openChoice}
                    />
                  )}
                </div>
              </li>
            );
          }
          return (
            <li
              key={member.id}
              className="border-line flex min-h-[56px] items-center gap-3 border-b"
            >
              {avatar}
              <span className="text-body text-paper min-w-0 flex-1 font-semibold">
                {name}
              </span>
              {status}
              {canRemoveMember(view, meId, member.id) && (
                <RemoveMemberButton
                  view={view}
                  member={member}
                  pending={removal}
                />
              )}
            </li>
          );
        })}
      </ul>
      {view.game.status === "drawn" && (
        <p className="text-caption text-rose mt-3 inline-flex items-center gap-1.5">
          <Gift aria-hidden size={16} strokeWidth={1.75} />
          Подарок купили: {view.boughtCount} из {joined.length}
        </p>
      )}
    </section>
  );
};

const GameContent = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const id = params?.get("id") ?? undefined;
  const openChoice = params?.get(SANTA_WISHLIST_PARAM) === "1";
  const meId = useSessionStore((state) => state.activeUserId);
  const game = useSantaGame(id);
  // «Убрать» ждёт «Отменить» (OR06) — человека на экране уже нет.
  const removal = usePendingRemoval(id ?? "");
  // Смена покупки ждёт «Отменить» (OS06) — на экране уже новая.
  const bought = usePendingBought(id ?? "");
  const view =
    game.data &&
    withPendingBought(
      withoutMember(game.data, removal.pendingId),
      bought.pending,
    );

  // Чужой по ссылке — на экран приглашения.
  useEffect(() => {
    if (id && view?.role === "guest") router.replace(ROUTES.SANTA_JOIN(id));
  }, [id, view?.role, router]);
  // «Позвать по ссылке» — до жеребьёвки, у тех, кто в игре или позван.
  usePrefetchInvite(
    "santa",
    id ?? "",
    Boolean(id) && view?.game.status === "gathering" && view.role !== "guest",
  );

  const save = (next: SantaView) => {
    queryClient.setQueryData(santaKeys.detail(id ?? ""), next);
    void queryClient.invalidateQueries({ queryKey: santaKeys.list() });
  };
  const open = useMutation({
    mutationFn: () => openSantaEnvelope(id ?? ""),
    onSuccess: save,
    onError: () => toast("Не получилось открыть письмо", { tone: "error" }),
  });
  // Шторка «Эти двое не дарят друг другу»: её открывает и секция
  // «Исключения», и подтверждение жеребьёвки (Y04).
  const [pairOpen, setPairOpen] = useState(false);
  const join = useMutation({
    mutationFn: () => joinSantaGame(id ?? ""),
    onSuccess: (next) =>
      queryClient.setQueryData(santaKeys.detail(id ?? ""), next),
    onError: (error) =>
      toast(isApiError(error) ? error.message : "Не получилось вступить", {
        tone: "error",
      }),
  });

  if (!id || (isApiError(game.error) && game.error.code === "NOT_FOUND")) {
    return (
      <EmptyState
        className="h-full"
        object="envelope"
        title="Такой игры нет."
      />
    );
  }
  if (game.isError) {
    return (
      <EmptyState
        className="h-full"
        object="envelope"
        title="Не получилось загрузить игру. Проверь связь и попробуй ещё раз."
        action={
          <Button variant="secondary" onClick={() => void game.refetch()}>
            Попробовать ещё раз
          </Button>
        }
      />
    );
  }
  if (!view || !meId || view.role === "guest") {
    return (
      <div className="flex flex-col gap-4 pt-2">
        <Skeleton className="h-8 w-2/3" />
        <Skeleton tone="paper" className="h-52 rounded-[22px]" />
      </div>
    );
  }

  const isOwner = view.role === "owner";
  // Кому напомнить про вишлист — без того, кто нажимает (Y07).
  const remindNames = remindWishlistNames(view.members, meId);
  // Вступивших меньше трёх (Y06) — главное действие «Позвать друзей».
  const moreMembers = needsMoreMembers(view);
  // Главная кнопка: «Позвать друзей» и в игре «По дате» до даты (OS01) —
  // тогда «Провести жеребьёвку раньше» текстом под ней.
  const now = clock.now();
  const mainAction = santaMainAction(view, now);
  const early = canDrawEarly(view, now);
  const envelope = view.me?.envelope ?? "sealed";
  // Жеребьёвка по дате не прошла (R08): организатору — почему и что
  // делать, остальным — что ждём его.
  const owner = ownerName(view);
  const failedNote = drawFailedNote(view, owner);
  // Почему тянуть пары ещё нельзя: у организатора — с сервера, у остальных
  // — по составу (S05: причины с исключениями видит только организатор).
  const issue = gatheringIssue(view);
  // «Выйти из игры» до жеребьёвки или подпись «напиши организатору» после
  // (R05): выйти самому после неё нельзя — подопечный остался бы без подарка.
  const leave = leaveAction(view);
  // Подопечный приходит сразу после жеребьёвки, но показываем только во
  // вскрытом конверте — анимация не ждёт сети.
  const ward = envelope === "opened" ? (view.me?.ward ?? null) : null;

  return (
    <div className="flex flex-col gap-5 pb-6">
      <div>
        <p className="text-title-2">{view.game.title}</p>
        <p className="text-caption text-rose mt-0.5">{santaTerms(view.game)}</p>
        {/* «Ты организатор» (T30, 3.13) — под условиями, до календаря. */}
        {santaOwnerLine(view) && (
          <p className="text-caption text-paper font-semibold">
            {santaOwnerLine(view)}
          </p>
        )}
        {/* День обмена — в календарь телефона (auto-tasks P07): уведомлений
            в первой версии нет, событие — бесплатное напоминание. */}
        <button
          type="button"
          onClick={() => {
            const now = clock.now();
            downloadIcs(
              "swipeit-santa.ics",
              buildIcs(
                {
                  uid: `santa-${view.game.id}`,
                  title: `Тайный Санта «${view.game.title}»`,
                  start: dayOf(view.game.exchangeDate),
                  allDay: true,
                  durationMinutes: 60,
                  description: `Обмен подарками. ${santaTerms(view.game)}`,
                },
                now,
              ),
            );
          }}
          className="text-rose -ml-1 mt-1 flex min-h-11 items-center gap-1.5 px-1 text-[15px] leading-5 font-semibold"
        >
          <CalendarPlus aria-hidden size={16} strokeWidth={2} />
          Добавить в календарь
        </button>
      </div>
      {/* Жеребьёвка прошла без меня — конверта у меня нет. */}
      {(view.game.status === "gathering" || view.me) && (
        <SantaEnvelope
          state={envelope}
          onOpen={() => open.mutate()}
          letter={
            ward && (
              <>
                <p className="text-caption text-ink-soft">
                  Ты Тайный Санта для
                </p>
                <p className="text-display mt-1 italic">{ward.name}</p>
                <p className="text-caption text-ink-soft mt-1.5">
                  {wardLetterLine(ward.wishlist)}
                </p>
              </>
            )
          }
        />
      )}
      <div className="-mt-2 flex flex-col items-center gap-3 text-center">
        {view.game.status === "gathering" && (
          <>
            <p className="text-title-3">{drawLabel(view)}</p>
            {failedNote && (
              // Две строки над таб-баром на 360×640 (Y09): почему и что
              // делать, «Изменить игру» — та же шторка, что в шапке.
              <p className="text-caption text-rose">
                {failedNote}
                {isOwner && (
                  <>
                    {" — "}
                    <EditGameLink view={view} />
                  </>
                )}
              </p>
            )}
            {mainAction === "invite" && (
              <InviteFriendsButton game={view.game} />
            )}
            {(mainAction === "draw" || early) && (
              <SantaDrawButton
                view={view}
                meId={meId}
                onAddExclusion={() => setPairOpen(true)}
                beforeDraw={removal.flush}
                early={early}
              />
            )}
            {view.role === "invited" ? (
              <Button
                size="lg"
                loading={join.isPending}
                onClick={() => join.mutate()}
              >
                Вступить в игру
              </Button>
            ) : (
              // Без даты причина уже в строке выше — не повторяем (W09).
              // Жеребьёвка по дате не прошла — причина уже в подписи R08.
              issue &&
              view.game.drawAt &&
              !failedNote && <p className="text-caption text-rose">{issue}</p>
            )}
          </>
        )}
        {view.me?.wardLeft && (
          // Подопечный удалил профиль, а дарил мне (пара двоих, Q05).
          <p className="text-body text-rose">
            Твой подопечный вышел из игры — в этой игре ты не даришь.
          </p>
        )}
        {envelope === "ready" && !view.me?.wardLeft && (
          <>
            <p className="text-caption text-rose">
              Удерживай печать, чтобы открыть
            </p>
            <Button
              size="lg"
              variant="ghost"
              loading={open.isPending}
              onClick={() => open.mutate()}
            >
              Открыть письмо
            </Button>
          </>
        )}
        {view.game.status === "drawn" && !view.me && (
          <p className="text-caption text-rose">
            Жеребьёвка прошла без тебя — в этой игре ты не участвуешь.
          </p>
        )}
      </div>

      {envelope === "opened" && ward && (
        <>
          <WardWishlist
            items={ward.wishlist}
            name={ward.name}
            audience={ward.audience}
            budget={view.game.budget}
            listUpdatedAt={ward.listUpdatedAt}
            boughtIdeaId={view.me?.ideaProductId}
          />
          {/* «Какой подарок?» (X02, Y05): выбранное желание бронируется —
              друзья подопечного не купят второе такое же. */}
          <BoughtSection view={view} items={ward.wishlist} deferred={bought} />
        </>
      )}

      <Members
        view={view}
        meId={meId}
        removal={removal}
        openChoice={openChoice}
      />

      {isOwner && view.game.status === "gathering" && (
        <Exclusions
          view={view}
          meId={meId}
          pairOpen={pairOpen}
          onPairOpenChange={setPairOpen}
        />
      )}

      {view.game.status === "drawn" && view.me && (
        <LettersReady view={view} isOwner={isOwner} meId={meId} />
      )}

      {view.game.status === "gathering" && (
        <section className="flex flex-col gap-3">
          {isOwner && remindNames.length > 0 && (
            <RemindWithoutWishlist view={view} names={remindNames} />
          )}
          <p className="text-label">Позвать по ссылке</p>
          <ShareActions
            getPayload={async () => ({
              title: view.game.title,
              text: santaInviteText(view.game, clock.now()),
              url: await inviteUrl("santa", view.game.id),
            })}
            qrLabel="QR-код приглашения в игру"
            // Выше уже главная кнопка — «Провести жеребьёвку» или «Позвать
            // друзей» (Y06) у организатора, «Позвать друзей» у участника,
            // «Вступить в игру» у приглашённого: мандарин один (DESIGN.md §1).
            secondary={isOwner || moreMembers || view.role === "invited"}
          />
          <DemoLinkNote />
          {leave === "leave" && <LeaveGameButton view={view} />}
        </section>
      )}

      {leave === "ask-owner" && (
        <p className="text-caption text-rose text-center">
          {askOwnerToRemove(owner)}
        </p>
      )}

      {/* Потерял телефон или уезжает — игру ведёт другой (S04). */}
      {isOwner && <HandOverButton view={view} meId={meId} />}
    </div>
  );
};

// Экран игры Тайного Санты (DESIGN.md §8.8): конверт — главный объект,
// ниже участники со статусами вишлиста.
export const SantaGamePage = () => (
  <Screen>
    <AppHeader
      title="Тайный Санта"
      showBack
      backHref={ROUTES.SANTA}
      actions={
        // Свой Suspense: шапка вне Suspense экрана, а «Изменить игру» читает
        // id из адреса (useSearchParams).
        <Suspense fallback={null}>
          <EditGameAction />
        </Suspense>
      }
    />
    <ScreenBody className={cn("px-5 pt-2")}>
      <Suspense fallback={<ContentSkeleton />}>
        <GameContent />
      </Suspense>
    </ScreenBody>
  </Screen>
);
