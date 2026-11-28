"use client";

import { Suspense, useEffect, useState } from "react";

import { useRouter, useSearchParams } from "next/navigation";

import { useQueryClient } from "@tanstack/react-query";
import { Gift } from "lucide-react";

import { AppHeader } from "@/widgets/app-header";
import { FriendPickSheet } from "@/widgets/friend-pick-sheet";
import { GuestWishlistView } from "@/widgets/guest-wishlist";

import { useUser } from "@/entities/user";
import {
  isWishlistMissing,
  useUserWishlist,
  useUserWishlists,
} from "@/entities/wishlist";

import { getUserWishlist, isApiError, wishlistKeys } from "@/shared/api";
import { ROUTES } from "@/shared/config";
import {
  Button,
  ContentSkeleton,
  EmptyState,
  Screen,
  ScreenBody,
  Skeleton,
} from "@/shared/ui";

import { FriendWishlistTabs } from "./lists";
import { friendListHref, friendListsViewOf } from "./model";

const ProfileContent = ({
  id,
  listParam,
}: {
  id?: string;
  listParam: null | string;
}) => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useUser(id);
  // Несколько вишлистов (spec-multi-wishlists §2.10, §4.9): ряд непустых
  // вишлистов друга; открыт ?list= или тот, что сервер открывает первым.
  // С выключенным флагом ряда нет и ?list= не учитывается — как раньше.
  const lists = useUserWishlists(id);
  const view = friendListsViewOf(lists.data, listParam);
  const wishlist = useUserWishlist(id, view.queryListId);
  const [pickOpen, setPickOpen] = useState(false);
  // ?list= больше не открыть (вишлист удалили, в нём пусто, id чужой) —
  // на вишлист по умолчанию, а не «Такого друга не нашли».
  const listMissing =
    Boolean(view.queryListId) && isWishlistMissing(wishlist.error);
  const leaveList = view.stale || listMissing;
  useEffect(() => {
    if (id && leaveList) {
      router.replace(ROUTES.FRIEND_PROFILE(id), { scroll: false });
    }
  }, [id, leaveList, router]);

  // Переключение чипа: прежний вишлист на экране, пока грузится новый, —
  // без мигания скелетона на всю страницу.
  const [shown, setShown] = useState(wishlist.data);
  if (wishlist.data && wishlist.data !== shown) setShown(wishlist.data);
  const data = wishlist.data ?? (wishlist.isError ? undefined : shown);

  const openId = lists.data?.openId;
  const selectList = (listId: string) => {
    if (id)
      router.replace(friendListHref(id, listId, openId), { scroll: false });
  };
  // Касание чипа: вишлист в пути, пока палец не оторвался. Открытый по
  // умолчанию — под ключом без ?list=, как его и запросит экран.
  const prefetchList = (listId: string) => {
    if (!id) return;
    const queryListId = listId === openId ? undefined : listId;
    void queryClient.prefetchQuery({
      queryKey: wishlistKeys.user(id, queryListId),
      queryFn: () => getUserWishlist(id, { listId: queryListId }),
    });
  };

  const notFound =
    !id ||
    (isApiError(user.error) && user.error.code === "NOT_FOUND") ||
    (!listMissing &&
      isApiError(wishlist.error) &&
      wishlist.error.code === "NOT_FOUND");
  if (notFound) {
    return <EmptyState className="h-full" title="Такого друга не нашли." />;
  }
  if (user.isError || (wishlist.isError && !listMissing)) {
    return (
      <EmptyState
        className="h-full"
        title="Не получилось загрузить вишлист. Проверь связь и попробуй ещё раз."
        action={
          <Button
            variant="secondary"
            onClick={() => {
              void user.refetch();
              void wishlist.refetch();
            }}
          >
            Попробовать ещё раз
          </Button>
        }
      />
    );
  }
  if (!user.data || !data || leaveList) {
    return (
      <div className="flex flex-col gap-4 px-5 pt-2">
        <Skeleton className="size-14 rounded-full" />
        <Skeleton className="h-9 w-3/4" />
        <Skeleton tone="paper" className="h-72 rounded-[22px]" />
      </div>
    );
  }

  const audience = user.data.audience;
  return (
    <>
      <GuestWishlistView
        // Другой вишлист — с чистого листа: фильтр бюджета, «Подробнее» и
        // плашка после брони — у каждого свои.
        key={data.list?.id ?? "default"}
        wishlist={data}
        ownerId={user.data.id}
        ownerGender={audience === "all" ? undefined : audience}
        titleAs="h2"
        headerAction={
          <>
            {view.shown && lists.data && (
              <div className="mb-4">
                <FriendWishlistTabs
                  lists={lists.data.lists}
                  openId={view.openId}
                  onSelect={selectList}
                  onPrefetch={prefetchList}
                />
              </div>
            )}
            {/* Подарок на выбор другу — здесь его и ищут, а не на дне
                шторки фильтров своей ленты (UX-аудит 27.11.2026, M5).
                Secondary: мандарин на экране — у «Забронирую я». */}
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => setPickOpen(true)}
            >
              <Gift aria-hidden size={18} strokeWidth={1.75} />
              Предложить выбрать подарок
            </Button>
          </>
        }
      />
      <FriendPickSheet
        friendName={user.data.name ?? ""}
        friendBirthday={user.data.birthday}
        open={pickOpen}
        onClose={() => setPickOpen(false)}
      />
    </>
  );
};

const ProfileScreen = () => {
  const searchParams = useSearchParams();
  const id = searchParams?.get("id") ?? undefined;
  const listParam = searchParams?.get("list") ?? null;
  const { data: user } = useUser(id);
  const name = user?.name?.trim();

  return (
    <Screen>
      {/* В шапке — имя друга, «Назад» — к списку друзей (UX-аудит, L3).
          Пока имени нет — только «Назад», заголовок для скринридера. */}
      <AppHeader
        title={name || <span className="sr-only">Профиль друга</span>}
        showBack
        backHref={ROUTES.FRIENDS}
      />
      <ScreenBody>
        {/* Другой друг — свой экран: прежний вишлист не мелькает. */}
        <ProfileContent key={id} id={id} listParam={listParam} />
      </ScreenBody>
    </Screen>
  );
};

// Профиль друга (DESIGN.md §8.9) = его вишлист в гостевом виде с
// бронированием — те же компоненты, что у ссылки /w/ (T09).
export const FriendProfilePage = () => (
  <Suspense
    fallback={
      <Screen>
        <AppHeader
          title={<span className="sr-only">Профиль друга</span>}
          showBack
          backHref={ROUTES.FRIENDS}
        />
        <ScreenBody>
          <ContentSkeleton />
        </ScreenBody>
      </Screen>
    }
  >
    <ProfileScreen />
  </Suspense>
);
