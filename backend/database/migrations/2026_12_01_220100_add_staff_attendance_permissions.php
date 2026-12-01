<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    /**
     * @var array<int, string>
     */
    private array $actions = ['read', 'create', 'update', 'delete'];

    /**
     * @var array<int, string>
     */
    private array $roles = ['admin', 'organization_admin', 'staff'];

    public function up(): void
    {
        $permissionsTable = config('permission.table_names.permissions', 'permissions');
        $rolesTable = config('permission.table_names.roles', 'roles');
        $rolePermissionsTable = config('permission.table_names.role_has_permissions', 'role_has_permissions');

        foreach ($this->actions as $action) {
            $this->ensurePermission($permissionsTable, null, $action);
        }

        $organizations = DB::table('organizations')->whereNull('deleted_at')->pluck('id');

        foreach ($organizations as $organizationId) {
            $organizationId = (string) $organizationId;
            $permissionIds = [];
            foreach ($this->actions as $action) {
                $permissionIds[$action] = $this->ensurePermission($permissionsTable, $organizationId, $action);
            }

            $roleIds = DB::table($rolesTable)
                ->where('organization_id', $organizationId)
                ->where('guard_name', 'web')
                ->whereIn('name', $this->roles)
                ->pluck('id');

            foreach ($roleIds as $roleId) {
                foreach ($permissionIds as $permissionId) {
                    DB::table($rolePermissionsTable)->updateOrInsert([
                        'permission_id' => $permissionId,
                        'role_id' => $roleId,
                        'organization_id' => $organizationId,
                    ]);
                }
            }
        }

        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        // Keep granted staff attendance access if this migration is rolled back.
    }

    private function ensurePermission(string $permissionsTable, ?string $organizationId, string $action): int
    {
        $name = 'staff_attendance.'.$action;
        $query = DB::table($permissionsTable)
            ->where('name', $name)
            ->where('guard_name', 'web');

        if ($organizationId === null) {
            $query->whereNull('organization_id');
        } else {
            $query->where('organization_id', $organizationId);
        }

        $existing = $query->first();
        if ($existing) {
            return (int) $existing->id;
        }

        return (int) DB::table($permissionsTable)->insertGetId([
            'name' => $name,
            'guard_name' => 'web',
            'organization_id' => $organizationId,
            'resource' => 'staff_attendance',
            'action' => $action,
            'description' => 'Staff attendance '.$action,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
};
