<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Spatie\Permission\PermissionRegistrar;

return new class extends Migration
{
    public function up(): void
    {
        $permissionsTable = config('permission.table_names.permissions', 'permissions');
        $rolePermissionsTable = config('permission.table_names.role_has_permissions', 'role_has_permissions');
        $modelPermissionsTable = config('permission.table_names.model_has_permissions', 'model_has_permissions');

        $permissionIds = DB::table($permissionsTable)
            ->where('name', 'like', 'staff_attendance.%')
            ->pluck('id');

        if ($permissionIds->isEmpty()) {
            return;
        }

        DB::table($rolePermissionsTable)->whereIn('permission_id', $permissionIds)->delete();

        if (DB::getSchemaBuilder()->hasTable($modelPermissionsTable)) {
            DB::table($modelPermissionsTable)->whereIn('permission_id', $permissionIds)->delete();
        }

        DB::table($permissionsTable)->whereIn('id', $permissionIds)->delete();

        app(PermissionRegistrar::class)->forgetCachedPermissions();
    }

    public function down(): void
    {
        // Staff attendance uses staff.read and staff.update. Do not restore a separate permission.
    }
};
