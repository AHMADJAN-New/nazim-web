<?php

namespace Tests\Feature;

use App\Models\CourseStudent;
use App\Models\CourseStudentDocument;
use App\Models\Permission;
use App\Models\ShortTermCourse;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class CourseStudentFeeStatusAndDocumentsTest extends TestCase
{
    use RefreshDatabase;

    public function test_creating_course_student_with_fee_status_syncs_fee_paid(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseStudentPermissions($user, $organization->id);

        $course = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Tajweed',
            'status' => 'open',
        ]);

        $residencyType = \App\Models\ResidencyType::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Boarder',
            'code' => 'boarder-'.uniqid(),
            'is_active' => true,
        ]);

        $paid = $this->jsonAs($user, 'POST', '/api/course-students', [
            'organization_id' => $organization->id,
            'course_id' => $course->id,
            'registration_date' => now()->toDateString(),
            'full_name' => 'Ahmad',
            'fee_status' => 'waived',
            'residency_type_id' => $residencyType->id,
        ]);
        $paid->assertCreated();
        $paid->assertJsonPath('fee_status', 'waived');
        $paid->assertJsonPath('fee_paid', false);
        $paid->assertJsonPath('residency_type_id', $residencyType->id);
        $this->assertNull($paid->json('fee_paid_date'));

        $installments = $this->jsonAs($user, 'POST', '/api/course-students', [
            'organization_id' => $organization->id,
            'course_id' => $course->id,
            'registration_date' => now()->toDateString(),
            'full_name' => 'Bilal',
            'fee_status' => 'paid',
        ]);
        $installments->assertCreated();
        $installments->assertJsonPath('fee_status', 'paid');
        $installments->assertJsonPath('fee_paid', true);
        $this->assertNotNull($installments->json('fee_paid_date'));
    }

    public function test_fee_paid_checkbox_maps_to_fee_status(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseStudentPermissions($user, $organization->id);

        $course = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Fiqh',
            'status' => 'open',
        ]);

        $student = CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course->id,
            'admission_no' => 'CS-1',
            'registration_date' => now()->toDateString(),
            'completion_status' => 'enrolled',
            'full_name' => 'Karim',
            'fee_paid' => false,
            'fee_status' => 'pending',
        ]);

        $response = $this->jsonAs($user, 'PUT', '/api/course-students/'.$student->id, [
            'fee_paid' => true,
        ]);
        $response->assertOk();
        $response->assertJsonPath('fee_status', 'paid');
        $response->assertJsonPath('fee_paid', true);
    }

    public function test_course_student_documents_can_be_uploaded_listed_and_deleted(): void
    {
        Storage::fake('private');

        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseStudentPermissions($user, $organization->id);

        $course = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Hadith',
            'status' => 'open',
        ]);

        $student = CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course->id,
            'admission_no' => 'CS-2',
            'registration_date' => now()->toDateString(),
            'completion_status' => 'enrolled',
            'full_name' => 'Omar',
            'fee_status' => 'pending',
            'fee_paid' => false,
        ]);

        $file = UploadedFile::fake()->create('tazkira.pdf', 120, 'application/pdf');

        $upload = $this->actingAs($user)->post(
            '/api/course-students/'.$student->id.'/documents',
            [
                'document_type' => 'tazkira',
                'description' => 'National ID',
                'file' => $file,
            ],
            ['Accept' => 'application/json']
        );
        $upload->assertCreated();
        $upload->assertJsonPath('document_type', 'tazkira');
        $documentId = $upload->json('id');
        $this->assertNotEmpty($documentId);

        $list = $this->jsonAs($user, 'GET', '/api/course-students/'.$student->id.'/documents');
        $list->assertOk();
        $list->assertJsonCount(1);

        $delete = $this->jsonAs($user, 'DELETE', '/api/course-student-documents/'.$documentId);
        $delete->assertNoContent();

        $this->assertSoftDeleted('course_student_documents', ['id' => $documentId]);
        $this->assertSame(0, CourseStudentDocument::where('course_student_id', $student->id)->count());
    }

    public function test_updating_course_student_can_change_course(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseStudentPermissions($user, $organization->id);

        $originalCourse = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Irshad-us-Sarf',
            'status' => 'open',
        ]);

        $correctCourse = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Tajweed',
            'status' => 'open',
        ]);

        $student = CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $originalCourse->id,
            'admission_no' => 'CS-COURSE-FIX',
            'registration_date' => now()->toDateString(),
            'completion_status' => 'enrolled',
            'full_name' => 'Zaid',
            'fee_paid' => false,
            'fee_status' => 'pending',
        ]);

        $response = $this->jsonAs($user, 'PUT', '/api/course-students/'.$student->id, [
            'course_id' => $correctCourse->id,
        ]);

        $response->assertOk();
        $response->assertJsonPath('course_id', $correctCourse->id);
        $this->assertDatabaseHas('course_students', [
            'id' => $student->id,
            'course_id' => $correctCourse->id,
        ]);
    }

    private function grantCourseStudentPermissions($user, string $organizationId): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        setPermissionsTeamId($organizationId);

        foreach (['read', 'create', 'update', 'delete'] as $action) {
            $permission = Permission::firstOrCreate([
                'name' => 'course_students.'.$action,
                'guard_name' => 'web',
                'organization_id' => $organizationId,
            ], [
                'resource' => 'course_students',
                'action' => $action,
            ]);
            $user->givePermissionTo($permission);
        }

        setPermissionsTeamId(null);
    }
}
