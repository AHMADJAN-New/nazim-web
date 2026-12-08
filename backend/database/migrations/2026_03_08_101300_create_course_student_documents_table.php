<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('course_student_documents')) {
            return;
        }

        Schema::create('course_student_documents', function (Blueprint $table) {
            $table->uuid('id')->primary()->default(DB::raw('gen_random_uuid()'));
            $table->uuid('course_student_id');
            $table->uuid('organization_id');
            $table->uuid('school_id')->nullable();
            $table->string('document_type', 100);
            $table->string('file_name', 255);
            $table->text('file_path');
            $table->bigInteger('file_size')->nullable();
            $table->string('mime_type', 100)->nullable();
            $table->text('description')->nullable();
            $table->uuid('uploaded_by')->nullable();
            $table->timestampTz('created_at')->default(DB::raw('NOW()'));
            $table->timestampTz('updated_at')->default(DB::raw('NOW()'));
            $table->timestampTz('deleted_at')->nullable();

            $table->foreign('course_student_id')->references('id')->on('course_students')->onDelete('cascade');
            $table->foreign('organization_id')->references('id')->on('organizations')->onDelete('cascade');
            $table->foreign('school_id')->references('id')->on('school_branding')->onDelete('set null');
            $table->foreign('uploaded_by')->references('id')->on('profiles')->onDelete('set null');

            $table->index('course_student_id', 'idx_course_student_documents_student_id');
            $table->index('organization_id', 'idx_course_student_documents_org_id');
            $table->index('school_id', 'idx_course_student_documents_school_id');
        });

        DB::statement('CREATE INDEX IF NOT EXISTS idx_course_student_documents_type ON course_student_documents (document_type) WHERE deleted_at IS NULL');
        DB::statement('CREATE INDEX IF NOT EXISTS idx_course_student_documents_deleted_at ON course_student_documents (deleted_at) WHERE deleted_at IS NULL');

        DB::statement("
            CREATE TRIGGER update_course_student_documents_updated_at
                BEFORE UPDATE ON course_student_documents
                FOR EACH ROW
                EXECUTE FUNCTION public.update_updated_at_column();
        ");
    }

    public function down(): void
    {
        DB::statement('DROP TRIGGER IF EXISTS update_course_student_documents_updated_at ON course_student_documents');
        Schema::dropIfExists('course_student_documents');
    }
};
