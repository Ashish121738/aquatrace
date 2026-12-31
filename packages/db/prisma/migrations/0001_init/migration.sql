-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "SiteType" AS ENUM ('RESERVOIR', 'TREATMENT_PLANT', 'DISTRIBUTION_NODE', 'RIVER_STATION', 'WELL');

-- CreateEnum
CREATE TYPE "SiteStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'MAINTENANCE');

-- CreateEnum
CREATE TYPE "WaterParameter" AS ENUM ('PH', 'TURBIDITY', 'DISSOLVED_OXYGEN', 'TEMPERATURE', 'CONDUCTIVITY', 'CHLORINE', 'TDS');

-- CreateEnum
CREATE TYPE "SensorStatus" AS ENUM ('ONLINE', 'OFFLINE', 'CALIBRATING', 'FAULT');

-- CreateEnum
CREATE TYPE "QualityFlag" AS ENUM ('VALID', 'SUSPECT', 'INVALID');

-- CreateEnum
CREATE TYPE "ReadingSource" AS ENUM ('SENSOR', 'MANUAL_LAB', 'IMPORT');

-- CreateEnum
CREATE TYPE "TraceEventType" AS ENUM ('INTAKE', 'TREATMENT', 'STORAGE', 'DISTRIBUTION', 'SAMPLE_COLLECTED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "AlertSource" AS ENUM ('THRESHOLD_RULE', 'ML_SERVICE');

-- CreateTable
CREATE TABLE "monitoring_sites" (
    "id" UUID NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "site_type" "SiteType" NOT NULL,
    "status" "SiteStatus" NOT NULL DEFAULT 'ACTIVE',
    "region" VARCHAR(80) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "monitoring_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sensors" (
    "id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "serial_number" VARCHAR(64) NOT NULL,
    "parameter" "WaterParameter" NOT NULL,
    "unit" VARCHAR(16) NOT NULL,
    "status" "SensorStatus" NOT NULL DEFAULT 'ONLINE',
    "installed_at" TIMESTAMPTZ(6) NOT NULL,
    "last_seen_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sensors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "water_readings" (
    "id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "sensor_id" UUID,
    "parameter" "WaterParameter" NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" VARCHAR(16) NOT NULL,
    "quality_flag" "QualityFlag" NOT NULL DEFAULT 'VALID',
    "source" "ReadingSource" NOT NULL DEFAULT 'SENSOR',
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,
    "ingested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "water_readings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trace_events" (
    "id" UUID NOT NULL,
    "batch_code" VARCHAR(64) NOT NULL,
    "site_id" UUID NOT NULL,
    "event_type" "TraceEventType" NOT NULL,
    "volume_liters" DOUBLE PRECISION NOT NULL,
    "notes" VARCHAR(500),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trace_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "reading_id" UUID,
    "severity" "AlertSeverity" NOT NULL,
    "status" "AlertStatus" NOT NULL DEFAULT 'OPEN',
    "source" "AlertSource" NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" VARCHAR(1000) NOT NULL,
    "detected_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "monitoring_sites_code_key" ON "monitoring_sites"("code");

-- CreateIndex
CREATE INDEX "monitoring_sites_region_status_idx" ON "monitoring_sites"("region", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sensors_serial_number_key" ON "sensors"("serial_number");

-- CreateIndex
CREATE INDEX "sensors_site_id_parameter_idx" ON "sensors"("site_id", "parameter");

-- CreateIndex
CREATE INDEX "water_readings_site_id_recorded_at_idx" ON "water_readings"("site_id", "recorded_at");

-- CreateIndex
CREATE INDEX "water_readings_parameter_recorded_at_idx" ON "water_readings"("parameter", "recorded_at");

-- CreateIndex
CREATE INDEX "water_readings_sensor_id_recorded_at_idx" ON "water_readings"("sensor_id", "recorded_at");

-- CreateIndex
CREATE INDEX "trace_events_batch_code_idx" ON "trace_events"("batch_code");

-- CreateIndex
CREATE INDEX "trace_events_site_id_occurred_at_idx" ON "trace_events"("site_id", "occurred_at");

-- CreateIndex
CREATE INDEX "alerts_site_id_status_idx" ON "alerts"("site_id", "status");

-- CreateIndex
CREATE INDEX "alerts_severity_detected_at_idx" ON "alerts"("severity", "detected_at");

-- AddForeignKey
ALTER TABLE "sensors" ADD CONSTRAINT "sensors_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "monitoring_sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_readings" ADD CONSTRAINT "water_readings_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "monitoring_sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "water_readings" ADD CONSTRAINT "water_readings_sensor_id_fkey" FOREIGN KEY ("sensor_id") REFERENCES "sensors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trace_events" ADD CONSTRAINT "trace_events_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "monitoring_sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "monitoring_sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_reading_id_fkey" FOREIGN KEY ("reading_id") REFERENCES "water_readings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

