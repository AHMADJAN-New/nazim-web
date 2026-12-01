<?php

namespace App\Http\Controllers;

use App\Models\CourseStudent;
use App\Models\Currency;
use App\Models\LibraryBook;
use App\Models\LibraryCopy;
use App\Models\LibraryDistributionGroup;
use App\Models\LibraryLoan;
use App\Models\Staff;
use App\Models\Student;
use App\Services\ActivityLogService;
use App\Services\Notifications\NotificationService;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class LibraryLoanController extends Controller
{
    public function __construct(
        private ActivityLogService $activityLogService,
        private NotificationService $notificationService
    ) {}

    public function index(Request $request)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json([]);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.read')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);

        $query = LibraryLoan::with($this->loanRelations())
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->orderByDesc('loan_date');

        if ($request->boolean('open_only')) {
            $query->whereNull('returned_at');
        }

        if ($request->get('due_before')) {
            $query->whereDate('due_date', '<=', $request->get('due_before'));
        }

        $loans = $query->get();

        return response()->json($loans);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'book_id' => 'required|uuid|exists:library_books,id',
            'book_copy_id' => 'required|uuid|exists:library_copies,id',
            'student_id' => 'nullable|uuid',
            'staff_id' => 'nullable|uuid',
            'loan_date' => 'required|date',
            'due_date' => 'nullable|date',
            'deposit_amount' => 'nullable|numeric|min:0',
            'fee_retained' => 'nullable|numeric|min:0',
            'notes' => 'nullable|string',
            'serial_number' => 'nullable|string|max:100',
            'course_student_id' => 'nullable|uuid',
        ]);

        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.create')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);
        $copy = LibraryCopy::where('school_id', $currentSchoolId)->findOrFail($data['book_copy_id']);
        if ($copy->status !== 'available') {
            return response()->json(['error' => 'Copy not available'], 422);
        }

        // Validate book belongs to current school
        $book = LibraryBook::where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->whereNull('deleted_at')
            ->find($data['book_id']);
        if (! $book) {
            return response()->json(['error' => 'Book not found'], 404);
        }

        if (! empty($data['course_student_id'])) {
            $this->assertBorrowerExists(
                CourseStudent::class,
                $data['course_student_id'],
                $profile->organization_id,
                $currentSchoolId,
                'course_student_id',
                'Course student not found'
            );
            $data['student_id'] = null;
            $data['staff_id'] = null;
        }

        $borrower = $this->borrowerAttributes($data);
        $deposit = $data['deposit_amount'] ?? 0;

        $group = LibraryDistributionGroup::create([
            'organization_id' => $profile->organization_id,
            'school_id' => $currentSchoolId,
            'borrower_type' => $borrower['borrower_type'],
            'student_id' => $borrower['student_id'],
            'staff_id' => $borrower['staff_id'],
            'course_student_id' => $borrower['course_student_id'],
            'loan_date' => $data['loan_date'],
            'due_date' => $data['due_date'] ?? null,
            'deposit_total' => $deposit,
            'notes' => $data['notes'] ?? null,
        ]);

        $loan = LibraryLoan::create([
            'organization_id' => $profile->organization_id,
            'school_id' => $currentSchoolId,
            'distribution_group_id' => $group->id,
            'book_id' => $data['book_id'],
            'book_copy_id' => $data['book_copy_id'],
            'student_id' => $borrower['student_id'],
            'staff_id' => $borrower['staff_id'],
            'course_student_id' => $borrower['course_student_id'],
            'serial_number' => $this->cleanSerial($data['serial_number'] ?? null),
            'assigned_by' => $user->id,
            'loan_date' => $data['loan_date'],
            'due_date' => $data['due_date'] ?? null,
            'deposit_amount' => $deposit,
            'fee_retained' => $data['fee_retained'] ?? 0,
            'notes' => $data['notes'] ?? null,
        ]);

        $copy->update(['status' => 'loaned']);

        // Load relationships for notification
        $loan->load(['book', 'copy']);

        // Log library loan creation
        try {
            $bookTitle = $loan->book?->title ?? 'Unknown';
            $borrowerType = $loan->course_student_id
                ? 'course_student'
                : ($loan->student_id ? 'student' : ($loan->staff_id ? 'staff' : 'unknown'));
            $this->activityLogService->logCreate(
                subject: $loan,
                description: "Loaned library book {$bookTitle} to {$borrowerType}",
                properties: [
                    'library_loan_id' => $loan->id,
                    'book_id' => $loan->book_id,
                    'book_copy_id' => $loan->book_copy_id,
                    'student_id' => $loan->student_id,
                    'staff_id' => $loan->staff_id,
                    'loan_date' => $loan->loan_date,
                    'due_date' => $loan->due_date,
                ],
                request: $request
            );
        } catch (\Exception $e) {
            \Log::warning('Failed to log library loan creation: '.$e->getMessage());
        }

        // Notify if book is overdue or due soon
        try {
            $now = Carbon::now();
            $dueDate = $loan->due_date ? Carbon::parse($loan->due_date) : null;

            if ($dueDate) {
                if ($dueDate->isPast()) {
                    // Book is already overdue
                    $this->notificationService->notify(
                        'library.book_overdue',
                        $loan,
                        $user,
                        [
                            'title' => 'Book Overdue',
                            'body' => "The book '{$loan->book->title}' is overdue. Please return it as soon as possible.",
                            'url' => "/library/loans/{$loan->id}",
                        ]
                    );
                } elseif ($dueDate->diffInDays($now) <= 3) {
                    // Book is due within 3 days
                    $this->notificationService->notify(
                        'library.book_due_soon',
                        $loan,
                        $user,
                        [
                            'title' => 'Book Due Soon',
                            'body' => "The book '{$loan->book->title}' is due in {$dueDate->diffInDays($now)} day(s).",
                            'url' => "/library/loans/{$loan->id}",
                        ]
                    );
                }
            }
        } catch (\Exception $e) {
            \Log::warning('Failed to send library loan notification', [
                'loan_id' => $loan->id,
                'error' => $e->getMessage(),
            ]);
        }

        return response()->json($loan, 201);
    }

    public function update(Request $request, string $id)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.update')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            \Log::warning('Permission check failed for library_loans.update: '.$e->getMessage());

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        if (! preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
            return response()->json(['error' => 'Invalid loan ID format'], 400);
        }

        $data = $request->validate([
            'student_id' => 'nullable|uuid',
            'staff_id' => 'nullable|uuid',
            'loan_date' => 'required|date',
            'due_date' => 'nullable|date',
            'deposit_amount' => 'nullable|numeric|min:0',
            'notes' => 'nullable|string',
            'serial_number' => 'nullable|string|max:100',
            'course_student_id' => 'nullable|uuid',
        ]);

        if (empty($data['student_id']) && empty($data['staff_id']) && empty($data['course_student_id'])) {
            return response()->json(['error' => 'Borrower is required'], 422);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);
        $loan = LibraryLoan::where('id', $id)
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->first();

        if (! $loan) {
            return response()->json(['error' => 'Loan not found'], 404);
        }

        $borrower = $this->borrowerAttributes($data);
        if ($borrower['course_student_id']) {
            $this->assertBorrowerExists(
                CourseStudent::class,
                $borrower['course_student_id'],
                $profile->organization_id,
                $currentSchoolId,
                'course_student_id',
                'Course student not found'
            );
        }

        $loan->update([
            'student_id' => $borrower['student_id'],
            'staff_id' => $borrower['staff_id'],
            'course_student_id' => $borrower['course_student_id'],
            'serial_number' => array_key_exists('serial_number', $data)
                ? $this->cleanSerial($data['serial_number'])
                : $loan->serial_number,
            'loan_date' => $data['loan_date'],
            'due_date' => $data['due_date'] ?? null,
            'deposit_amount' => $data['deposit_amount'] ?? $loan->deposit_amount,
            'notes' => array_key_exists('notes', $data) ? $data['notes'] : $loan->notes,
        ]);

        if ($loan->distribution_group_id) {
            LibraryDistributionGroup::query()
                ->where('id', $loan->distribution_group_id)
                ->where('organization_id', $profile->organization_id)
                ->update([
                    'borrower_type' => $borrower['borrower_type'],
                    'student_id' => $borrower['student_id'],
                    'staff_id' => $borrower['staff_id'],
                    'course_student_id' => $borrower['course_student_id'],
                ]);
            $this->syncGroupDepositTotal($loan->distribution_group_id);
        }

        return response()->json($loan->fresh()->load($this->loanRelations()));
    }

    public function destroy(Request $request, string $id)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.update')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            \Log::warning('Permission check failed for library_loans.update: '.$e->getMessage());

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        if (! preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
            return response()->json(['error' => 'Invalid loan ID format'], 400);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);
        $loan = LibraryLoan::where('id', $id)
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->first();

        if (! $loan) {
            return response()->json(['error' => 'Loan not found'], 404);
        }

        DB::transaction(function () use ($loan) {
            $groupId = $loan->distribution_group_id;

            $this->releaseLoanCopy($loan);
            $loan->delete();

            if ($groupId) {
                $remaining = LibraryLoan::where('distribution_group_id', $groupId)->count();
                if ($remaining === 0) {
                    LibraryDistributionGroup::where('id', $groupId)->delete();
                } else {
                    $this->syncGroupDepositTotal($groupId);
                }
            }
        });

        return response()->noContent();
    }

    public function returnCopy(Request $request, string $id)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.update')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            \Log::warning('Permission check failed for library_loans.update: '.$e->getMessage());

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        // Validate UUID format
        if (! preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
            return response()->json(['error' => 'Invalid loan ID format'], 400);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);
        $loan = LibraryLoan::where('id', $id)
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->first();

        if (! $loan) {
            return response()->json(['error' => 'Loan not found'], 404);
        }

        if ($loan->returned_at) {
            return response()->json(['error' => 'This loan has already been returned'], 422);
        }

        $data = $request->validate([
            'returned_at' => 'nullable|date',
            'fee_retained' => 'nullable|numeric|min:0',
            'refunded' => 'nullable|boolean',
            'notes' => 'nullable|string',
        ]);

        try {
            // Capture old values before update
            $oldValues = $loan->only(['returned_at', 'fee_retained', 'refunded', 'notes']);

            $loan->update([
                'returned_at' => $data['returned_at'] ?? Carbon::now()->toDateString(),
                'fee_retained' => $data['fee_retained'] ?? $loan->fee_retained,
                'refunded' => $data['refunded'] ?? $loan->refunded,
                'notes' => $data['notes'] ?? $loan->notes,
            ]);

            // Update copy status to available
            if ($loan->copy) {
                $loan->copy->update(['status' => 'available']);
            }

            // Load relationships
            $loan->fresh()->load(['book', 'copy']);

            // Log library loan return
            try {
                $bookTitle = $loan->book?->title ?? 'Unknown';
                $this->activityLogService->logEvent(
                    subject: $loan,
                    event: 'library_loan_returned',
                    description: "Returned library book {$bookTitle}",
                    properties: [
                        'library_loan_id' => $loan->id,
                        'book_id' => $loan->book_id,
                        'book_copy_id' => $loan->book_copy_id,
                        'old_values' => $oldValues,
                        'new_values' => $loan->only(['returned_at', 'fee_retained', 'refunded', 'notes']),
                    ],
                    request: $request
                );
            } catch (\Exception $e) {
                \Log::warning('Failed to log library loan return: '.$e->getMessage());
            }

            // Notify about return (optional - asset.returned equivalent)
            // Note: Library doesn't have a specific "returned" event, but we could add one if needed

            return response()->json($loan);
        } catch (\Exception $e) {
            \Log::error('Error returning loan: '.$e->getMessage(), [
                'loan_id' => $id,
                'user_id' => $user->id,
                'trace' => $e->getTraceAsString(),
            ]);

            return response()->json(['error' => 'Failed to return loan. Please try again.'], 500);
        }
    }

    public function dueSoon(Request $request)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json([]);
        }

        $days = (int) ($request->get('days') ?? 7);
        $date = Carbon::now()->addDays($days)->toDateString();

        $currentSchoolId = $this->getCurrentSchoolId($request);
        $loans = LibraryLoan::with($this->loanRelations())
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->whereNull('returned_at')
            ->whereDate('due_date', '<=', $date)
            ->orderBy('due_date')
            ->get();

        return response()->json($loans);
    }

    public function storeGroup(Request $request)
    {
        $data = $request->validate($this->groupRules());

        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.create')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            \Log::warning('Permission check failed for library_loans.create: '.$e->getMessage());

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);
        $borrower = $this->borrowerFromType($data, $profile->organization_id, $currentSchoolId);
        $this->assertCurrency($data['currency_id'] ?? null, $profile->organization_id, $currentSchoolId);
        $this->assertUniqueCopies($data['books']);

        $group = DB::transaction(function () use ($data, $user, $profile, $currentSchoolId, $borrower, $request) {
            $group = LibraryDistributionGroup::create([
                'organization_id' => $profile->organization_id,
                'school_id' => $currentSchoolId,
                'borrower_type' => $borrower['borrower_type'],
                'student_id' => $borrower['student_id'],
                'staff_id' => $borrower['staff_id'],
                'course_student_id' => $borrower['course_student_id'],
                'loan_date' => $data['loan_date'],
                'due_date' => $data['due_date'] ?? null,
                'deposit_total' => 0,
                'currency_id' => $data['currency_id'] ?? null,
                'notes' => $data['notes'] ?? null,
            ]);

            foreach ($data['books'] as $line) {
                $this->createLoanLine(
                    $line,
                    $group,
                    $borrower,
                    $data,
                    $profile->organization_id,
                    $currentSchoolId,
                    $user->id
                );
            }

            $this->syncGroupDepositTotal($group->id);

            try {
                $this->activityLogService->logCreate(
                    subject: $group,
                    description: 'Created a library distribution with '.count($data['books']).' book(s)',
                    properties: [
                        'distribution_group_id' => $group->id,
                        'borrower_type' => $borrower['borrower_type'],
                        'book_count' => count($data['books']),
                    ],
                    request: $request
                );
            } catch (\Exception $e) {
                \Log::warning('Failed to log library distribution: '.$e->getMessage());
            }

            return $group->fresh()->load([
                'currency',
                'loans' => function ($query) {
                    $query->with($this->loanRelations());
                },
            ]);
        });

        return response()->json($group, 201);
    }

    public function updateGroup(Request $request, string $id)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo('library_loans.update')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            \Log::warning('Permission check failed for library_loans.update: '.$e->getMessage());

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        if (! preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i', $id)) {
            return response()->json(['error' => 'Invalid distribution ID format'], 400);
        }

        $data = $request->validate($this->groupRules(false));
        $currentSchoolId = $this->getCurrentSchoolId($request);

        $group = LibraryDistributionGroup::query()
            ->where('id', $id)
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->first();

        if (! $group) {
            return response()->json(['error' => 'Distribution not found'], 404);
        }

        if (($data['books'] ?? []) === []) {
            $group->load('loans.copy');
            DB::transaction(function () use ($group) {
                foreach ($group->loans as $loan) {
                    $this->releaseLoanCopy($loan);
                    $loan->delete();
                }
                $group->delete();
            });

            return response()->noContent();
        }

        $borrower = $this->borrowerFromType($data, $profile->organization_id, $currentSchoolId);
        $this->assertCurrency($data['currency_id'] ?? null, $profile->organization_id, $currentSchoolId);
        $this->assertUniqueCopies($data['books']);

        $group = DB::transaction(function () use ($data, $group, $borrower, $profile, $currentSchoolId, $user) {
            $group->update([
                'borrower_type' => $borrower['borrower_type'],
                'student_id' => $borrower['student_id'],
                'staff_id' => $borrower['staff_id'],
                'course_student_id' => $borrower['course_student_id'],
                'loan_date' => $data['loan_date'],
                'due_date' => $data['due_date'] ?? null,
                'currency_id' => array_key_exists('currency_id', $data) ? $data['currency_id'] : $group->currency_id,
                'notes' => array_key_exists('notes', $data) ? $data['notes'] : $group->notes,
            ]);

            $touchedIds = [];
            foreach ($data['books'] as $line) {
                if (! empty($line['id'])) {
                    $loan = LibraryLoan::query()
                        ->where('id', $line['id'])
                        ->where('distribution_group_id', $group->id)
                        ->where('organization_id', $profile->organization_id)
                        ->where('school_id', $currentSchoolId)
                        ->first();

                    if (! $loan) {
                        throw ValidationException::withMessages([
                            'books' => ['One of the books is not part of this distribution'],
                        ]);
                    }

                    $loan->update([
                        'student_id' => $borrower['student_id'],
                        'staff_id' => $borrower['staff_id'],
                        'course_student_id' => $borrower['course_student_id'],
                        'serial_number' => $this->cleanSerial($line['serial_number'] ?? null),
                        'loan_date' => $data['loan_date'],
                        'due_date' => $data['due_date'] ?? null,
                        'deposit_amount' => $line['deposit_amount'] ?? $loan->deposit_amount,
                    ]);
                    $touchedIds[] = $loan->id;

                    continue;
                }

                $created = $this->createLoanLine(
                    $line,
                    $group,
                    $borrower,
                    $data,
                    $profile->organization_id,
                    $currentSchoolId,
                    $user->id
                );
                $touchedIds[] = $created->id;
            }

            if ($touchedIds !== []) {
                $omitted = LibraryLoan::query()
                    ->where('distribution_group_id', $group->id)
                    ->whereNotIn('id', $touchedIds)
                    ->get();

                foreach ($omitted as $omittedLoan) {
                    $this->releaseLoanCopy($omittedLoan);
                    $omittedLoan->delete();
                }
            }

            $this->syncGroupDepositTotal($group->id);

            return $group->fresh()->load([
                'currency',
                'loans' => function ($query) {
                    $query->with($this->loanRelations());
                },
            ]);
        });

        return response()->json($group);
    }

    /**
     * @return array<string, mixed>
     */
    private function loanRelations(): array
    {
        return [
            'distributionGroup.currency',
            'book' => function ($builder) {
                $builder->with('category');
            },
            'copy',
            'student' => function ($builder) {
                $builder->select('id', 'full_name', 'father_name', 'admission_no');
            },
            'staff' => function ($builder) {
                $builder->select('id', 'first_name', 'father_name');
            },
            'courseStudent' => function ($builder) {
                $builder->select('id', 'full_name', 'father_name', 'admission_no');
            },
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function groupRules(bool $requireBook = true): array
    {
        return [
            'borrower_type' => 'required|in:student,staff,course_student',
            'student_id' => 'nullable|uuid',
            'staff_id' => 'nullable|uuid',
            'course_student_id' => 'nullable|uuid',
            'loan_date' => 'required|date',
            'due_date' => 'nullable|date',
            'notes' => 'nullable|string',
            'books' => $requireBook ? 'required|array|min:1' : 'present|array',
            'books.*.id' => 'nullable|uuid',
            'books.*.book_id' => 'required|uuid',
            'books.*.book_copy_id' => 'required|uuid',
            'books.*.serial_number' => 'nullable|string|max:100',
            'books.*.deposit_amount' => 'nullable|numeric|min:0',
            'currency_id' => 'nullable|uuid',
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{borrower_type: string, student_id: ?string, staff_id: ?string, course_student_id: ?string}
     */
    private function borrowerAttributes(array $data): array
    {
        $courseStudentId = $data['course_student_id'] ?? null;
        $studentId = $courseStudentId ? null : ($data['student_id'] ?? null);
        $staffId = $courseStudentId ? null : ($data['staff_id'] ?? null);

        $borrowerType = 'student';
        if ($courseStudentId) {
            $borrowerType = 'course_student';
        } elseif ($studentId) {
            $borrowerType = 'student';
        } elseif ($staffId) {
            $borrowerType = 'staff';
        }

        return [
            'borrower_type' => $borrowerType,
            'student_id' => $studentId,
            'staff_id' => $staffId,
            'course_student_id' => $courseStudentId,
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{borrower_type: string, student_id: ?string, staff_id: ?string, course_student_id: ?string}
     */
    private function borrowerFromType(array $data, string $organizationId, string $schoolId): array
    {
        $type = $data['borrower_type'];
        $studentId = $type === 'student' ? ($data['student_id'] ?? null) : null;
        $staffId = $type === 'staff' ? ($data['staff_id'] ?? null) : null;
        $courseStudentId = $type === 'course_student' ? ($data['course_student_id'] ?? null) : null;

        if ($type === 'student' && ! $studentId) {
            throw ValidationException::withMessages(['student_id' => ['Borrower is required']]);
        }
        if ($type === 'staff' && ! $staffId) {
            throw ValidationException::withMessages(['staff_id' => ['Borrower is required']]);
        }
        if ($type === 'course_student' && ! $courseStudentId) {
            throw ValidationException::withMessages(['course_student_id' => ['Borrower is required']]);
        }

        if ($studentId) {
            $this->assertBorrowerExists(Student::class, $studentId, $organizationId, $schoolId, 'student_id', 'Student not found');
        }
        if ($staffId) {
            $this->assertBorrowerExists(Staff::class, $staffId, $organizationId, $schoolId, 'staff_id', 'Staff not found');
        }
        if ($courseStudentId) {
            $this->assertBorrowerExists(CourseStudent::class, $courseStudentId, $organizationId, $schoolId, 'course_student_id', 'Course student not found');
        }

        return [
            'borrower_type' => $type,
            'student_id' => $studentId,
            'staff_id' => $staffId,
            'course_student_id' => $courseStudentId,
        ];
    }

    /**
     * @param  class-string<Student|Staff|CourseStudent>  $modelClass
     */
    private function assertBorrowerExists(
        string $modelClass,
        string $id,
        string $organizationId,
        string $schoolId,
        string $field,
        string $message
    ): void {
        $exists = $modelClass::query()
            ->where('id', $id)
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->exists();

        if (! $exists) {
            throw ValidationException::withMessages([$field => [$message]]);
        }
    }

    /**
     * @param  array<int, array<string, mixed>>  $books
     */
    private function assertUniqueCopies(array $books): void
    {
        $seen = [];
        foreach ($books as $line) {
            if (! empty($line['id'])) {
                continue;
            }
            $copyId = $line['book_copy_id'] ?? null;
            if (! $copyId) {
                continue;
            }
            if (isset($seen[$copyId])) {
                throw ValidationException::withMessages([
                    'books' => ['Each copy can only be added once'],
                ]);
            }
            $seen[$copyId] = true;
        }
    }

    /**
     * @param  array<string, mixed>  $line
     * @param  array{borrower_type: string, student_id: ?string, staff_id: ?string, course_student_id: ?string}  $borrower
     * @param  array<string, mixed>  $data
     */
    private function createLoanLine(
        array $line,
        LibraryDistributionGroup $group,
        array $borrower,
        array $data,
        string $organizationId,
        string $schoolId,
        string $userId
    ): LibraryLoan {
        $book = LibraryBook::query()
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->whereNull('deleted_at')
            ->find($line['book_id']);

        if (! $book) {
            throw ValidationException::withMessages(['books' => ['Book not found']]);
        }

        $copy = LibraryCopy::query()
            ->where('id', $line['book_copy_id'])
            ->where('school_id', $schoolId)
            ->lockForUpdate()
            ->first();

        if (! $copy || $copy->book_id !== $book->id) {
            throw ValidationException::withMessages(['books' => ['Copy not found for this book']]);
        }

        if ($copy->status !== 'available') {
            throw ValidationException::withMessages(['books' => ['Copy not available']]);
        }

        $deposit = array_key_exists('deposit_amount', $line) && $line['deposit_amount'] !== null
            ? $line['deposit_amount']
            : ($book->price ?? 0);

        $loan = LibraryLoan::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'distribution_group_id' => $group->id,
            'book_id' => $book->id,
            'book_copy_id' => $copy->id,
            'student_id' => $borrower['student_id'],
            'staff_id' => $borrower['staff_id'],
            'course_student_id' => $borrower['course_student_id'],
            'serial_number' => $this->cleanSerial($line['serial_number'] ?? null),
            'assigned_by' => $userId,
            'loan_date' => $data['loan_date'],
            'due_date' => $data['due_date'] ?? null,
            'deposit_amount' => $deposit,
            'fee_retained' => 0,
            'notes' => $data['notes'] ?? null,
        ]);

        $copy->update(['status' => 'loaned']);

        return $loan;
    }

    private function assertCurrency(?string $currencyId, string $organizationId, string $schoolId): void
    {
        if (! $currencyId) {
            return;
        }

        $exists = Currency::query()
            ->where('id', $currencyId)
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->whereNull('deleted_at')
            ->exists();

        if (! $exists) {
            throw ValidationException::withMessages([
                'currency_id' => ['Select a currency that belongs to this school'],
            ]);
        }
    }

    private function releaseLoanCopy(LibraryLoan $loan): void
    {
        if ($loan->returned_at || ! $loan->book_copy_id) {
            return;
        }

        $copy = $loan->copy;
        if (! $copy || $copy->status !== 'loaned') {
            return;
        }

        $otherOpenLoan = LibraryLoan::query()
            ->where('book_copy_id', $loan->book_copy_id)
            ->where('id', '!=', $loan->id)
            ->whereNull('returned_at')
            ->exists();

        if (! $otherOpenLoan) {
            $copy->update(['status' => 'available']);
        }
    }

    private function syncGroupDepositTotal(?string $groupId): void
    {
        if (! $groupId) {
            return;
        }

        $total = (float) LibraryLoan::query()
            ->where('distribution_group_id', $groupId)
            ->sum('deposit_amount');

        LibraryDistributionGroup::query()
            ->where('id', $groupId)
            ->update(['deposit_total' => $total]);
    }

    private function cleanSerial(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }

        $trimmed = trim($value);

        return $trimmed === '' ? null : $trimmed;
    }
}
