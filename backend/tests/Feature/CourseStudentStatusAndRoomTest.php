<?php

namespace Tests\Feature;

use App\Models\Building;
use App\Models\CourseStudent;
use App\Models\Permission;
use App\Models\Room;
use App\Models\ShortTermCourse;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class CourseStudentStatusAndRoomTest extends TestCase
{
    use RefreshDatabase;

    public function test_create_and_update_with_new_statuses_and_room_id(): void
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
            'start_date' => '2025-03-01',
        ]);

        $building = Building::create([
            'building_name' => 'Hostel A',
            'school_id' => $school->id,
        ]);

        $room = Room::create([
            'room_number' => 'R-'.Str::upper(Str::random(4)),
            'building_id' => $building->id,
            'school_id' => $school->id,
        ]);

        $created = $this->jsonAs($user, 'POST', '/api/course-students', [
            'organization_id' => $organization->id,
            'course_id' => $course->id,
            'registration_date' => now()->toDateString(),
            'full_name' => 'Ahmad',
            'completion_status' => 'applicant',
            'room_id' => $room->id,
        ]);

        $created->assertCreated();
        $created->assertJsonPath('completion_status', 'applicant');
        $created->assertJsonPath('room_id', $room->id);
        $studentId = $created->json('id');

        $updated = $this->jsonAs($user, 'PUT', '/api/course-students/'.$studentId, [
            'completion_status' => 'active',
            'room_id' => null,
        ]);

        $updated->assertOk();
        $updated->assertJsonPath('completion_status', 'active');
        $this->assertNull($updated->json('room_id'));

        $inactive = $this->jsonAs($user, 'PUT', '/api/course-students/'.$studentId, [
            'completion_status' => 'inactive',
            'room_id' => $room->id,
        ]);

        $inactive->assertOk();
        $inactive->assertJsonPath('completion_status', 'inactive');
        $inactive->assertJsonPath('room_id', $room->id);
    }

    public function test_index_filters_by_completion_status_and_year(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseStudentPermissions($user, $organization->id);

        $course2024 = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Course 2024',
            'status' => 'open',
            'start_date' => '2024-05-10',
        ]);

        $course2025 = ShortTermCourse::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'name' => 'Course 2025',
            'status' => 'open',
            'start_date' => '2025-02-15',
        ]);

        CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course2024->id,
            'admission_no' => 'CS-2024-1',
            'registration_date' => '2024-05-11',
            'completion_status' => 'active',
            'full_name' => 'Active 2024',
        ]);

        CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course2025->id,
            'admission_no' => 'CS-2025-1',
            'registration_date' => '2025-02-16',
            'completion_status' => 'applicant',
            'full_name' => 'Applicant 2025',
        ]);

        CourseStudent::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course2025->id,
            'admission_no' => 'CS-2025-2',
            'registration_date' => '2025-02-17',
            'completion_status' => 'dropped',
            'full_name' => 'Dropped 2025',
        ]);

        $byStatus = $this->jsonAs($user, 'GET', '/api/course-students', [
            'completion_status' => 'applicant',
        ]);
        $byStatus->assertOk();
        $statusData = collect($byStatus->json('data') ?? $byStatus->json());
        $this->assertTrue($statusData->contains(fn ($row) => ($row['full_name'] ?? null) === 'Applicant 2025'));
        $this->assertFalse($statusData->contains(fn ($row) => ($row['full_name'] ?? null) === 'Active 2024'));

        $byYear = $this->jsonAs($user, 'GET', '/api/course-students', [
            'year' => 2025,
        ]);
        $byYear->assertOk();
        $yearData = collect($byYear->json('data') ?? $byYear->json());
        $this->assertTrue($yearData->contains(fn ($row) => ($row['full_name'] ?? null) === 'Applicant 2025'));
        $this->assertTrue($yearData->contains(fn ($row) => ($row['full_name'] ?? null) === 'Dropped 2025'));
        $this->assertFalse($yearData->contains(fn ($row) => ($row['full_name'] ?? null) === 'Active 2024'));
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
