<?php

namespace App\Http\Controllers;

use App\Models\AttendanceRecord;
use App\Models\AttendanceSession;
use App\Models\CourseAttendanceGroupStudent;
use App\Models\CourseAttendanceRecord;
use App\Models\CourseAttendanceSession;
use App\Models\CourseStudent;
use App\Models\Student;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class CombinedAttendanceScanController extends Controller
{
    public function store(Request $request)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        $canClass = $this->allows($user, 'attendance_sessions.update');
        $canCourse = $this->allows($user, 'course_attendance.update');
        if (! $canClass && ! $canCourse) {
            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        $validated = $request->validate([
            'code' => 'required|string|max:100',
            'status' => 'nullable|in:present,absent,late,excused,sick,leave',
            'note' => 'nullable|string|max:500',
        ]);

        $code = trim($validated['code']);
        $status = $validated['status'] ?? 'present';
        $note = $validated['note'] ?? null;
        $organizationId = (string) $profile->organization_id;
        $schoolId = $this->getCurrentSchoolId($request);
        $today = now()->toDateString();

        $students = Student::query()
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->whereNull('deleted_at')
            ->where(function ($query) use ($code) {
                $query->where('card_number', $code)
                    ->orWhere('admission_no', $code)
                    ->orWhere('student_code', $code);
            })
            ->get();

        $courseStudents = CourseStudent::query()
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->where('completion_status', 'enrolled')
            ->whereNull('deleted_at')
            ->where(function ($query) use ($code, $students) {
                $query->where('card_number', $code)
                    ->orWhere('admission_no', $code);
                if ($students->isNotEmpty()) {
                    $query->orWhereIn('main_student_id', $students->pluck('id')->all());
                }
            })
            ->get();

        $linkedStudentIds = $courseStudents->pluck('main_student_id')
            ->filter(fn ($id) => is_string($id) && $id !== '')
            ->diff($students->pluck('id'))
            ->values();

        if ($linkedStudentIds->isNotEmpty()) {
            $linkedStudents = Student::query()
                ->where('organization_id', $organizationId)
                ->where('school_id', $schoolId)
                ->whereNull('deleted_at')
                ->whereIn('id', $linkedStudentIds->all())
                ->get();
            $students = $students->concat($linkedStudents)->unique('id')->values();
        }

        if ($students->isEmpty() && $courseStudents->isEmpty()) {
            return response()->json(['error' => 'Student not found for this card'], 404);
        }

        $marks = [];

        if ($canClass && $students->isNotEmpty()) {
            $marks = array_merge($marks, $this->markClassSessions(
                $students,
                $organizationId,
                $schoolId,
                $today,
                $status,
                $note,
                (string) $user->id
            ));
        }

        if ($canCourse && $courseStudents->isNotEmpty()) {
            $marks = array_merge($marks, $this->markCourseSessions(
                $courseStudents,
                $organizationId,
                $schoolId,
                $today,
                $status,
                $note,
                (string) $user->id
            ));
        }

        if ($marks === []) {
            $blocked = ($students->isNotEmpty() && ! $canClass && $courseStudents->isEmpty())
                || ($courseStudents->isNotEmpty() && ! $canCourse && $students->isEmpty());
            if ($blocked) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }

            return response()->json(['error' => 'No open class or course session includes this student'], 422);
        }

        $name = $students->pluck('full_name')->filter()->unique()->implode(' · ');
        if ($name === '') {
            $name = $courseStudents->pluck('full_name')->filter()->unique()->implode(' · ');
        }

        return response()->json([
            'code' => $code,
            'name' => $name,
            'father_name' => $students->first()->father_name ?? $courseStudents->first()->father_name ?? null,
            'admission_no' => $students->first()->admission_no ?? $courseStudents->first()->admission_no ?? null,
            'marks' => $marks,
        ]);
    }

    /**
     * @param  Collection<int, Student>  $students
     * @return array<int, array<string, string|null>>
     */
    private function markClassSessions(
        Collection $students,
        string $organizationId,
        string $schoolId,
        string $today,
        string $status,
        ?string $note,
        string $userId
    ): array {
        $sessions = AttendanceSession::query()
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->where('status', 'open')
            ->whereNull('deleted_at')
            ->with(['classes:id,name', 'classModel:id,name', 'attendanceRoundName:id,name'])
            ->get();

        if ($sessions->isEmpty()) {
            return [];
        }

        $admissions = DB::table('student_admissions')
            ->whereIn('student_id', $students->pluck('id')->all())
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->whereNull('deleted_at')
            ->get(['student_id', 'class_id']);

        $classIdsByStudent = [];
        foreach ($admissions as $admission) {
            if (! is_string($admission->class_id) || $admission->class_id === '') {
                continue;
            }
            $classIdsByStudent[$admission->student_id][] = $admission->class_id;
        }

        $marks = [];
        foreach ($students as $student) {
            $studentClassIds = $classIdsByStudent[$student->id] ?? [];
            if ($studentClassIds === []) {
                continue;
            }

            $matching = $sessions->filter(function (AttendanceSession $session) use ($studentClassIds) {
                return array_intersect($studentClassIds, $this->sessionClassIds($session)) !== [];
            });

            foreach ($this->chooseSessions($matching, $today) as $session) {
                $record = AttendanceRecord::updateOrCreate(
                    [
                        'attendance_session_id' => $session->id,
                        'student_id' => $student->id,
                    ],
                    [
                        'organization_id' => $organizationId,
                        'school_id' => $schoolId,
                        'status' => $status,
                        'entry_method' => 'barcode',
                        'marked_at' => now(),
                        'marked_by' => $userId,
                        'note' => $note,
                    ]
                );

                $marks[] = [
                    'kind' => 'class',
                    'session_id' => $session->id,
                    'record_id' => $record->id,
                    'session_label' => $session->session_label ?: ($session->attendanceRoundName->name ?? null),
                    'session_date' => $this->sessionDateString($session->session_date),
                    'target' => $this->classTarget($session),
                    'student_name' => $student->full_name,
                    'status' => $status,
                ];
            }
        }

        return $marks;
    }

    /**
     * @param  Collection<int, CourseStudent>  $courseStudents
     * @return array<int, array<string, string|null>>
     */
    private function markCourseSessions(
        Collection $courseStudents,
        string $organizationId,
        string $schoolId,
        string $today,
        string $status,
        ?string $note,
        string $userId
    ): array {
        $sessions = CourseAttendanceSession::query()
            ->where('organization_id', $organizationId)
            ->where('school_id', $schoolId)
            ->where('status', 'open')
            ->whereNull('deleted_at')
            ->with(['courses:id,name', 'course:id,name'])
            ->get();

        if ($sessions->isEmpty()) {
            return [];
        }

        $groupIds = $sessions->pluck('attendance_group_id')->filter()->unique()->values();
        $membersByGroup = [];
        if ($groupIds->isNotEmpty()) {
            $members = CourseAttendanceGroupStudent::query()
                ->whereIn('course_attendance_group_id', $groupIds->all())
                ->where('organization_id', $organizationId)
                ->where('school_id', $schoolId)
                ->get(['course_attendance_group_id', 'course_student_id']);
            foreach ($members as $member) {
                $membersByGroup[$member->course_attendance_group_id][$member->course_student_id] = true;
            }
        }

        $marks = [];
        foreach ($courseStudents as $courseStudent) {
            $matching = $sessions->filter(function (CourseAttendanceSession $session) use ($courseStudent, $membersByGroup) {
                if (! in_array($courseStudent->course_id, $this->sessionCourseIds($session), true)) {
                    return false;
                }
                if (! $session->attendance_group_id) {
                    return true;
                }

                return isset($membersByGroup[$session->attendance_group_id][$courseStudent->id]);
            });

            foreach ($this->chooseSessions($matching, $today) as $session) {
                $record = CourseAttendanceRecord::updateOrCreate(
                    [
                        'attendance_session_id' => $session->id,
                        'course_student_id' => $courseStudent->id,
                    ],
                    [
                        'organization_id' => $organizationId,
                        'school_id' => $schoolId,
                        'course_id' => $courseStudent->course_id,
                        'status' => $status,
                        'entry_method' => 'barcode',
                        'marked_at' => now(),
                        'marked_by' => $userId,
                        'note' => $note,
                    ]
                );

                $marks[] = [
                    'kind' => 'course',
                    'session_id' => $session->id,
                    'record_id' => $record->id,
                    'session_label' => $session->session_title,
                    'session_date' => $this->sessionDateString($session->session_date),
                    'target' => $this->courseTarget($session),
                    'student_name' => $courseStudent->full_name,
                    'status' => $status,
                ];
            }
        }

        return $marks;
    }

    /**
     * @param  Collection<int, AttendanceSession|CourseAttendanceSession>  $sessions
     * @return Collection<int, AttendanceSession|CourseAttendanceSession>
     */
    private function chooseSessions(Collection $sessions, string $today): Collection
    {
        if ($sessions->isEmpty()) {
            return $sessions;
        }

        $todaySessions = $sessions->filter(
            fn ($session) => $this->sessionDateString($session->session_date) === $today
        );
        if ($todaySessions->isNotEmpty()) {
            return $todaySessions->values();
        }

        $latest = $sessions
            ->map(fn ($session) => $this->sessionDateString($session->session_date))
            ->max();

        return $sessions
            ->filter(fn ($session) => $this->sessionDateString($session->session_date) === $latest)
            ->values();
    }

    /**
     * @return array<int, string>
     */
    private function sessionClassIds(AttendanceSession $session): array
    {
        $ids = $session->classes->pluck('id')->all();
        if (is_string($session->class_id) && $session->class_id !== '') {
            $ids[] = $session->class_id;
        }

        return array_values(array_unique(array_filter($ids, fn ($id) => is_string($id) && $id !== '')));
    }

    /**
     * @return array<int, string>
     */
    private function sessionCourseIds(CourseAttendanceSession $session): array
    {
        $ids = $session->courses->pluck('id')->all();
        if (is_string($session->course_id) && $session->course_id !== '') {
            $ids[] = $session->course_id;
        }

        return array_values(array_unique(array_filter($ids, fn ($id) => is_string($id) && $id !== '')));
    }

    private function classTarget(AttendanceSession $session): string
    {
        $names = $session->classes->pluck('name')->filter();
        if ($session->classModel?->name) {
            $names->push($session->classModel->name);
        }

        return $names->unique()->implode(' + ');
    }

    private function courseTarget(CourseAttendanceSession $session): string
    {
        $names = $session->courses->pluck('name')->filter();
        if ($session->course?->name) {
            $names->push($session->course->name);
        }

        return $names->unique()->implode(' + ');
    }

    private function sessionDateString(mixed $value): string
    {
        if ($value instanceof \DateTimeInterface) {
            return $value->format('Y-m-d');
        }

        return substr((string) $value, 0, 10);
    }

    private function allows($user, string $permission): bool
    {
        try {
            return $user->hasPermissionTo($permission);
        } catch (\Throwable) {
            return false;
        }
    }
}
