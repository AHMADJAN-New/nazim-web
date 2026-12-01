<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('library_distribution_groups', function (Blueprint $table) {
            $table->uuid('currency_id')->nullable();
            $table->foreign('currency_id', 'ldg_currency_id_fk')
                ->references('id')->on('currencies')->nullOnDelete();
            $table->index('currency_id', 'ldg_currency_idx');
        });
    }

    public function down(): void
    {
        Schema::table('library_distribution_groups', function (Blueprint $table) {
            $table->dropForeign('ldg_currency_id_fk');
            $table->dropIndex('ldg_currency_idx');
            $table->dropColumn('currency_id');
        });
    }
};
