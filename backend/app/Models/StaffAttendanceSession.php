<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class StaffAttendanceSession extends Model
{
    use SoftDeletes;

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'organization_id',
        'school_id',
        'session_date',
        'method',
        'status',
        'remarks',
        'created_by',
        'closed_at',
        'closed_by',
    ];

    protected $casts = [
        'session_date' => 'date:Y-m-d',
        'closed_at' => 'datetime',
    ];

    protected static function boot()
    {
        parent::boot();

        static::creating(function ($model) {
            if (empty($model->id)) {
                $model->id = (string) Str::uuid();
            }
        });
    }

    public function records(): HasMany
    {
        return $this->hasMany(StaffAttendanceRecord::class, 'attendance_session_id');
    }
}
