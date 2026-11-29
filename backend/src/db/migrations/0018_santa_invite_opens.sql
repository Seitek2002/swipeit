-- Честный знаменатель «вступили» после OR04 (auto-tasks-metrics-3 M22):
-- кто с профилем открыл приглашение в игру, сколько раз его открыли без
-- профиля, когда участника позвали кнопкой.
CREATE TABLE "santa_invite_opens" (
	"game_id" text NOT NULL,
	"user_id" text NOT NULL,
	"opened_at" timestamp with time zone NOT NULL,
	CONSTRAINT "santa_invite_opens_game_id_user_id_pk" PRIMARY KEY("game_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "santa_games" ADD COLUMN "invite_opens_anon" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "santa_members" ADD COLUMN "invited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "santa_invite_opens" ADD CONSTRAINT "santa_invite_opens_game_id_santa_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."santa_games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "santa_invite_opens" ADD CONSTRAINT "santa_invite_opens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "santa_invite_opens_user_id" ON "santa_invite_opens" USING btree ("user_id");--> statement-breakpoint
-- Позванные кнопкой, ещё не вступившие: позваны не позже создания игры или
-- правки — точнее не узнать. Вступившие до 0018 остаются «по ссылке».
UPDATE "santa_members" AS m
SET "invited_at" = g."created_at"
FROM "santa_games" AS g
WHERE g."id" = m."game_id" AND m."state" = 'invited';
