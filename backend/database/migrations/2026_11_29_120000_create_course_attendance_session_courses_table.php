<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('course_attendance_session_courses', function (Blueprint $table) {
            $table->uuid('id')->primary()->default(DB::raw('gen_random_uuid()'));
            $table->uuid('course_attendance_session_id');
            $table->uuid('course_id');
            $table->uuid('organization_id');
            $table->uuid('school_id')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->foreign('course_attendance_session_id', 'casc_session_fk')
                ->references('id')->on('course_attendance_sessions')->cascadeOnDelete();
            $table->foreign('course_id', 'casc_course_fk')
                ->references('id')->on('short_term_courses')->cascadeOnDelete();
            $table->foreign('organization_id', 'casc_org_fk')
                ->references('id')->on('organizations')->cascadeOnDelete();
            $table->foreign('school_id', 'casc_school_fk')
                ->references('id')->on('school_branding')->nullOnDelete();

            $table->index('course_attendance_session_id', 'casc_session_idx');
            $table->index('course_id', 'casc_course_idx');
            $table->index('organization_id', 'casc_org_idx');
            $table->index('school_id', 'casc_school_idx');
        });

        DB::statement(
            'CREATE UNIQUE INDEX casc_active_uidx ON course_attendance_session_courses (course_attendance_session_id, course_id) WHERE deleted_at IS NULL'
        );

        if (! Schema::hasTable('course_attendance_sessions')) {
            return;
        }

        DB::table('course_attendance_sessions')
            ->whereNull('deleted_at')
            ->whereNotNull('course_id')
            ->orderBy('id')
            ->chunkById(200, function ($sessions): void {
                $rows = [];
                foreach ($sessions as $session) {
                    $rows[] = [
                        'id' => (string) Str::uuid(),
                        'course_attendance_session_id' => $session->id,
                        'course_id' => $session->course_id,
                        'organization_id' => $session->organization_id,
                        'school_id' => $session->school_id ?? null,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                }

                if ($rows !== []) {
                    DB::table('course_attendance_session_courses')->insert($rows);
                }
            }, 'id');
    }

    public function down(): void
    {
        Schema::dropIfExists('course_attendance_session_courses');
    }
};
