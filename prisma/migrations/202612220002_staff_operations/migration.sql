-- AlterTable
ALTER TABLE "users" ADD COLUMN     "address" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "profile_version" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "loyalty_transactions" ADD COLUMN     "expires_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "staff_work_shifts" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ(3) NOT NULL,
    "ends_at" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_work_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_shift_changes" (
    "id" UUID NOT NULL,
    "client_request_id" UUID NOT NULL,
    "shift_id" UUID NOT NULL,
    "requester_id" UUID NOT NULL,
    "replacement_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_ACCEPTANCE',
    "shift_version" INTEGER NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "decision_reason" TEXT NOT NULL DEFAULT '',
    "decided_by" UUID,
    "accepted_at" TIMESTAMPTZ(3),
    "decided_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_shift_changes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "tone" TEXT NOT NULL,
    "branch_id" UUID,
    "warehouse_id" UUID,
    "read_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "operation_settings" (
    "id" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "lock_version" INTEGER NOT NULL DEFAULT 0,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "operation_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "staff_work_shifts_branch_id_starts_at_idx" ON "staff_work_shifts"("branch_id", "starts_at");

-- CreateIndex
CREATE INDEX "staff_work_shifts_user_id_starts_at_ends_at_idx" ON "staff_work_shifts"("user_id", "starts_at", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "staff_shift_changes_client_request_id_key" ON "staff_shift_changes"("client_request_id");

-- CreateIndex
CREATE INDEX "staff_shift_changes_shift_id_status_idx" ON "staff_shift_changes"("shift_id", "status");

-- CreateIndex
CREATE INDEX "staff_shift_changes_requester_id_created_at_idx" ON "staff_shift_changes"("requester_id", "created_at");

-- CreateIndex
CREATE INDEX "staff_shift_changes_replacement_id_created_at_idx" ON "staff_shift_changes"("replacement_id", "created_at");

-- CreateIndex
CREATE INDEX "staff_notifications_user_id_archived_at_read_at_created_at_idx" ON "staff_notifications"("user_id", "archived_at", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "staff_notifications_user_id_event_key_key" ON "staff_notifications"("user_id", "event_key");

-- AddForeignKey
ALTER TABLE "staff_work_shifts" ADD CONSTRAINT "staff_work_shifts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_work_shifts" ADD CONSTRAINT "staff_work_shifts_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shift_changes" ADD CONSTRAINT "staff_shift_changes_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "staff_work_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shift_changes" ADD CONSTRAINT "staff_shift_changes_requester_id_fkey" FOREIGN KEY ("requester_id") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_shift_changes" ADD CONSTRAINT "staff_shift_changes_replacement_id_fkey" FOREIGN KEY ("replacement_id") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_notifications" ADD CONSTRAINT "staff_notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_notifications" ADD CONSTRAINT "staff_notifications_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("branch_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_notifications" ADD CONSTRAINT "staff_notifications_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("warehouse_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Domain guards for concurrent requests and non-HTTP writers.
ALTER TABLE staff_work_shifts ADD CONSTRAINT staff_work_shifts_time_check
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '24 hours');
ALTER TABLE staff_work_shifts ADD CONSTRAINT staff_work_shifts_state_check
  CHECK (status IN ('SCHEDULED','CANCELLED') AND lock_version >= 0);
CREATE UNIQUE INDEX staff_shift_changes_one_pending ON staff_shift_changes(shift_id)
  WHERE status IN ('PENDING_ACCEPTANCE','PENDING_APPROVAL');
ALTER TABLE staff_shift_changes ADD CONSTRAINT staff_shift_changes_state_check
  CHECK (status IN ('PENDING_ACCEPTANCE','PENDING_APPROVAL','APPROVED','REJECTED','CANCELLED')
    AND requester_id <> replacement_id AND lock_version >= 0 AND shift_version >= 0
    AND (status NOT IN ('PENDING_APPROVAL','APPROVED') OR accepted_at IS NOT NULL)
    AND (status NOT IN ('APPROVED','REJECTED','CANCELLED') OR (decided_at IS NOT NULL AND decided_by IS NOT NULL)));
ALTER TABLE staff_notifications ADD CONSTRAINT staff_notifications_category_check
  CHECK (category IN ('inventory','sales','shifts','system') AND tone IN ('warning','success','info','danger','primary'));
ALTER TABLE operation_settings ADD CONSTRAINT operation_settings_group_check
  CHECK (id IN ('general','sales','notifications') AND lock_version >= 0 AND jsonb_typeof(value) = 'object');
ALTER TABLE users ADD CONSTRAINT users_profile_version_check CHECK (profile_version >= 0);
CREATE INDEX loyalty_transactions_expiry_idx ON loyalty_transactions(customer_id, expires_at);
