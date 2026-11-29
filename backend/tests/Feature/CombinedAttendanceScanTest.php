<?php

namespace Tests\Feature;

use App\Models\AttendanceRecord;
use App\Models\AttendanceSession;
use App\Models\ClassModel;
use App\Models\CourseAttendanceRecord;
use App\Models\CourseAttendanceSession;
use App\Models\CourseStudent;
use App\Models\Permission;
use App\Models\ShortTermCourse;
use App\Models\Student;
use App\Models\StudentAdmission;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class CombinedAttendanceScanTest extends TestCase
{
    use RefreshDatabase;

    public function test_one_scan_marks_class_and_linked_course_attendance(): void
    {
        [$user, $organizationId, $schoolId] = $this->userWithScanPermissions();

        $class = ClassModel::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'name' => 'Grade 4',
        ]);
        $student = Student::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'full_name' => 'Ahmad',
            'father_name' => 'Karim',
            'card_number' => 'CARD-BOTH',
            'admission_no' => 'ADM-BOTH',
        ]);
        StudentAdmission::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'student_id' => $student->id,
            'class_id' => $class->id,
        ]);
        $classSession = AttendanceSession::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'class_id' => $class->id,
            'session_date' => now()->toDateString(),
            'status' => 'open',
            'session_label' => 'Morning class',
        ]);

        $course = ShortTermCourse::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'name' => 'Tajweed',
            'status' => 'open',
        ]);
        CourseStudent::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'course_id' => $course->id,
            'main_student_id' => $student->id,
            'admission_no' => 'CRS-BOTH',
            'registration_date' => now()->toDateString(),
            'completion_status' => 'enrolled',
            'full_name' => 'Ahmad',
            'card_number' => 'COURSE-CARD-BOTH',
        ]);
        $courseSession = CourseAttendanceSession::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'course_id' => $course->id,
            'session_date' => now()->toDateString(),
            'session_title' => 'Evening course',
            'method' => 'barcode',
            'status' => 'open',
        ]);

        $response = $this->jsonAs($user, 'POST', '/api/attendance/combined-scan', [
            'code' => 'CARD-BOTH',
        ]);

        $response->assertOk();
        $response->assertJsonPath('name', 'Ahmad');
        $response->assertJsonPath('father_name', 'Karim');
        $kinds = collect($response->json('marks'))->pluck('kind')->all();
        $this->assertEqualsCanonicalizing(['class', 'course'], $kinds);
        $this->assertDatabaseHas('attendance_records', [
            'attendance_session_id' => $classSession->id,
            'student_id' => $student->id,
            'status' => 'present',
            'entry_method' => 'barcode',
        ]);
        $this->assertDatabaseHas('course_attendance_records', [
            'attendance_session_id' => $courseSession->id,
            'status' => 'present',
            'entry_method' => 'barcode',
        ]);
    }

    public function test_course_card_marks_the_linked_class_session_as_well(): void
    {
        [$user, $organizationId, $schoolId] = $this->userWithScanPermissions();

        $class = ClassModel::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
        ]);
        $student = Student::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'card_number' => 'CLASS-ONLY-CARD',
        ]);
        StudentAdmission::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'student_id' => $student->id,
            'class_id' => $class->id,
        ]);
        AttendanceSession::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'class_id' => $class->id,
            'session_date' => now()->toDateString(),
            'status' => 'open',
        ]);

        $course = ShortTermCourse::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'name' => 'Fiqh',
            'status' => 'open',
        ]);
        $courseStudent = CourseStudent::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'course_id' => $course->id,
            'main_student_id' => $student->id,
            'admission_no' => 'CRS-FIQH',
            'registration_date' => now()->toDateString(),
            'completion_status' => 'enrolled',
            'full_name' => 'Ahmad',
            'card_number' => 'COURSE-ONLY-CARD',
        ]);
        $courseSession = CourseAttendanceSession::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'course_id' => $course->id,
            'session_date' => now()->toDateString(),
            'method' => 'barcode',
            'status' => 'open',
        ]);

        $response = $this->jsonAs($user, 'POST', '/api/attendance/combined-scan', [
            'code' => 'COURSE-ONLY-CARD',
            'status' => 'late',
        ]);

        $response->assertOk();
        $this->assertEqualsCanonicalizing(
            ['class', 'course'],
            collect($response->json('marks'))->pluck('kind')->all()
        );
        $this->assertSame(1, AttendanceRecord::where('student_id', $student->id)->where('status', 'late')->count());
        $this->assertSame(1, CourseAttendanceRecord::where('course_student_id', $courseStudent->id)
            ->where('attendance_session_id', $courseSession->id)
            ->where('status', 'late')
            ->count());
    }

    public function test_scan_uses_today_and_ignores_an_older_open_session(): void
    {
        [$user, $organizationId, $schoolId] = $this->userWithScanPermissions();

        $class = ClassModel::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
        ]);
        $student = Student::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'card_number' => 'CARD-TODAY',
        ]);
        StudentAdmission::create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'student_id' => $student->id,
            'class_id' => $class->id,
        ]);
        $older = AttendanceSession::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'class_id' => $class->id,
            'session_date' => now()->subDay()->toDateString(),
            'status' => 'open',
        ]);
        $today = AttendanceSession::factory()->create([
            'organization_id' => $organizationId,
            'school_id' => $schoolId,
            'class_id' => $class->id,
            'session_date' => now()->toDateString(),
            'status' => 'open',
        ]);

        $this->jsonAs($user, 'POST', '/api/attendance/combined-scan', [
            'code' => 'CARD-TODAY',
        ])->assertOk();

        $this->assertDatabaseHas('attendance_records', [
            'attendance_session_id' => $today->id,
            'student_id' => $student->id,
        ]);
        $this->assertDatabaseMissing('attendance_records', [
            'attendance_session_id' => $older->id,
            'student_id' => $student->id,
        ]);
    }

    public function test_unknown_card_is_rejected(): void
    {
        [$user] = $this->userWithScanPermissions();

        $this->jsonAs($user, 'POST', '/api/attendance/combined-scan', [
            'code' => 'MISSING',
        ])->assertNotFound();
    }

    /**
     * @return array{0: mixed, 1: string, 2: string}
     */
    private function userWithScanPermissions(): array
    {
        $user = $this->authenticate();
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);

        app(PermissionRegistrar::class)->forgetCachedPermissions();
        setPermissionsTeamId($organization->id);
        foreach ([
            ['attendance_sessions.update', 'attendance_sessions', 'update'],
            ['course_attendance.update', 'course_attendance', 'update'],
        ] as [$name, $resource, $action]) {
            $permission = Permission::firstOrCreate([
                'name' => $name,
                'guard_name' => 'web',
                'organization_id' => $organization->id,
            ], [
                'resource' => $resource,
                'action' => $action,
            ]);
            $user->givePermissionTo($permission);
        }
        setPermissionsTeamId(null);

        return [$user, $organization->id, $school->id];
    }
}
