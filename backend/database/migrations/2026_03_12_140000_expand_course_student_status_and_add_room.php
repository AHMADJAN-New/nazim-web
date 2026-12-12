<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * GateGuard facts:
 * 1. Callers: Laravel migrator via `php artisan migrate`. Downstream consumers:
 *    CourseStudent model fillable/relations, CourseStudentController index/store/update,
 *    Store/UpdateCourseStudentRequest validation (after this migration lands).
 * 2. No existing migrate for expand status or course_students.room_id (Glob 0 matches;
 *    latest related is 2026_03_08_101400 residency only).
 * 3. Schema-only: completion_status CHECK values + room_id UUID FK; no data files.
 * 4. User instruction: "Implement the plan as specified, it is attached for your reference.
 *    Do NOT edit the plan file itself. ... Don't stop until you have completed all the to-dos."
 */
return new class extends Migration
{
    /**
     * Expand completion_status values and add room_id for course-student lodging.
     */
    public function up(): void
    {
        // Laravel enum on PostgreSQL is typically a CHECK constraint
        DB::statement('ALTER TABLE course_students DROP CONSTRAINT IF EXISTS course_students_completion_status_check');

        DB::statement("
            ALTER TABLE course_students
            ADD CONSTRAINT course_students_completion_status_check
            CHECK (completion_status::text = ANY (ARRAY[
                'enrolled'::character varying,
                'completed'::character varying,
                'dropped'::character varying,
                'failed'::character varying,
                'active'::character varying,
                'inactive'::character varying,
                'applicant'::character varying
            ]::text[]))
        ");

        Schema::table('course_students', function (Blueprint $table) {
            if (! Schema::hasColumn('course_students', 'room_id')) {
                $table->uuid('room_id')->nullable();
                $table->foreign('room_id')->references('id')->on('rooms')->nullOnDelete();
                $table->index('room_id');
            }
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::table('course_students', function (Blueprint $table) {
            if (Schema::hasColumn('course_students', 'room_id')) {
                $table->dropForeign(['room_id']);
                $table->dropIndex(['room_id']);
                $table->dropColumn('room_id');
            }
        });

        DB::table('course_students')
            ->whereIn('completion_status', ['active', 'inactive', 'applicant'])
            ->update(['completion_status' => 'enrolled']);

        DB::statement('ALTER TABLE course_students DROP CONSTRAINT IF EXISTS course_students_completion_status_check');

        DB::statement("
            ALTER TABLE course_students
            ADD CONSTRAINT course_students_completion_status_check
            CHECK (completion_status::text = ANY (ARRAY[
                'enrolled'::character varying,
                'completed'::character varying,
                'dropped'::character varying,
                'failed'::character varying
            ]::text[]))
        ");
    }
};
