<?php

namespace Tests\Feature;

use App\Models\Permission;
use App\Models\ShortTermCourse;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Spatie\Permission\PermissionRegistrar;
use Tests\TestCase;

class ShortTermCourseDateTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_course_can_be_created_when_the_dates_match_including_datetime_strings(): void
    {
        [$user, $organization] = $this->courseContext();

        $response = $this->jsonAs($user, 'POST', '/api/short-term-courses', [
            'organization_id' => $organization->id,
            'name' => 'Winter course',
            'start_date' => '2026-12-01T00:00:00.000000Z',
            'end_date' => '2026-12-01',
            'duration_days' => '',
            'max_students' => '',
            'fee_amount' => '',
            'status' => 'open',
        ]);

        $response->assertCreated();
        $this->assertSame('2026-12-01', substr((string) $response->json('start_date'), 0, 10));
        $this->assertSame('2026-12-01', substr((string) $response->json('end_date'), 0, 10));
        $course = ShortTermCourse::find($response->json('id'));
        $this->assertNotNull($course);
        $this->assertNull($course->duration_days);
        $this->assertNull($course->fee_amount);
    }

    public function test_a_course_is_rejected_when_the_end_date_is_before_the_start_date(): void
    {
        [$user, $organization] = $this->courseContext();

        $response = $this->jsonAs($user, 'POST', '/api/short-term-courses', [
            'organization_id' => $organization->id,
            'name' => 'Broken course',
            'start_date' => '2026-12-10',
            'end_date' => '2026-12-01',
            'status' => 'draft',
        ]);

        $response->assertStatus(422);
        $response->assertJsonValidationErrors(['end_date']);
    }

    /**
     * @return array{0: \App\Models\User, 1: \App\Models\Organization}
     */
    private function courseContext(): array
    {
        $user = $this->authenticate();
        $organization = $this->getUserOrganization($user);
        $this->grantCoursePermission($user, $organization->id);

        return [$user, $organization];
    }

    private function grantCoursePermission($user, string $organizationId): void
    {
        app(PermissionRegistrar::class)->forgetCachedPermissions();
        setPermissionsTeamId($organizationId);

        $permission = Permission::firstOrCreate([
            'name' => 'short_term_courses.create',
            'guard_name' => 'web',
            'organization_id' => $organizationId,
        ], [
            'resource' => 'short_term_courses',
            'action' => 'create',
        ]);
        $user->givePermissionTo($permission);
    }
}
