-- Письмо Санты (auto-tasks-ux-7 OR07): когда участник сменил вишлист после
-- жеребьёвки — «Вишлист обновлён <дата>».
ALTER TABLE "santa_members" ADD COLUMN "wishlist_changed_at" timestamp with time zone;--> statement-breakpoint
-- Вишлист по умолчанию называется «Мои желания», а не «Общий» (решение
-- владельца по ux-7 В2). Переименовываем только непереименованные: имя ровно
-- «Общий». Если у человека уже есть свой «Мои желания» (уникальный индекс
-- wishlists_owner_name без учёта регистра), его «Общий» не трогаем — гостям
-- он и так без названия (showListName).
UPDATE "wishlists" AS w
SET "name" = 'Мои желания'
WHERE w."is_default"
  AND w."name" = 'Общий'
  AND NOT EXISTS (
    SELECT 1 FROM "wishlists" AS o
    WHERE o."owner_id" = w."owner_id"
      AND o."id" <> w."id"
      AND lower(o."name") = lower('Мои желания')
  );
