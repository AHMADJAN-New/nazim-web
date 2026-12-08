<?php

namespace Tests\Feature;

use App\Models\CourseStudent;
use App\Models\Currency;
use App\Models\LibraryBook;
use App\Models\LibraryCopy;
use App\Models\LibraryDistributionGroup;
use App\Models\LibraryLoan;
use App\Models\Permission;
use App\Models\SchoolBranding;
use App\Models\ShortTermCourse;
use App\Models\Student;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class LibraryDistributionGroupTest extends TestCase
{
    use RefreshDatabase;

    public function test_one_borrower_can_receive_several_books_with_a_guarantee_sum_and_serials(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);

        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        [$bookA, $copyA] = $this->bookWithCopy($organization->id, $school->id, 10);
        [$bookB, $copyB] = $this->bookWithCopy($organization->id, $school->id, 15.5);

        $response = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-11-01',
            'due_date' => '2026-11-15',
            'books' => [
                [
                    'book_id' => $bookA->id,
                    'book_copy_id' => $copyA->id,
                    'serial_number' => '12',
                    'deposit_amount' => 10,
                ],
                [
                    'book_id' => $bookB->id,
                    'book_copy_id' => $copyB->id,
                    'serial_number' => '   ',
                    'deposit_amount' => 15.5,
                ],
            ],
        ]);

        $response->assertCreated();
        $groupId = $response->json('id');
        $this->assertNotEmpty($groupId);
        $this->assertEquals(25.5, (float) $response->json('deposit_total'));

        $loans = LibraryLoan::query()->where('distribution_group_id', $groupId)->get();
        $this->assertCount(2, $loans);
        $this->assertEqualsCanonicalizing(
            [$bookA->id, $bookB->id],
            $loans->pluck('book_id')->all()
        );
        $this->assertSame('12', $loans->firstWhere('book_id', $bookA->id)->serial_number);
        $this->assertNull($loans->firstWhere('book_id', $bookB->id)->serial_number);
        $this->assertSame('loaned', $copyA->fresh()->status);
        $this->assertSame('loaned', $copyB->fresh()->status);
        $this->assertSame('student', LibraryDistributionGroup::find($groupId)->borrower_type);
    }

    public function test_a_course_student_can_borrow_and_another_school_is_rejected(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);

        $course = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Tajweed',
            'status' => 'open',
        ]);
        $courseStudent = CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course->id,
            'admission_no' => 'CS-1',
            'registration_date' => '2026-11-01',
            'completion_status' => 'enrolled',
            'full_name' => 'Ahmad',
        ]);
        [$book, $copy] = $this->bookWithCopy($organization->id, $school->id, 8);

        $created = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'course_student',
            'course_student_id' => $courseStudent->id,
            'loan_date' => '2026-11-02',
            'books' => [[
                'book_id' => $book->id,
                'book_copy_id' => $copy->id,
                'serial_number' => '7',
                'deposit_amount' => 8,
            ]],
        ]);

        $created->assertCreated();
        $this->assertSame('course_student', $created->json('borrower_type'));
        $this->assertDatabaseHas('library_loans', [
            'course_student_id' => $courseStudent->id,
            'student_id' => null,
            'staff_id' => null,
            'serial_number' => '7',
        ]);

        $otherSchool = SchoolBranding::factory()->create(['organization_id' => $organization->id]);
        $otherCourse = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $otherSchool->id,
            'name' => 'Fiqh',
            'status' => 'open',
        ]);
        $otherStudent = CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $otherSchool->id,
            'course_id' => $otherCourse->id,
            'admission_no' => 'CS-2',
            'registration_date' => '2026-11-01',
            'completion_status' => 'enrolled',
            'full_name' => 'Karim',
        ]);
        [$otherBook, $otherCopy] = $this->bookWithCopy($organization->id, $school->id, 4);

        $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'course_student',
            'course_student_id' => $otherStudent->id,
            'loan_date' => '2026-11-03',
            'books' => [[
                'book_id' => $otherBook->id,
                'book_copy_id' => $otherCopy->id,
                'deposit_amount' => 4,
            ]],
        ])->assertStatus(422);
    }

    public function test_a_single_loan_still_creates_a_distribution_group(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        [$book, $copy] = $this->bookWithCopy($organization->id, $school->id, 20);

        $response = $this->jsonAs($user, 'POST', '/api/library-loans', [
            'book_id' => $book->id,
            'book_copy_id' => $copy->id,
            'student_id' => $student->id,
            'loan_date' => now()->toDateString(),
            'deposit_amount' => 20,
        ]);

        $response->assertCreated();
        $loan = LibraryLoan::query()->where('book_copy_id', $copy->id)->first();
        $this->assertNotNull($loan?->distribution_group_id);
        $this->assertEquals(20.0, (float) LibraryDistributionGroup::find($loan->distribution_group_id)->deposit_total);
    }

    public function test_updating_a_group_changes_the_serial_adds_a_book_and_resyncs_the_total(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);
        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        [$bookA, $copyA] = $this->bookWithCopy($organization->id, $school->id, 10);
        [$bookB, $copyB] = $this->bookWithCopy($organization->id, $school->id, 5);

        $created = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-11-01',
            'books' => [[
                'book_id' => $bookA->id,
                'book_copy_id' => $copyA->id,
                'serial_number' => '1',
                'deposit_amount' => 10,
            ]],
        ]);
        $created->assertCreated();
        $groupId = $created->json('id');
        $loanId = LibraryLoan::query()->where('distribution_group_id', $groupId)->value('id');

        $updated = $this->jsonAs($user, 'PUT', '/api/library-loans/groups/'.$groupId, [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-11-04',
            'books' => [
                [
                    'id' => $loanId,
                    'book_id' => $bookA->id,
                    'book_copy_id' => $copyA->id,
                    'serial_number' => '99',
                    'deposit_amount' => 12,
                ],
                [
                    'book_id' => $bookB->id,
                    'book_copy_id' => $copyB->id,
                    'serial_number' => '100',
                    'deposit_amount' => 5,
                ],
            ],
        ]);

        $updated->assertOk();
        $this->assertEquals(17.0, (float) $updated->json('deposit_total'));
        $this->assertSame('99', LibraryLoan::find($loanId)->serial_number);
        $this->assertSame('loaned', $copyB->fresh()->status);
        $this->assertSame(2, LibraryLoan::query()->where('distribution_group_id', $groupId)->count());
    }

    public function test_omitted_guarantee_stays_zero_instead_of_copying_the_book_price(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);
        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        [$book, $copy] = $this->bookWithCopy($organization->id, $school->id, 25);

        $response = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-12-01',
            'books' => [[
                'book_id' => $book->id,
                'book_copy_id' => $copy->id,
            ]],
        ]);

        $response->assertCreated();
        $loan = LibraryLoan::query()->where('book_copy_id', $copy->id)->first();
        $this->assertNotNull($loan);
        $this->assertEquals(0.0, (float) $loan->deposit_amount);
        $this->assertEquals(25.0, (float) $book->fresh()->price);
    }

    public function test_guarantee_can_differ_from_the_book_price_and_stores_the_school_currency(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);
        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        $currency = Currency::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'code' => 'AFN',
            'name' => 'Afghan Afghani',
        ]);
        [$book, $copy] = $this->bookWithCopy($organization->id, $school->id, 25);

        $response = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-12-01',
            'currency_id' => $currency->id,
            'books' => [[
                'book_id' => $book->id,
                'book_copy_id' => $copy->id,
                'deposit_amount' => 7,
            ]],
        ]);

        $response->assertCreated();
        $this->assertSame($currency->id, $response->json('currency_id'));
        $loan = LibraryLoan::query()->where('distribution_group_id', $response->json('id'))->first();
        $this->assertEquals(7.0, (float) $loan->deposit_amount);
        $this->assertEquals(25.0, (float) $book->fresh()->price);
    }

    public function test_a_book_removed_from_the_group_is_deleted_and_the_copy_is_available(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);
        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        [$bookA, $copyA] = $this->bookWithCopy($organization->id, $school->id, 10);
        [$bookB, $copyB] = $this->bookWithCopy($organization->id, $school->id, 8);

        $created = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-12-01',
            'books' => [
                [
                    'book_id' => $bookA->id,
                    'book_copy_id' => $copyA->id,
                    'deposit_amount' => 10,
                ],
                [
                    'book_id' => $bookB->id,
                    'book_copy_id' => $copyB->id,
                    'deposit_amount' => 4,
                ],
            ],
        ]);
        $created->assertCreated();
        $groupId = $created->json('id');
        $kept = LibraryLoan::query()->where('book_copy_id', $copyA->id)->first();

        $updated = $this->jsonAs($user, 'PUT', '/api/library-loans/groups/'.$groupId, [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-12-01',
            'books' => [[
                'id' => $kept->id,
                'book_id' => $bookA->id,
                'book_copy_id' => $copyA->id,
                'deposit_amount' => 6,
            ]],
        ]);

        $updated->assertOk();
        $this->assertSame(1, LibraryLoan::query()->where('distribution_group_id', $groupId)->count());
        $this->assertEquals(6.0, (float) $kept->fresh()->deposit_amount);
        $this->assertSame('available', $copyB->fresh()->status);
        $this->assertSame('loaned', $copyA->fresh()->status);
    }

    public function test_removing_every_book_deletes_the_distribution_and_frees_the_copies(): void
    {
        [$user, $organization, $school] = $this->libraryContext();
        $this->grantLoanPermissions($user, $organization->id);
        $student = Student::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
        ]);
        [$book, $copy] = $this->bookWithCopy($organization->id, $school->id, 10);

        $created = $this->jsonAs($user, 'POST', '/api/library-loans/groups', [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-12-01',
            'books' => [[
                'book_id' => $book->id,
                'book_copy_id' => $copy->id,
                'deposit_amount' => 10,
            ]],
        ]);
        $created->assertCreated();

        $updated = $this->jsonAs($user, 'PUT', '/api/library-loans/groups/'.$created->json('id'), [
            'borrower_type' => 'student',
            'student_id' => $student->id,
            'loan_date' => '2026-12-01',
            'books' => [],
        ]);

        $updated->assertNoContent();
        $this->assertNull(LibraryDistributionGroup::find($created->json('id')));
        $this->assertSame('available', $copy->fresh()->status);
    }

    /**
     * @return array{0: \App\Models\User, 1: \App\Models\Organization, 2: \App\Models\SchoolBranding}
     */
    private function libraryContext(): array
    {
        $user = $this->authenticate();

        return [$user, $this->getUserOrganization($user), $this->getUserSchool($user)];
    }

    /**
     * @return array{0: LibraryBook, 1: LibraryCopy}
     */
    private function bookWithCopy(string $organizationId, string $schoolId, float $price): array
    {
        $book = LibraryBook::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'price' => $price,
        ]);
        $copy = LibraryCopy::factory()->create([
            'book_id' => $book->id,
            'school_id' => $schoolId,
            'status' => 'available',
        ]);

        return [$book, $copy];
    }

    private function grantLoanPermissions($user, string $organizationId): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        setPermissionsTeamId($organizationId);

        foreach (['create', 'update'] as $action) {
            $permission = Permission::firstOrCreate([
                'name' => 'library_loans.'.$action,
                'guard_name' => 'web',
                'organization_id' => $organizationId,
            ], [
                'resource' => 'library_loans',
                'action' => $action,
            ]);
            $user->givePermissionTo($permission);
        }
    }
}
