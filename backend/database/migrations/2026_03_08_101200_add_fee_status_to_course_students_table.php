<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('course_students', function (Blueprint $table) {
            $table->string('fee_status', 20)->nullable()->after('fee_paid');
            $table->index('fee_status');
        });

        DB::table('course_students')
            ->whereNull('deleted_at')
            ->where('fee_paid', true)
            ->whereNull('fee_status')
            ->update(['fee_status' => 'paid']);

        DB::table('course_students')
            ->whereNull('deleted_at')
            ->where(function ($query) {
                $query->where('fee_paid', false)->orWhereNull('fee_paid');
            })
            ->whereNull('fee_status')
            ->update(['fee_status' => 'pending']);
    }

    public function down(): void
    {
        Schema::table('course_students', function (Blueprint $table) {
            $table->dropIndex(['fee_status']);
            $table->dropColumn('fee_status');
        });
    }
};
