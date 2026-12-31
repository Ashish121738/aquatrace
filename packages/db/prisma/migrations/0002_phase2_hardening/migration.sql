-- CreateEnum
CREATE TYPE "OrganizationStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'ARCHIVED');

-- DropForeignKey
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_reading_id_fkey";
ALTER TABLE "alerts" DROP CONSTRAINT "alerts_site_id_fkey";
ALTER TABLE "sensors" DROP CONSTRAINT "sensors_site_id_fkey";
ALTER TABLE "trace_events" DROP CONSTRAINT "trace_events_site_id_fkey";
ALTER TABLE "water_readings" DROP CONSTRAINT "water_readings_sensor_id_fkey";
ALTER TABLE "water_readings" DROP CONSTRAINT "water_readings_site_id_fkey";

-- DropIndex
DROP INDEX "alerts_severity_detected_at_idx";
DROP INDEX "alerts_site_id_status_idx";
DROP INDEX "monitoring_sites_code_key";
DROP INDEX "monitoring_sites_region_status_idx";
DROP INDEX "sensors_serial_number_key";
DROP INDEX "sensors_site_id_parameter_idx";
DROP INDEX "trace_events_batch_code_idx";
DROP INDEX "trace_events_site_id_occurred_at_idx";
DROP INDEX "water_readings_parameter_recorded_at_idx";
DROP INDEX "water_readings_sensor_id_recorded_at_idx";
DROP INDEX "water_readings_site_id_recorded_at_idx";

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "slug" VARCHAR(64) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "OrganizationStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "monitoring_sites"
    ADD COLUMN "organization_id" UUID NOT NULL,
    ADD COLUMN "archived_at" TIMESTAMPTZ(6);

ALTER TABLE "sensors"
    ADD COLUMN "organization_id" UUID NOT NULL,
    ADD COLUMN "archived_at" TIMESTAMPTZ(6);

ALTER TABLE "water_readings"
    ADD COLUMN "organization_id" UUID NOT NULL,
    ADD COLUMN "idempotency_key" VARCHAR(128),
    ADD COLUMN "archived_at" TIMESTAMPTZ(6);

ALTER TABLE "trace_events"
    ADD COLUMN "organization_id" UUID NOT NULL,
    ADD COLUMN "archived_at" TIMESTAMPTZ(6);

ALTER TABLE "alerts"
    ADD COLUMN "organization_id" UUID NOT NULL,
    ADD COLUMN "acknowledged_at" TIMESTAMPTZ(6),
    ADD COLUMN "archived_at" TIMESTAMPTZ(6),
    ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");
CREATE INDEX "organizations_status_idx" ON "organizations"("status");

CREATE UNIQUE INDEX "monitoring_sites_organization_id_code_key" ON "monitoring_sites"("organization_id", "code");
CREATE UNIQUE INDEX "monitoring_sites_organization_id_id_key" ON "monitoring_sites"("organization_id", "id");
CREATE INDEX "monitoring_sites_organization_id_region_status_idx" ON "monitoring_sites"("organization_id", "region", "status");

CREATE UNIQUE INDEX "sensors_organization_id_serial_number_key" ON "sensors"("organization_id", "serial_number");
CREATE UNIQUE INDEX "sensors_organization_id_site_id_id_key" ON "sensors"("organization_id", "site_id", "id");
CREATE INDEX "sensors_organization_id_site_id_parameter_idx" ON "sensors"("organization_id", "site_id", "parameter");

CREATE UNIQUE INDEX "water_readings_organization_id_idempotency_key_key" ON "water_readings"("organization_id", "idempotency_key");
CREATE UNIQUE INDEX "water_readings_organization_id_site_id_id_key" ON "water_readings"("organization_id", "site_id", "id");
CREATE INDEX "water_readings_organization_id_site_id_recorded_at_idx" ON "water_readings"("organization_id", "site_id", "recorded_at");
CREATE INDEX "water_readings_organization_id_parameter_recorded_at_idx" ON "water_readings"("organization_id", "parameter", "recorded_at");
CREATE INDEX "water_readings_organization_id_sensor_id_recorded_at_idx" ON "water_readings"("organization_id", "sensor_id", "recorded_at");

CREATE INDEX "trace_events_organization_id_batch_code_idx" ON "trace_events"("organization_id", "batch_code");
CREATE INDEX "trace_events_organization_id_site_id_occurred_at_idx" ON "trace_events"("organization_id", "site_id", "occurred_at");

CREATE INDEX "alerts_organization_id_site_id_status_idx" ON "alerts"("organization_id", "site_id", "status");
CREATE INDEX "alerts_organization_id_severity_detected_at_idx" ON "alerts"("organization_id", "severity", "detected_at");

-- AddForeignKey
ALTER TABLE "monitoring_sites"
    ADD CONSTRAINT "monitoring_sites_organization_id_fkey"
    FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "sensors"
    ADD CONSTRAINT "sensors_organization_id_site_id_fkey"
    FOREIGN KEY ("organization_id", "site_id") REFERENCES "monitoring_sites"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "water_readings"
    ADD CONSTRAINT "water_readings_organization_id_site_id_fkey"
    FOREIGN KEY ("organization_id", "site_id") REFERENCES "monitoring_sites"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "water_readings"
    ADD CONSTRAINT "water_readings_organization_id_site_id_sensor_id_fkey"
    FOREIGN KEY ("organization_id", "site_id", "sensor_id") REFERENCES "sensors"("organization_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "trace_events"
    ADD CONSTRAINT "trace_events_organization_id_site_id_fkey"
    FOREIGN KEY ("organization_id", "site_id") REFERENCES "monitoring_sites"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "alerts"
    ADD CONSTRAINT "alerts_organization_id_site_id_fkey"
    FOREIGN KEY ("organization_id", "site_id") REFERENCES "monitoring_sites"("organization_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "alerts"
    ADD CONSTRAINT "alerts_organization_id_site_id_reading_id_fkey"
    FOREIGN KEY ("organization_id", "site_id", "reading_id") REFERENCES "water_readings"("organization_id", "site_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddCheckConstraints
ALTER TABLE "monitoring_sites"
    ADD CONSTRAINT "monitoring_sites_latitude_check" CHECK ("latitude" >= -90 AND "latitude" <= 90),
    ADD CONSTRAINT "monitoring_sites_longitude_check" CHECK ("longitude" >= -180 AND "longitude" <= 180);

ALTER TABLE "trace_events"
    ADD CONSTRAINT "trace_events_volume_liters_check" CHECK ("volume_liters" >= 0);

ALTER TABLE "alerts"
    ADD CONSTRAINT "alerts_acknowledged_after_detected_check" CHECK ("acknowledged_at" IS NULL OR "acknowledged_at" >= "detected_at"),
    ADD CONSTRAINT "alerts_resolved_after_detected_check" CHECK ("resolved_at" IS NULL OR "resolved_at" >= "detected_at");
