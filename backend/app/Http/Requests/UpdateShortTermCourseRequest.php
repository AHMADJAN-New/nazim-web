<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class UpdateShortTermCourseRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        $payload = [];
        if ($this->exists('start_date')) {
            $payload['start_date'] = $this->normalizeDate($this->input('start_date'));
        }
        if ($this->exists('end_date')) {
            $payload['end_date'] = $this->normalizeDate($this->input('end_date'));
        }
        foreach (['duration_days', 'max_students', 'fee_amount'] as $field) {
            if ($this->exists($field)) {
                $payload[$field] = $this->emptyToNull($this->input($field));
            }
        }
        if ($payload !== []) {
            $this->merge($payload);
        }
    }

    public function rules(): array
    {
        $endDateRules = ['nullable', 'date'];
        if ($this->filled('start_date')) {
            $endDateRules[] = 'after_or_equal:start_date';
        }

        return [
            'name' => ['sometimes', 'string', 'max:255'],
            'name_en' => ['nullable', 'string', 'max:255'],
            'name_ar' => ['nullable', 'string', 'max:255'],
            'name_ps' => ['nullable', 'string', 'max:255'],
            'name_fa' => ['nullable', 'string', 'max:255'],
            'description' => ['nullable', 'string'],
            'start_date' => ['nullable', 'date'],
            'end_date' => $endDateRules,
            'duration_days' => ['nullable', 'integer', 'min:1'],
            'max_students' => ['nullable', 'integer', 'min:1'],
            'status' => ['nullable', 'in:draft,open,closed,completed'],
            'fee_amount' => ['nullable', 'numeric', 'min:0'],
            'instructor_name' => ['nullable', 'string', 'max:255'],
            'location' => ['nullable', 'string', 'max:255'],
            'closed_at' => ['nullable', 'date'],
            'closed_by' => ['nullable', 'uuid'],
        ];
    }

    private function normalizeDate(mixed $value): mixed
    {
        if ($value === null || $value === '') {
            return null;
        }

        if (! is_string($value)) {
            return $value;
        }

        $trimmed = trim($value);
        if ($trimmed === '') {
            return null;
        }

        if (preg_match('/^(\d{4}-\d{2}-\d{2})/', $trimmed, $matches) === 1) {
            return $matches[1];
        }

        return $trimmed;
    }

    private function emptyToNull(mixed $value): mixed
    {
        if ($value === '' || $value === null) {
            return null;
        }

        return $value;
    }
}
