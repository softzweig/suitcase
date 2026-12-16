CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"deleted_at" timestamp (3) with time zone,
	"hash_hex" text NOT NULL,
	"hash_algorithm" text NOT NULL,
	"size" integer NOT NULL,
	"mime_type" text NOT NULL,
	"bucket" text NOT NULL,
	"key" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"asset_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"owner" jsonb NOT NULL,
	"label" text,
	"file_name" text NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "upload_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text NOT NULL,
	"resource_id" uuid,
	"deduplicated" boolean DEFAULT false NOT NULL,
	"kind" text NOT NULL,
	"owner" jsonb NOT NULL,
	"intent" jsonb,
	"metadata" jsonb,
	"hash_hex" text NOT NULL,
	"hash_algorithm" text NOT NULL,
	"size" integer NOT NULL,
	"mime_type" text NOT NULL,
	"file_name" text NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone
);
--> statement-breakpoint
ALTER TABLE "resources" ADD CONSTRAINT "resources_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_resource_id_resources_id_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."resources"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "assets_bucket_hash_hex_hash_algorithm_index" ON "assets" USING btree ("bucket","hash_hex","hash_algorithm");--> statement-breakpoint
CREATE UNIQUE INDEX "assets_bucket_key_index" ON "assets" USING btree ("bucket","key");--> statement-breakpoint
CREATE INDEX "resources_asset_id_index" ON "resources" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "resources_owner_gin" ON "resources" USING gin ("owner" jsonb_path_ops);--> statement-breakpoint
CREATE INDEX "resources_created_at_index" ON "resources" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "resources_kind_asset_id_index" ON "resources" USING btree ("kind","asset_id");--> statement-breakpoint
CREATE INDEX "upload_sessions_expires_at_index" ON "upload_sessions" USING btree ("expires_at") WHERE "upload_sessions"."status" <> 'completed';--> statement-breakpoint
CREATE INDEX "upload_sessions_resource_id_index" ON "upload_sessions" USING btree ("resource_id");--> statement-breakpoint
CREATE INDEX "upload_sessions_kind_index" ON "upload_sessions" USING btree ("kind");