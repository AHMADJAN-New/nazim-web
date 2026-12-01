<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('staff', function (Blueprint $table) {
            if (! Schema::hasColumn('staff', 'card_number')) {
                $table->string('card_number', 100)->nullable();
                $table->index(['organization_id', 'school_id', 'card_number'], 'staff_org_school_card_idx');
            }
        });

        Schema::create('staff_attendance_sessions', function (Blueprint $table) {
            $table->uuid('id')->primary()->default(DB::raw('gen_random_uuid()'));
            $table->uuid('organization_id');
            $table->uuid('school_id');
            $table->date('session_date');
            $table->string('method', 20);
            $table->string('status', 20)->default('open');
            $table->text('remarks')->nullable();
            $table->uuid('created_by')->nullable();
            $table->timestamp('closed_at')->nullable();
            $table->uuid('closed_by')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->foreign('organization_id', 'sas_org_fk')
                ->references('id')->on('organizations')->cascadeOnDelete();
            $table->foreign('school_id', 'sas_school_fk')
                ->references('id')->on('school_branding')->cascadeOnDelete();
            $table->index(['organization_id', 'school_id', 'session_date'], 'sas_org_school_date_idx');
        });

        Schema::create('staff_attendance_records', function (Blueprint $table) {
            $table->uuid('id')->primary()->default(DB::raw('gen_random_uuid()'));
            $table->uuid('attendance_session_id');
            $table->uuid('organization_id');
            $table->uuid('school_id');
            $table->uuid('staff_id');
            $table->string('status', 20);
            $table->string('entry_method', 20)->default('manual');
            $table->timestamp('marked_at')->nullable();
            $table->uuid('marked_by')->nullable();
            $table->text('note')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->foreign('attendance_session_id', 'sar_session_fk')
                ->references('id')->on('staff_attendance_sessions')->cascadeOnDelete();
            $table->foreign('organization_id', 'sar_org_fk')
                ->references('id')->on('organizations')->cascadeOnDelete();
            $table->foreign('school_id', 'sar_school_fk')
                ->references('id')->on('school_branding')->cascadeOnDelete();
            $table->foreign('staff_id', 'sar_staff_fk')
                ->references('id')->on('staff')->cascadeOnDelete();
            $table->index(['organization_id', 'school_id', 'staff_id'], 'sar_org_school_staff_idx');
        });

        DB::statement('CREATE UNIQUE INDEX staff_attendance_records_active_unique ON staff_attendance_records (attendance_session_id, staff_id) WHERE deleted_at IS NULL');
    }

    public function down(): void
    {
        Schema::dropIfExists('staff_attendance_records');
        Schema::dropIfExists('staff_attendance_sessions');

        Schema::table('staff', function (Blueprint $table) {
            if (Schema::hasColumn('staff', 'card_number')) {
                $table->dropIndex('staff_org_school_card_idx');
                $table->dropColumn('card_number');
            }
        });
    }
};
