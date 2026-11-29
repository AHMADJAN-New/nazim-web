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
        Schema::create('library_distribution_groups', function (Blueprint $table) {
            $table->uuid('id')->primary()->default(DB::raw('gen_random_uuid()'));
            $table->uuid('organization_id');
            $table->uuid('school_id')->nullable();
            $table->string('borrower_type', 32)->default('student');
            $table->uuid('student_id')->nullable();
            $table->uuid('staff_id')->nullable();
            $table->uuid('course_student_id')->nullable();
            $table->date('loan_date');
            $table->date('due_date')->nullable();
            $table->decimal('deposit_total', 12, 2)->default(0);
            $table->text('notes')->nullable();
            $table->timestamps();
            $table->softDeletes();

            $table->foreign('organization_id', 'ldg_org_id_fk')
                ->references('id')->on('organizations')->cascadeOnDelete();
            $table->foreign('school_id', 'ldg_school_id_fk')
                ->references('id')->on('school_branding')->nullOnDelete();
            $table->foreign('course_student_id', 'ldg_course_student_id_fk')
                ->references('id')->on('course_students')->nullOnDelete();

            $table->index('organization_id', 'ldg_org_idx');
            $table->index('school_id', 'ldg_school_idx');
            $table->index('student_id', 'ldg_student_idx');
            $table->index('staff_id', 'ldg_staff_idx');
            $table->index('course_student_id', 'ldg_course_student_idx');
            $table->index(['organization_id', 'school_id', 'loan_date'], 'ldg_org_school_date_idx');
        });

        Schema::table('library_loans', function (Blueprint $table) {
            $table->uuid('distribution_group_id')->nullable();
            $table->uuid('course_student_id')->nullable();
            $table->string('serial_number', 100)->nullable();

            $table->foreign('distribution_group_id', 'll_dist_group_id_fk')
                ->references('id')->on('library_distribution_groups')->nullOnDelete();
            $table->foreign('course_student_id', 'll_course_student_id_fk')
                ->references('id')->on('course_students')->nullOnDelete();

            $table->index('distribution_group_id', 'll_dist_group_idx');
            $table->index('course_student_id', 'll_course_student_idx');
        });

        $this->backfillGroups();
    }

    public function down(): void
    {
        Schema::table('library_loans', function (Blueprint $table) {
            $table->dropIndex('ll_course_student_idx');
            $table->dropIndex('ll_dist_group_idx');
            $table->dropForeign('ll_course_student_id_fk');
            $table->dropForeign('ll_dist_group_id_fk');
            $table->dropColumn(['distribution_group_id', 'course_student_id', 'serial_number']);
        });

        Schema::dropIfExists('library_distribution_groups');
    }

    private function backfillGroups(): void
    {
        $loans = DB::table('library_loans')
            ->whereNull('distribution_group_id')
            ->orderBy('loan_date')
            ->get([
                'id',
                'organization_id',
                'school_id',
                'student_id',
                'staff_id',
                'loan_date',
                'due_date',
                'deposit_amount',
                'created_at',
            ]);

        $buckets = [];
        foreach ($loans as $loan) {
            $loanDate = substr((string) $loan->loan_date, 0, 10);
            $key = implode('|', [
                $loan->organization_id,
                $loan->school_id ?? '',
                $loan->student_id ?? '',
                $loan->staff_id ?? '',
                $loanDate,
            ]);
            $buckets[$key][] = $loan;
        }

        $now = now();
        foreach ($buckets as $rows) {
            $first = $rows[0];
            $groupId = (string) Str::uuid();
            $total = 0.0;
            $dueDate = null;
            $createdAt = $first->created_at ?? $now;
            $ids = [];

            foreach ($rows as $row) {
                $total += (float) ($row->deposit_amount ?? 0);
                $ids[] = $row->id;
                if ($dueDate === null && $row->due_date) {
                    $dueDate = substr((string) $row->due_date, 0, 10);
                }
                if ($row->created_at && $row->created_at < $createdAt) {
                    $createdAt = $row->created_at;
                }
            }

            $borrowerType = $first->student_id ? 'student' : ($first->staff_id ? 'staff' : 'student');

            DB::table('library_distribution_groups')->insert([
                'id' => $groupId,
                'organization_id' => $first->organization_id,
                'school_id' => $first->school_id,
                'borrower_type' => $borrowerType,
                'student_id' => $first->student_id,
                'staff_id' => $first->staff_id,
                'course_student_id' => null,
                'loan_date' => substr((string) $first->loan_date, 0, 10),
                'due_date' => $dueDate,
                'deposit_total' => $total,
                'notes' => null,
                'created_at' => $createdAt,
                'updated_at' => $now,
            ]);

            DB::table('library_loans')
                ->whereIn('id', $ids)
                ->update(['distribution_group_id' => $groupId]);
        }
    }
};
