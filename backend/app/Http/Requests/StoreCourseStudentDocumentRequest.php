<?php

namespace App\Http\Requests;

use Illuminate\Foundation\Http\FormRequest;

class StoreCourseStudentDocumentRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'file' => 'required|file|max:10240|mimes:jpeg,jpg,png,gif,webp,pdf',
            'document_type' => 'required|string|max:100',
            'description' => 'nullable|string|max:500',
        ];
    }

    protected function prepareForValidation(): void
    {
        if ($this->has('description')) {
            $value = $this->input('description');
            if (is_string($value) && trim($value) === '') {
                $this->merge(['description' => null]);
            }
        }
    }
}
