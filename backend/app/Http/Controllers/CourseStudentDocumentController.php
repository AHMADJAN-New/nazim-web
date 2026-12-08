<?php

namespace App\Http\Controllers;

use App\Http\Requests\StoreCourseStudentDocumentRequest;
use App\Models\CourseStudent;
use App\Models\CourseStudentDocument;
use App\Services\ActivityLogService;
use App\Services\Storage\FileStorageService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class CourseStudentDocumentController extends Controller
{
    public function __construct(
        private FileStorageService $fileStorageService,
        private ActivityLogService $activityLogService
    ) {}

    private function getProfile($user)
    {
        return DB::table('profiles')->where('id', (string) $user->id)->first();
    }

    public function index(Request $request, string $courseStudentId)
    {
        $user = $request->user();
        $profile = $this->getProfile($user);

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);

        try {
            if (! $user->hasPermissionTo('course_students.read')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            Log::warning('[CourseStudentDocumentController] permission check failed', ['error' => $e->getMessage()]);

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        $student = CourseStudent::where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->whereNull('deleted_at')
            ->find($courseStudentId);

        if (! $student) {
            return response()->json(['error' => 'Course student not found'], 404);
        }

        $documents = CourseStudentDocument::where('course_student_id', $courseStudentId)
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->whereNull('deleted_at')
            ->orderBy('created_at', 'desc')
            ->get();

        $uploadedByIds = $documents->pluck('uploaded_by')->filter()->unique()->toArray();
        $profiles = collect();
        if (! empty($uploadedByIds)) {
            $profiles = DB::table('profiles')
                ->whereIn('id', $uploadedByIds)
                ->select('id', 'full_name', 'email')
                ->get()
                ->keyBy('id');
        }

        $enrichedDocuments = $documents->map(function ($doc) use ($profiles) {
            $uploadedByProfile = $profiles->get($doc->uploaded_by);

            return [
                ...$doc->toArray(),
                'uploaded_by_profile' => $uploadedByProfile ? [
                    'id' => $uploadedByProfile->id,
                    'full_name' => $uploadedByProfile->full_name,
                    'email' => $uploadedByProfile->email,
                ] : null,
            ];
        });

        return response()->json($enrichedDocuments);
    }

    public function store(StoreCourseStudentDocumentRequest $request, string $courseStudentId)
    {
        $user = $request->user();
        $profile = $this->getProfile($user);

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);

        try {
            if (! $user->hasPermissionTo('course_students.update')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            Log::warning('[CourseStudentDocumentController] permission check failed', ['error' => $e->getMessage()]);

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        $student = CourseStudent::where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->whereNull('deleted_at')
            ->find($courseStudentId);

        if (! $student) {
            return response()->json(['error' => 'Course student not found'], 404);
        }

        $file = $request->file('file');

        $filePath = $this->fileStorageService->storeCourseStudentDocument(
            $file,
            $student->organization_id,
            $courseStudentId,
            $student->school_id,
            $request->document_type
        );

        $document = CourseStudentDocument::create([
            'course_student_id' => $courseStudentId,
            'organization_id' => $profile->organization_id,
            'school_id' => $currentSchoolId,
            'document_type' => $request->document_type,
            'file_name' => $file->getClientOriginalName(),
            'file_path' => $filePath,
            'file_size' => $file->getSize(),
            'mime_type' => $file->getMimeType(),
            'description' => $request->description,
            'uploaded_by' => $user->id,
        ]);

        $uploadedByProfile = DB::table('profiles')
            ->where('id', $user->id)
            ->select('id', 'full_name', 'email')
            ->first();

        $documentArray = $document->toArray();
        $documentArray['uploaded_by_profile'] = $uploadedByProfile ? [
            'id' => $uploadedByProfile->id,
            'full_name' => $uploadedByProfile->full_name,
            'email' => $uploadedByProfile->email,
        ] : null;

        try {
            $this->activityLogService->logCreate(
                subject: $document,
                description: "Created course student document: {$document->file_name} for {$student->full_name}",
                properties: [
                    'document_id' => $document->id,
                    'course_student_id' => $courseStudentId,
                    'document_type' => $document->document_type,
                    'file_name' => $document->file_name,
                ],
                request: $request
            );
        } catch (\Exception $e) {
            Log::warning('Failed to log course student document creation: '.$e->getMessage());
        }

        return response()->json($documentArray, 201);
    }

    public function destroy(Request $request, string $id)
    {
        $user = $request->user();
        $profile = $this->getProfile($user);

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);

        try {
            if (! $user->hasPermissionTo('course_students.update')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            Log::warning('[CourseStudentDocumentController] permission check failed', ['error' => $e->getMessage()]);

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        $document = CourseStudentDocument::whereNull('deleted_at')
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->find($id);

        if (! $document) {
            return response()->json(['error' => 'Document not found'], 404);
        }

        $documentData = $document->toArray();
        $documentName = $document->file_name;
        $courseStudentId = $document->course_student_id;

        if ($document->file_path) {
            $this->fileStorageService->deleteFile($document->file_path);
        }

        $document->delete();

        try {
            $this->activityLogService->logDelete(
                subject: $document,
                description: "Deleted course student document: {$documentName}",
                properties: [
                    'deleted_document' => $documentData,
                    'course_student_id' => $courseStudentId,
                ],
                request: $request
            );
        } catch (\Exception $e) {
            Log::warning('Failed to log course student document deletion: '.$e->getMessage());
        }

        return response()->noContent();
    }

    public function download(Request $request, string $id)
    {
        $user = $request->user();
        $profile = $this->getProfile($user);

        if (! $profile || ! $profile->organization_id) {
            return response()->json(['error' => 'User must be assigned to an organization'], 403);
        }

        $currentSchoolId = $this->getCurrentSchoolId($request);

        try {
            if (! $user->hasPermissionTo('course_students.read')) {
                return response()->json(['error' => 'This action is unauthorized'], 403);
            }
        } catch (\Exception $e) {
            Log::warning('[CourseStudentDocumentController] permission check failed', ['error' => $e->getMessage()]);

            return response()->json(['error' => 'This action is unauthorized'], 403);
        }

        $document = CourseStudentDocument::whereNull('deleted_at')
            ->where('organization_id', $profile->organization_id)
            ->where('school_id', $currentSchoolId)
            ->find($id);

        if (! $document) {
            return response()->json(['error' => 'Document not found'], 404);
        }

        if (! $this->fileStorageService->fileExists($document->file_path)) {
            return response()->json(['error' => 'File not found'], 404);
        }

        $file = $this->fileStorageService->getFile($document->file_path);
        $mimeType = $document->mime_type ?? $this->fileStorageService->getMimeTypeFromExtension($document->file_path);

        return response($file, 200)
            ->header('Content-Type', $mimeType)
            ->header('Content-Disposition', 'inline; filename="'.$document->file_name.'"');
    }
}
