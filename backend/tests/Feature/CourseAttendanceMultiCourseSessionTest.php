<?php

namespace Tests\Feature;

use App\Models\CourseAttendanceRecord;
use App\Models\CourseAttendanceSession;
use App\Models\CourseStudent;
use App\Models\Permission;
use App\Models\SchoolBranding;
use App\Models\ShortTermCourse;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class CourseAttendanceMultiCourseSessionTest extends TestCase
{
    use RefreshDatabase;

    public function test_one_session_can_group_students_from_different_courses(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseAttendancePermissions($user, $organization->id);

        $courseA = $this->course($organization->id, $school->id, 'Tajweed');
        $courseB = $this->course($organization->id, $school->id, 'Fiqh');
        $courseC = $this->course($organization->id, $school->id, 'Seerah');

        $studentA = $this->enroll($organization->id, $school->id, $courseA->id, 'A-100', 'Ahmad', 'CARD-A');
        $studentB = $this->enroll($organization->id, $school->id, $courseB->id, 'B-200', 'Bilal', 'CARD-B');
        $studentC = $this->enroll($organization->id, $school->id, $courseC->id, 'C-300', 'Karim', 'CARD-C');

        $session = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions', [
            'course_ids' => [$courseA->id, $courseB->id],
            'session_date' => now()->toDateString(),
            'method' => 'manual',
            'session_title' => 'Combined evening',
        ]);
        $session->assertCreated();
        $session->assertJsonPath('course_id', $courseA->id);
        $this->assertEqualsCanonicalizing(
            [$courseA->id, $courseB->id],
            collect($session->json('courses'))->pluck('id')->all()
        );
        $this->assertSame(2, DB::table('course_attendance_session_courses')
            ->where('course_attendance_session_id', $session->json('id'))
            ->whereNull('deleted_at')
            ->count());

        $roster = $this->jsonAs($user, 'GET', '/api/course-attendance-sessions/roster?session_id='.$session->json('id'));
        $roster->assertOk();
        $roster->assertJsonCount(2);
        $this->assertEqualsCanonicalizing(
            [$studentA->id, $studentB->id],
            collect($roster->json())->pluck('id')->all()
        );

        $marked = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions/'.$session->json('id').'/records', [
            'records' => [
                ['course_student_id' => $studentA->id, 'status' => 'present'],
                ['course_student_id' => $studentB->id, 'status' => 'late'],
            ],
        ]);
        $marked->assertOk();

        $this->assertSame($courseA->id, CourseAttendanceRecord::where('course_student_id', $studentA->id)->value('course_id'));
        $this->assertSame($courseB->id, CourseAttendanceRecord::where('course_student_id', $studentB->id)->value('course_id'));

        $outsider = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions/'.$session->json('id').'/records', [
            'records' => [
                ['course_student_id' => $studentC->id, 'status' => 'present'],
            ],
        ]);
        $outsider->assertStatus(422);

        $scan = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions/'.$session->json('id').'/scan', [
            'code' => 'CARD-B',
        ]);
        $scan->assertOk();
        $scan->assertJsonPath('course_id', $courseB->id);
        $scan->assertJsonPath('course_student_id', $studentB->id);

        $bySecondCourse = $this->jsonAs($user, 'GET', '/api/course-attendance-sessions?course_id='.$courseB->id);
        $bySecondCourse->assertOk();
        $this->assertTrue(
            collect($bySecondCourse->json())->pluck('id')->contains($session->json('id'))
        );
    }

    public function test_single_course_sessions_still_work_and_groups_stay_single_course(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseAttendancePermissions($user, $organization->id);

        $course = $this->course($organization->id, $school->id, 'Nahw');
        $other = $this->course($organization->id, $school->id, 'Sarf');
        $student = $this->enroll($organization->id, $school->id, $course->id, 'N-1', 'Nabil', 'CARD-N');

        $group = $this->jsonAs($user, 'POST', '/api/course-attendance-groups', [
            'course_id' => $course->id,
            'name' => 'Morning',
            'student_ids' => [$student->id],
        ]);
        $group->assertCreated();

        $single = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions', [
            'course_id' => $course->id,
            'attendance_group_id' => $group->json('id'),
            'session_date' => now()->toDateString(),
            'method' => 'manual',
        ]);
        $single->assertCreated();
        $single->assertJsonPath('attendance_group_id', $group->json('id'));
        $this->assertSame(1, DB::table('course_attendance_session_courses')
            ->where('course_attendance_session_id', $single->json('id'))
            ->whereNull('deleted_at')
            ->count());

        $rejected = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions', [
            'course_ids' => [$course->id, $other->id],
            'attendance_group_id' => $group->json('id'),
            'session_date' => now()->toDateString(),
            'method' => 'manual',
        ]);
        $rejected->assertStatus(422);
    }

    public function test_sessions_without_pivot_rows_still_roster_from_the_primary_course(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseAttendancePermissions($user, $organization->id);

        $course = $this->course($organization->id, $school->id, 'Aqeedah');
        $student = $this->enroll($organization->id, $school->id, $course->id, 'Q-1', 'Qasim', 'CARD-Q');

        $session = CourseAttendanceSession::create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'course_id' => $course->id,
            'session_date' => now()->toDateString(),
            'method' => 'manual',
            'status' => 'open',
        ]);

        $roster = $this->jsonAs($user, 'GET', '/api/course-attendance-sessions/roster?session_id='.$session->id);
        $roster->assertOk();
        $roster->assertJsonCount(1);
        $roster->assertJsonPath('0.id', $student->id);
    }

    public function test_courses_from_another_school_are_rejected(): void
    {
        $user = $this->authenticate([], [], null, null, null, ['withRole' => false]);
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantCourseAttendancePermissions($user, $organization->id);

        $ownCourse = $this->course($organization->id, $school->id, 'Balaghah');
        $otherSchool = SchoolBranding::factory()->create([
            'organization_id' => $organization->id,
        ]);
        $foreignCourse = $this->course($organization->id, $otherSchool->id, 'Other school course');

        $response = $this->jsonAs($user, 'POST', '/api/course-attendance-sessions', [
            'course_ids' => [$ownCourse->id, $foreignCourse->id],
            'session_date' => now()->toDateString(),
            'method' => 'manual',
        ]);
        $response->assertNotFound();
    }

    private function course(string $organizationId, string $schoolId, string $name): ShortTermCourse
    {
        return ShortTermCourse::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'name' => $name,
            'status' => 'open',
        ]);
    }

    private function enroll(
        string $organizationId,
        string $schoolId,
        string $courseId,
        string $admissionNo,
        string $name,
        string $cardNumber
    ): CourseStudent {
        return CourseStudent::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'course_id' => $courseId,
            'admission_no' => $admissionNo,
            'registration_date' => now()->toDateString(),
            'completion_status' => 'enrolled',
            'full_name' => $name,
            'card_number' => $cardNumber,
        ]);
    }

    private function grantCourseAttendancePermissions($user, string $organizationId): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        setPermissionsTeamId($organizationId);

        foreach (['read', 'create', 'update', 'delete'] as $action) {
            $permission = Permission::firstOrCreate([
                'name' => 'course_attendance.'.$action,
                'guard_name' => 'web',
                'organization_id' => $organizationId,
            ], [
                'resource' => 'course_attendance',
                'action' => $action,
            ]);
            $user->givePermissionTo($permission);
        }

        setPermissionsTeamId(null);
    }
}
