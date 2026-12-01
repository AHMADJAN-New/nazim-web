<?php

namespace App\Http\Controllers;

use App\Models\Staff;
use App\Models\StaffAttendanceRecord;
use App\Models\StaffAttendanceSession;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class StaffAttendanceController extends Controller
{
    public function index(Request $request)
    {
        $context = $this->context($request, 'staff.read');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $sessions = StaffAttendanceSession::query()
            ->withCount('records')
            ->where('organization_id', $context['organization_id'])
            ->where('school_id', $context['school_id'])
            ->orderByDesc('session_date')
            ->orderByDesc('created_at')
            ->get();

        return response()->json($sessions);
    }

    public function store(Request $request)
    {
        $context = $this->context($request, 'staff.update');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $data = $request->validate([
            'session_date' => 'required|date',
            'method' => 'required|in:manual,barcode',
            'remarks' => 'nullable|string|max:1000',
        ]);

        $session = StaffAttendanceSession::create([
            'organization_id' => $context['organization_id'],
            'school_id' => $context['school_id'],
            'session_date' => Carbon::parse($data['session_date'])->toDateString(),
            'method' => $data['method'],
            'status' => 'open',
            'remarks' => $data['remarks'] ?? null,
            'created_by' => $context['user_id'],
        ]);

        return response()->json($session->loadCount('records'), 201);
    }

    public function show(Request $request, string $id)
    {
        $context = $this->context($request, 'staff.read');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $session = $this->findSession($id, $context);
        if (! $session) {
            return response()->json(['error' => 'Session not found'], 404);
        }

        return response()->json($session->loadCount('records'));
    }

    public function roster(Request $request, string $id)
    {
        $context = $this->context($request, 'staff.read');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $session = $this->findSession($id, $context);
        if (! $session) {
            return response()->json(['error' => 'Session not found'], 404);
        }

        $records = StaffAttendanceRecord::query()
            ->where('attendance_session_id', $session->id)
            ->get()
            ->keyBy('staff_id');

        $staff = Staff::query()
            ->where('organization_id', $context['organization_id'])
            ->where('school_id', $context['school_id'])
            ->where('status', 'active')
            ->whereNull('deleted_at')
            ->orderBy('first_name')
            ->get([
                'id',
                'first_name',
                'father_name',
                'employee_id',
                'staff_code',
                'card_number',
                'position',
            ]);

        $roster = $staff->map(function (Staff $member) use ($records) {
            $record = $records->get($member->id);

            return [
                'id' => $member->id,
                'full_name' => trim($member->first_name.' '.$member->father_name),
                'father_name' => $member->father_name,
                'employee_id' => $member->employee_id,
                'staff_code' => $member->staff_code,
                'card_number' => $member->card_number,
                'position' => $member->position,
                'status' => $record?->status,
                'entry_method' => $record?->entry_method,
                'note' => $record?->note,
            ];
        })->values();

        return response()->json($roster);
    }

    public function mark(Request $request, string $id)
    {
        $context = $this->context($request, 'staff.update');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $session = $this->findSession($id, $context);
        if (! $session) {
            return response()->json(['error' => 'Session not found'], 404);
        }
        if ($session->status === 'closed') {
            return response()->json(['error' => 'Session is closed'], 422);
        }

        $data = $request->validate([
            'records' => 'required|array|min:1',
            'records.*.staff_id' => 'required|uuid',
            'records.*.status' => 'required|in:present,absent,late,leave',
            'records.*.note' => 'nullable|string|max:500',
        ]);

        $staffIds = collect($data['records'])->pluck('staff_id')->unique()->values();
        $allowed = Staff::query()
            ->where('organization_id', $context['organization_id'])
            ->where('school_id', $context['school_id'])
            ->where('status', 'active')
            ->whereNull('deleted_at')
            ->whereIn('id', $staffIds)
            ->pluck('id');

        if ($allowed->count() !== $staffIds->count()) {
            return response()->json(['error' => 'One or more staff members are not active in this school'], 422);
        }

        DB::transaction(function () use ($data, $session, $context) {
            foreach ($data['records'] as $record) {
                StaffAttendanceRecord::updateOrCreate(
                    [
                        'attendance_session_id' => $session->id,
                        'staff_id' => $record['staff_id'],
                    ],
                    [
                        'organization_id' => $context['organization_id'],
                        'school_id' => $context['school_id'],
                        'status' => $record['status'],
                        'entry_method' => 'manual',
                        'marked_at' => now(),
                        'marked_by' => $context['user_id'],
                        'note' => $record['note'] ?? null,
                    ]
                );
            }
        });

        return response()->json(['saved' => count($data['records'])]);
    }

    public function scan(Request $request, string $id)
    {
        $context = $this->context($request, 'staff.update');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $session = $this->findSession($id, $context);
        if (! $session) {
            return response()->json(['error' => 'Session not found'], 404);
        }
        if ($session->status === 'closed') {
            return response()->json(['error' => 'Session is closed'], 422);
        }

        $data = $request->validate([
            'code' => 'required|string|max:100',
            'status' => 'nullable|in:present,absent,late,leave',
        ]);

        $code = trim($data['code']);
        $member = Staff::query()
            ->where('organization_id', $context['organization_id'])
            ->where('school_id', $context['school_id'])
            ->where('status', 'active')
            ->whereNull('deleted_at')
            ->where(function ($query) use ($code) {
                $query->where('card_number', $code)
                    ->orWhere('employee_id', $code)
                    ->orWhere('staff_code', $code);
            })
            ->first();

        if (! $member) {
            return response()->json(['error' => 'No staff member matches that card'], 404);
        }

        $record = StaffAttendanceRecord::updateOrCreate(
            [
                'attendance_session_id' => $session->id,
                'staff_id' => $member->id,
            ],
            [
                'organization_id' => $context['organization_id'],
                'school_id' => $context['school_id'],
                'status' => $data['status'] ?? 'present',
                'entry_method' => 'barcode',
                'marked_at' => now(),
                'marked_by' => $context['user_id'],
            ]
        );

        return response()->json([
            'id' => $record->id,
            'staff_id' => $member->id,
            'full_name' => trim($member->first_name.' '.$member->father_name),
            'employee_id' => $member->employee_id,
            'staff_code' => $member->staff_code,
            'card_number' => $member->card_number,
            'status' => $record->status,
            'entry_method' => $record->entry_method,
        ]);
    }

    public function close(Request $request, string $id)
    {
        $context = $this->context($request, 'staff.update');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $session = $this->findSession($id, $context);
        if (! $session) {
            return response()->json(['error' => 'Session not found'], 404);
        }

        $session->update([
            'status' => 'closed',
            'closed_at' => now(),
            'closed_by' => $context['user_id'],
        ]);

        return response()->json($session->fresh()->loadCount('records'));
    }

    public function destroy(Request $request, string $id)
    {
        $context = $this->context($request, 'staff.update');
        if ($context instanceof \Illuminate\Http\JsonResponse) {
            return $context;
        }

        $session = $this->findSession($id, $context);
        if (! $session) {
            return response()->json(['error' => 'Session not found'], 404);
        }

        DB::transaction(function () use ($session) {
            StaffAttendanceRecord::query()
                ->where('attendance_session_id', $session->id)
                ->delete();
            $session->delete();
        });

        return response()->noContent();
    }

    /**
     * @return array{organization_id: string, school_id: string, user_id: string}|\Illuminate\Http\JsonResponse
     */
    private function context(Request $request, string $permission)
    {
        $user = $request->user();
        $profile = DB::table('profiles')->where('id', $user->id)->first();

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        try {
            if (! $user->hasPermissionTo($permission)) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            Log::warning('Permission check failed for '.$permission.': '.$e->getMessage());

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        return [
            'organization_id' => (string) $profile->organization_id,
            'school_id' => $this->getCurrentSchoolId($request),
            'user_id' => (string) $user->id,
        ];
    }

    /**
     * @param  array{organization_id: string, school_id: string, user_id: string}  $context
     */
    private function findSession(string $id, array $context): ?StaffAttendanceSession
    {
        return StaffAttendanceSession::query()
            ->where('id', $id)
            ->where('organization_id', $context['organization_id'])
            ->where('school_id', $context['school_id'])
            ->first();
    }
}
