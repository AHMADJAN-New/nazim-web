<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class StaffAttendanceRecord extends Model
{
    use SoftDeletes;

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'attendance_session_id',
        'organization_id',
        'school_id',
        'staff_id',
        'status',
        'entry_method',
        'marked_at',
        'marked_by',
        'note',
    ];

    protected $casts = [
        'marked_at' => 'datetime',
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

    public function staff(): BelongsTo
    {
        return $this->belongsTo(Staff::class, 'staff_id');
    }

    public function session(): BelongsTo
    {
        return $this->belongsTo(StaffAttendanceSession::class, 'attendance_session_id');
    }
}
