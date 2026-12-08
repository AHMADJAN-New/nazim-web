<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('course_students', function (Blueprint $table) {
            $table->uuid('residency_type_id')->nullable()->after('disability_status');
            $table->foreign('residency_type_id')
                ->references('id')
                ->on('residency_types')
                ->nullOnDelete();
            $table->index('residency_type_id', 'idx_course_students_residency_type_id');
        });
    }

    public function down(): void
    {
        Schema::table('course_students', function (Blueprint $table) {
            $table->dropForeign(['residency_type_id']);
            $table->dropIndex('idx_course_students_residency_type_id');
            $table->dropColumn('residency_type_id');
        });
    }
};
