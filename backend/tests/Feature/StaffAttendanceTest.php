<?php

namespace Tests\Feature;

use App\Models\Permission;
use App\Models\SchoolBranding;
use App\Models\Staff;
use App\Models\StaffAttendanceRecord;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class StaffAttendanceTest extends TestCase
{
    use RefreshDatabase;

    public function test_staff_can_be_marked_manually_and_by_card(): void
    {
        [$user, $organization, $school] = $this->attendanceContext();
        $member = Staff::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $school->id,
            'employee_id' => 'EMP-100',
            'card_number' => 'CARD-100',
            'status' => 'active',
        ]);
        $otherSchool = SchoolBranding::factory()->create([
            'organization_id' => $organization->id,
        ]);
        Staff::factory()->create([
            'organization_id' => $organization->id,
            'school_id' => $otherSchool->id,
            'employee_id' => 'EMP-OTHER',
            'card_number' => 'CARD-OTHER',
            'status' => 'active',
        ]);

        $created = $this->jsonAs($user, 'POST', '/api/staff-attendance/sessions', [
            'session_date' => '2026-12-01',
            'method' => 'manual',
        ]);
        $created->assertCreated();
        $sessionId = $created->json('id');

        $roster = $this->jsonAs($user, 'GET', '/api/staff-attendance/sessions/'.$sessionId.'/roster');
        $roster->assertOk();
        $this->assertCount(1, $roster->json());
        $this->assertSame($member->id, $roster->json('0.id'));

        $marked = $this->jsonAs($user, 'POST', '/api/staff-attendance/sessions/'.$sessionId.'/records', [
            'records' => [[
                'staff_id' => $member->id,
                'status' => 'late',
            ]],
        ]);
        $marked->assertOk();
        $this->assertSame('late', StaffAttendanceRecord::query()->where('staff_id', $member->id)->value('status'));
        $this->assertSame('manual', StaffAttendanceRecord::query()->where('staff_id', $member->id)->value('entry_method'));

        $scanned = $this->jsonAs($user, 'POST', '/api/staff-attendance/sessions/'.$sessionId.'/scan', [
            'code' => 'CARD-100',
        ]);
        $scanned->assertOk();
        $this->assertSame('present', $scanned->json('status'));
        $this->assertSame('barcode', $scanned->json('entry_method'));
        $this->assertSame(1, StaffAttendanceRecord::query()->where('attendance_session_id', $sessionId)->count());

        $missing = $this->jsonAs($user, 'POST', '/api/staff-attendance/sessions/'.$sessionId.'/scan', [
            'code' => 'CARD-OTHER',
        ]);
        $missing->assertNotFound();
    }

    /**
     * @return array{0: \App\Models\User, 1: \App\Models\Organization, 2: \App\Models\SchoolBranding}
     */
    private function attendanceContext(): array
    {
        $user = $this->authenticate();
        $organization = $this->getUserOrganization($user);
        $school = $this->getUserSchool($user);
        $this->grantPermissions($user, $organization->id);

        return [$user, $organization, $school];
    }

    private function grantPermissions($user, string $organizationId): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        setPermissionsTeamId($organizationId);

        foreach (['read', 'update'] as $action) {
            $permission = Permission::firstOrCreate([
                'name' => 'staff.'.$action,
                'guard_name' => 'web',
                'organization_id' => $organizationId,
            ], [
                'resource' => 'staff',
                'action' => $action,
            ]);
            $user->givePermissionTo($permission);
        }
    }
}
