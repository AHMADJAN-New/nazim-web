<?php

namespace App\Services\Storage;

use App\Services\Subscription\UsageTrackingService;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Centralized File Storage Service
 *
 * Provides consistent file storage with:
 * - Standardized folder structure: organizations/{org_id}/schools/{school_id}/resource_type/...
 * - Public/Private disk separation
 * - UUID-based file naming
 * - School-scoped organization
 */
class FileStorageService
{
    // Storage disks
    private const DISK_PRIVATE = 'local';

    private const DISK_PUBLIC = 'public';

    public function __construct(
        private UsageTrackingService $usageTrackingService,
        private ImageCompressionService $imageCompressionService
    ) {}

    // Resource type paths
    private const PATH_STUDENTS = 'students';

    private const PATH_STAFF = 'staff';

    private const PATH_COURSES = 'courses';

    private const PATH_COURSE_STUDENTS = 'course-students';

    private const PATH_EXAMS = 'exams';

    private const PATH_DMS = 'dms';

    private const PATH_EVENTS = 'events';

    private const PATH_ADMISSIONS = 'admissions';

    private const PATH_TEMPLATES = 'templates';

    private const PATH_REPORTS = 'reports';

    private const PATH_WEBSITE = 'website';

    private const PATH_FACILITIES = 'facilities';

    // ==============================================
    // STUDENT FILES
    // ==============================================

    /**
     * Store student picture (PRIVATE)
     * CRITICAL: Student files are school-scoped and MUST include schoolId
     */
    public function storeStudentPicture(
        UploadedFile $file,
        string $organizationId,
        string $studentId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STUDENTS, $studentId, 'pictures');
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store student document (PRIVATE)
     * CRITICAL: Student files are school-scoped and MUST include schoolId
     */
    public function storeStudentDocument(
        UploadedFile $file,
        string $organizationId,
        string $studentId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $subPath = $documentType ? "documents/{$documentType}" : 'documents';
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STUDENTS, $studentId, $subPath);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store student guardian picture (PRIVATE)
     * CRITICAL: Student files are school-scoped and MUST include schoolId
     */
    public function storeStudentGuardianPicture(
        UploadedFile $file,
        string $organizationId,
        string $studentId,
        string $schoolId
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STUDENTS, $studentId, 'guardians');
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // ONLINE ADMISSIONS
    // ==============================================

    /**
     * Store online admission photo (PRIVATE)
     */
    public function storeOnlineAdmissionPhoto(
        UploadedFile $file,
        string $organizationId,
        string $admissionId,
        string $schoolId,
        string $category = 'student'
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath(
            $organizationId,
            $schoolId,
            self::PATH_ADMISSIONS,
            $admissionId,
            "photos/{$category}"
        );
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store online admission document (PRIVATE)
     */
    public function storeOnlineAdmissionDocument(
        UploadedFile $file,
        string $organizationId,
        string $admissionId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $subPath = $documentType ? "documents/{$documentType}" : 'documents';
        $path = $this->buildPath(
            $organizationId,
            $schoolId,
            self::PATH_ADMISSIONS,
            $admissionId,
            $subPath
        );
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Copy admission photo to student picture location
     */
    public function copyAdmissionFileToStudentPicture(
        string $sourcePath,
        string $organizationId,
        string $studentId,
        string $schoolId
    ): string {
        $filename = basename($sourcePath);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STUDENTS, $studentId, 'pictures');
        $destination = "{$path}/{$filename}";
        $this->copyFile($sourcePath, $destination, self::DISK_PRIVATE, self::DISK_PRIVATE);

        return $destination;
    }

    /**
     * Copy admission file to student document location
     */
    public function copyAdmissionFileToStudentDocument(
        string $sourcePath,
        string $organizationId,
        string $studentId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        $filename = basename($sourcePath);
        $subPath = $documentType ? "documents/{$documentType}" : 'documents';
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STUDENTS, $studentId, $subPath);
        $destination = "{$path}/{$filename}";
        $this->copyFile($sourcePath, $destination, self::DISK_PRIVATE, self::DISK_PRIVATE);

        return $destination;
    }

    /**
     * Copy admission file to student guardian picture location
     */
    public function copyAdmissionFileToGuardianPicture(
        string $sourcePath,
        string $organizationId,
        string $studentId,
        string $schoolId
    ): string {
        $filename = basename($sourcePath);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STUDENTS, $studentId, 'guardians');
        $destination = "{$path}/{$filename}";
        $this->copyFile($sourcePath, $destination, self::DISK_PRIVATE, self::DISK_PRIVATE);

        return $destination;
    }

    // ==============================================
    // STAFF FILES
    // ==============================================

    /**
     * Store staff picture (PUBLIC - for display in UI)
     * CRITICAL: Staff files are school-scoped and MUST include schoolId
     */
    public function storeStaffPicturePublic(
        UploadedFile $file,
        string $organizationId,
        string $staffId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STAFF, $staffId, 'pictures');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store staff picture (PRIVATE - for sensitive contexts)
     * CRITICAL: Staff files are school-scoped and MUST include schoolId
     */
    public function storeStaffPicturePrivate(
        UploadedFile $file,
        string $organizationId,
        string $staffId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STAFF, $staffId, 'pictures');
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store staff document (PRIVATE)
     * CRITICAL: Staff files are school-scoped and MUST include schoolId
     */
    public function storeStaffDocument(
        UploadedFile $file,
        string $organizationId,
        string $staffId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $subPath = $documentType ? "documents/{$documentType}" : 'documents';
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_STAFF, $staffId, $subPath);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // COURSE STUDENT DOCUMENTS
    // ==============================================

    /**
     * Store course student document (PRIVATE)
     * CRITICAL: Course student files are school-scoped and MUST include schoolId
     */
    public function storeCourseStudentDocument(
        UploadedFile $file,
        string $organizationId,
        string $courseStudentId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $subPath = $documentType ? "documents/{$documentType}" : 'documents';
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_COURSE_STUDENTS, $courseStudentId, $subPath);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // COURSE DOCUMENTS
    // ==============================================

    /**
     * Store course document (PRIVATE)
     * CRITICAL: Course files are school-scoped and MUST include schoolId
     */
    public function storeCourseDocument(
        UploadedFile $file,
        string $organizationId,
        string $courseId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $subPath = $documentType ? "{$documentType}" : 'documents';
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_COURSES, $courseId, $subPath);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // EXAM DOCUMENTS
    // ==============================================

    /**
     * Store exam document (PRIVATE)
     * CRITICAL: Exam files are school-scoped and MUST include schoolId
     */
    public function storeExamDocument(
        UploadedFile $file,
        string $organizationId,
        string $examId,
        string $schoolId,
        ?string $documentType = null
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $subPath = $documentType ? "{$documentType}" : 'documents';
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EXAMS, $examId, $subPath);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // FINANCE FILES
    // ==============================================

    /**
     * Store finance document (PRIVATE)
     * When $schoolId is null, stores under organization-level path (org-scoped finance).
     */
    public function storeFinanceDocument(
        UploadedFile $file,
        string $organizationId,
        ?string $schoolId,
        ?string $documentType = null
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $safeType = $this->sanitizePathSegment($documentType ?? '');
        $path = $safeType !== ''
            ? $this->buildPath($organizationId, $schoolId, 'finance', $safeType)
            : $this->buildPath($organizationId, $schoolId, 'finance');
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store facility document (PRIVATE, org-level)
     * Path: organizations/{orgId}/facilities/{facilityId}/documents
     */
    public function storeFacilityDocument(
        UploadedFile $file,
        string $organizationId,
        string $facilityId,
        ?string $documentType = null
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $safeType = $this->sanitizePathSegment($documentType ?? 'other');
        $path = $this->buildPath($organizationId, null, self::PATH_FACILITIES, $facilityId, 'documents', $safeType);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store an organization order form attachment (PRIVATE, org-level).
     * Path: organizations/{orgId}/subscription/order-forms/{orderFormId}/{category}
     */
    public function storeOrganizationOrderFormDocument(
        UploadedFile $file,
        string $organizationId,
        string $orderFormId,
        ?string $documentCategory = null
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $safeCategory = $this->sanitizePathSegment($documentCategory ?? 'other');
        $path = $this->buildPath(
            $organizationId,
            null,
            'subscription',
            'order-forms',
            $orderFormId,
            $safeCategory !== '' ? $safeCategory : 'other'
        );
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // PLATFORM FILES (global, no organization_id)
    // ==============================================

    private const PATH_PLATFORM_FILES = 'platform/files';

    /**
     * Store platform-level file (PRIVATE).
     * Path: platform/files/{category}/{uuid}.{ext}
     * No storage limit or usage tracking (platform files are not tenant-scoped).
     */
    public function storePlatformFile(
        UploadedFile $file,
        string $category
    ): string {
        $safeCategory = $this->sanitizePathSegment($category ?: 'other');
        $path = self::PATH_PLATFORM_FILES.'/'.($safeCategory !== '' ? $safeCategory : 'other');

        return $this->storeFile($file, $path, self::DISK_PRIVATE);
    }

    // ==============================================
    // DMS FILES (Document Management System)
    // ==============================================

    /**
     * Store DMS file (PRIVATE, school-scoped)
     */
    public function storeDmsFile(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $documentType,
        string $documentId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_DMS, $documentType, $documentId, 'files');
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // EVENT FILES
    // ==============================================

    /**
     * Store event attachment (PRIVATE)
     * CRITICAL: Event files are school-scoped and MUST include schoolId
     */
    public function storeEventAttachment(
        UploadedFile $file,
        string $organizationId,
        string $eventId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EVENTS, $eventId, 'attachments');
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store event guest photo (PRIVATE)
     * CRITICAL: Event files are school-scoped and MUST include schoolId
     */
    public function storeEventGuestPhoto(
        UploadedFile $file,
        string $organizationId,
        string $eventId,
        string $guestId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EVENTS, $eventId, 'guests', $guestId);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store event guest photo (PUBLIC) - for processed/compressed images
     * CRITICAL: Event files are school-scoped and MUST include schoolId
     */
    public function storeEventGuestPhotoPublic(
        string $content,
        string $filename,
        string $organizationId,
        string $eventId,
        string $guestId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $contentSizeInGB = strlen($content) / 1073741824;
        $check = $this->usageTrackingService->canStoreFile($organizationId, $contentSizeInGB);
        if (! $check['allowed']) {
            // Use HttpException so Laravel properly handles 402 status code
            throw new HttpException(
                Response::HTTP_PAYMENT_REQUIRED,
                $check['message'] ?? 'Storage limit exceeded',
                null,
                [
                    'code' => 'STORAGE_LIMIT_REACHED',
                    'resource_key' => 'storage_gb',
                    'current' => $check['current'],
                    'limit' => $check['limit'],
                    'file_size_gb' => $contentSizeInGB,
                    'upgrade_required' => true,
                ]
            );
        }

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EVENTS, $eventId, 'guests', $guestId);
        $fullPath = $path.'/'.$filename;
        Storage::disk(self::DISK_PUBLIC)->put($fullPath, $content);

        // Update storage usage after successful storage
        $this->updateStorageUsageForContent($content, $organizationId);

        return $fullPath;
    }

    /**
     * Store event guest photo thumbnail (PUBLIC)
     * CRITICAL: Event files are school-scoped and MUST include schoolId
     */
    public function storeEventGuestPhotoThumbnail(
        string $content,
        string $filename,
        string $organizationId,
        string $eventId,
        string $guestId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $contentSizeInGB = strlen($content) / 1073741824;
        $check = $this->usageTrackingService->canStoreFile($organizationId, $contentSizeInGB);
        if (! $check['allowed']) {
            // Use HttpException so Laravel properly handles 402 status code
            throw new HttpException(
                Response::HTTP_PAYMENT_REQUIRED,
                $check['message'] ?? 'Storage limit exceeded',
                null,
                [
                    'code' => 'STORAGE_LIMIT_REACHED',
                    'resource_key' => 'storage_gb',
                    'current' => $check['current'],
                    'limit' => $check['limit'],
                    'file_size_gb' => $contentSizeInGB,
                    'upgrade_required' => true,
                ]
            );
        }

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EVENTS, $eventId, 'guests', $guestId, 'thumbs');
        $fullPath = $path.'/'.$filename;
        Storage::disk(self::DISK_PUBLIC)->put($fullPath, $content);

        // Update storage usage after successful storage
        $this->updateStorageUsageForContent($content, $organizationId);

        return $fullPath;
    }

    /**
     * Store event banner (PUBLIC)
     * CRITICAL: Event files are school-scoped and MUST include schoolId
     */
    public function storeEventBannerPublic(
        UploadedFile $file,
        string $organizationId,
        string $eventId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EVENTS, $eventId, 'banners');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store event thumbnail (PUBLIC)
     * CRITICAL: Event files are school-scoped and MUST include schoolId
     */
    public function storeEventThumbnailPublic(
        UploadedFile $file,
        string $organizationId,
        string $eventId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_EVENTS, $eventId, 'thumbnails');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // WEBSITE FILES
    // ==============================================

    /**
     * Store website image (PUBLIC - for display on public website)
     * CRITICAL: Website files are school-scoped and MUST include schoolId
     *
     * @deprecated Use storeWebsiteLibraryCover, storeWebsiteMediaItem, storeWebsiteCourseCover, etc. for new uploads
     */
    public function storeWebsiteImage(
        UploadedFile $file,
        string $organizationId,
        string $schoolId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'images');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website document (PUBLIC - e.g. PDF for library)
     * CRITICAL: Website files are school-scoped and MUST include schoolId
     *
     * @deprecated Use storeWebsiteLibraryPdf, storeWebsiteForm, etc. for new uploads
     */
    public function storeWebsiteDocument(
        UploadedFile $file,
        string $organizationId,
        string $schoolId
    ): string {
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'documents');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);

        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website library book cover image (PUBLIC)
     * Path: website/library/covers/
     */
    public function storeWebsiteLibraryCover(
        UploadedFile $file,
        string $organizationId,
        string $schoolId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'library', 'covers');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website library book PDF (PUBLIC)
     * Path: website/library/pdfs/
     */
    public function storeWebsiteLibraryPdf(
        UploadedFile $file,
        string $organizationId,
        string $schoolId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'library', 'pdfs');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website media category cover image (PUBLIC)
     * Path: website/media/categories/{categoryId}/
     */
    public function storeWebsiteMediaCategoryCover(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $categoryId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'media', 'categories', $categoryId);
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website media item (image/video) (PUBLIC)
     * If categoryId: website/media/categories/{categoryId}/items/
     * Else: website/media/items/
     */
    public function storeWebsiteMediaItem(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        ?string $categoryId = null,
        ?string $mediaId = null
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        if ($categoryId) {
            $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'media', 'categories', $categoryId, 'items');
        } else {
            $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'media', 'items');
        }
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website course cover image (PUBLIC)
     * Path: website/courses/{courseId}/
     */
    public function storeWebsiteCourseCover(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $courseId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'courses', $courseId);
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website page image e.g. SEO image (PUBLIC)
     * Path: website/pages/{pageId}/
     */
    public function storeWebsitePageImage(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $pageId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'pages', $pageId);
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website scholar photo (PUBLIC - for display on public scholars page)
     * Path: website/scholars/{scholarId}/
     */
    public function storeWebsiteScholarPhoto(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $scholarId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'scholars', $scholarId);
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store website general form document (PUBLIC)
     * Path: website/forms/
     */
    public function storeWebsiteForm(
        UploadedFile $file,
        string $organizationId,
        string $schoolId
    ): string {
        $this->checkStorageLimit($file, $organizationId);
        $path = $this->buildPath($organizationId, $schoolId, self::PATH_WEBSITE, 'forms');
        $filePath = $this->storeFile($file, $path, self::DISK_PUBLIC);
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // TEMPLATE FILES
    // ==============================================

    /**
     * Store ID card template background (PRIVATE)
     * CRITICAL: Template files are school-scoped and MUST include schoolId
     */
    public function storeIdCardTemplateBackground(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $templateId,
        string $side = 'front'
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_TEMPLATES, 'id-cards', $templateId);
        $extension = strtolower($file->getClientOriginalExtension());
        $filename = "background_{$side}.{$extension}";

        $filePath = Storage::disk(self::DISK_PRIVATE)->putFileAs($path, $file, $filename);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    /**
     * Store certificate template background (PRIVATE)
     * CRITICAL: Template files are school-scoped and MUST include schoolId
     */
    public function storeCertificateTemplateBackground(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $templateId
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_TEMPLATES, 'certificates', $templateId);
        $extension = strtolower($file->getClientOriginalExtension());
        $filename = "background.{$extension}";

        $filePath = Storage::disk(self::DISK_PRIVATE)->putFileAs($path, $file, $filename);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // REPORT FILES
    // ==============================================

    /**
     * Store generated report (PRIVATE)
     * CRITICAL: Reports are school-scoped and MUST include schoolId
     */
    public function storeReport(
        string $content,
        string $filename,
        string $organizationId,
        string $schoolId,
        string $reportType = 'general'
    ): string {
        // Check storage limit before storing
        $contentSizeInGB = strlen($content) / 1073741824;
        $check = $this->usageTrackingService->canStoreFile($organizationId, $contentSizeInGB);
        if (! $check['allowed']) {
            // Use HttpException so Laravel properly handles 402 status code
            throw new HttpException(
                Response::HTTP_PAYMENT_REQUIRED,
                $check['message'] ?? 'Storage limit exceeded',
                null,
                [
                    'code' => 'STORAGE_LIMIT_REACHED',
                    'resource_key' => 'storage_gb',
                    'current' => $check['current'],
                    'limit' => $check['limit'],
                    'file_size_gb' => $contentSizeInGB,
                    'upgrade_required' => true,
                ]
            );
        }

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_REPORTS, $reportType);
        $fullPath = $path.'/'.$filename;

        $stored = Storage::disk(self::DISK_PRIVATE)->put($fullPath, $content);
        if ($stored !== true || !Storage::disk(self::DISK_PRIVATE)->exists($fullPath)) {
            throw new \RuntimeException("Failed to store report file at path: {$fullPath}");
        }

        // Queue workers may run as root; PHP-FPM serves downloads as www-data.
        // Ensure the new file (and parent dirs Flysystem created) stay group-readable.
        $this->ensurePrivatePathPermissions($fullPath);

        // Update storage usage after successful storage
        $this->updateStorageUsageForContent($content, $organizationId);

        return $fullPath;
    }

    /**
     * Store report from file (PRIVATE)
     * CRITICAL: Reports are school-scoped and MUST include schoolId
     */
    public function storeReportFile(
        UploadedFile $file,
        string $organizationId,
        string $schoolId,
        string $reportType = 'general'
    ): string {
        // Check storage limit before storing
        $this->checkStorageLimit($file, $organizationId);

        $path = $this->buildPath($organizationId, $schoolId, self::PATH_REPORTS, $reportType);
        $filePath = $this->storeFile($file, $path, self::DISK_PRIVATE);

        // Update storage usage after successful storage
        $this->updateStorageUsage($file, $organizationId);

        return $filePath;
    }

    // ==============================================
    // FILE OPERATIONS
    // ==============================================

    /**
     * Delete a file from storage
     */
    public function deleteFile(string $path, string $disk = self::DISK_PRIVATE): bool
    {
        if (empty($path)) {
            return false;
        }

        // Get file size before deletion for usage tracking
        $fileSize = null;
        $organizationId = null;

        try {
            if (Storage::disk($disk)->exists($path)) {
                $fileSize = Storage::disk($disk)->size($path);
                $organizationId = $this->extractOrganizationIdFromPath($path);
            }
        } catch (\Exception $e) {
            \Log::warning('Failed to get file size before deletion: '.$e->getMessage());
        }

        // Delete file
        $deleted = false;
        if (Storage::disk($disk)->exists($path)) {
            $deleted = Storage::disk($disk)->delete($path);
        }

        // Decrement storage usage after successful deletion
        if ($deleted && $fileSize !== null && $organizationId) {
            try {
                $fileSizeInGB = $fileSize / 1073741824; // Convert bytes to GB
                $this->usageTrackingService->decrementStorageUsage($organizationId, $fileSizeInGB);
            } catch (\Exception $e) {
                \Log::error('Failed to decrement storage usage after file deletion: '.$e->getMessage());
                // Don't throw - file is already deleted
            }
        }

        return $deleted;
    }

    /**
     * Check if file exists
     */
    public function fileExists(string $path, string $disk = self::DISK_PRIVATE): bool
    {
        return Storage::disk($disk)->exists($path);
    }

    /**
     * Get file contents
     */
    public function getFile(string $path, string $disk = self::DISK_PRIVATE): ?string
    {
        if (! $this->fileExists($path, $disk)) {
            return null;
        }

        return Storage::disk($disk)->get($path);
    }

    /**
     * Get public URL for a file on public disk
     */
    public function getPublicUrl(string $path): string
    {
        return Storage::disk(self::DISK_PUBLIC)->url($path);
    }

    /**
     * Get download URL for private files (returns base64 encoded path for API route)
     */
    public function getPrivateDownloadUrl(string $path): string
    {
        $encodedPath = base64_encode($path);

        return "/api/storage/download/{$encodedPath}";
    }

    /**
     * Download a file (returns StreamedResponse)
     */
    public function downloadFile(
        string $path,
        ?string $filename = null,
        string $disk = self::DISK_PRIVATE
    ): StreamedResponse {
        $filename = $filename ?? basename($path);

        return Storage::disk($disk)->download($path, $filename);
    }

    /**
     * Get file response for inline display
     */
    public function getFileResponse(string $path, string $disk = self::DISK_PRIVATE): StreamedResponse
    {
        return Storage::disk($disk)->response($path);
    }

    /**
     * Get file MIME type
     */
    public function getMimeType(string $path, string $disk = self::DISK_PRIVATE): ?string
    {
        if (! $this->fileExists($path, $disk)) {
            return null;
        }

        return Storage::disk($disk)->mimeType($path);
    }

    /**
     * Get file size in bytes
     */
    public function getFileSize(string $path, string $disk = self::DISK_PRIVATE): ?int
    {
        if (! $this->fileExists($path, $disk)) {
            return null;
        }

        return Storage::disk($disk)->size($path);
    }

    // ==============================================
    // BULK OPERATIONS
    // ==============================================

    /**
     * Get all files for a school
     */
    public function getSchoolFiles(
        string $organizationId,
        string $schoolId,
        ?string $resourceType = null
    ): array {
        $basePath = "organizations/{$organizationId}/schools/{$schoolId}";

        if ($resourceType) {
            $basePath .= "/{$resourceType}";
        }

        return Storage::disk(self::DISK_PRIVATE)->allFiles($basePath);
    }

    /**
     * Get all files for an organization
     */
    public function getOrganizationFiles(
        string $organizationId,
        ?string $resourceType = null
    ): array {
        $basePath = "organizations/{$organizationId}";

        if ($resourceType) {
            $basePath .= "/*/{$resourceType}";
        }

        return Storage::disk(self::DISK_PRIVATE)->allFiles($basePath);
    }

    /**
     * Delete all files for a resource (e.g., when deleting a student)
     * CRITICAL: Resource files are school-scoped and MUST include schoolId
     */
    public function deleteResourceFiles(
        string $organizationId,
        string $resourceType,
        string $resourceId,
        string $schoolId
    ): bool {
        $path = $this->buildPath($organizationId, $schoolId, $resourceType, $resourceId);

        if (Storage::disk(self::DISK_PRIVATE)->exists($path)) {
            return Storage::disk(self::DISK_PRIVATE)->deleteDirectory($path);
        }

        return false;
    }

    /**
     * Copy file to new location
     */
    public function copyFile(
        string $fromPath,
        string $toPath,
        string $fromDisk = self::DISK_PRIVATE,
        string $toDisk = self::DISK_PRIVATE
    ): bool {
        $contents = Storage::disk($fromDisk)->get($fromPath);

        return Storage::disk($toDisk)->put($toPath, $contents);
    }

    /**
     * Move file to new location
     */
    public function moveFile(
        string $fromPath,
        string $toPath,
        string $fromDisk = self::DISK_PRIVATE,
        string $toDisk = self::DISK_PRIVATE
    ): bool {
        if ($this->copyFile($fromPath, $toPath, $fromDisk, $toDisk)) {
            return $this->deleteFile($fromPath, $fromDisk);
        }

        return false;
    }

    // ==============================================
    // HELPER METHODS
    // ==============================================

    /**
     * Build standardized storage path
     * Format: organizations/{org_id}/schools/{school_id}/resource_type/...
     */
    private function buildPath(string $organizationId, ?string $schoolId, string ...$segments): string
    {
        $path = "organizations/{$organizationId}";

        if ($schoolId) {
            $path .= "/schools/{$schoolId}";
        }

        foreach ($segments as $segment) {
            if ($segment !== '') {
                $path .= "/{$segment}";
            }
        }

        return $path;
    }

    /**
     * Sanitize a path segment for storage (avoids trailing dots, slashes, invalid chars).
     * Prevents "Unable to create a directory" on paths like "invoice." or "foo/bar".
     */
    private function sanitizePathSegment(string $segment): string
    {
        $trimmed = trim($segment, " \t\n\r\0\x0B./\\");
        if ($trimmed === '') {
            return '';
        }

        return preg_replace('/[^a-zA-Z0-9_\-]/', '_', $trimmed) ?: '';
    }

    /**
     * Check storage limit before storing file
     */
    private function checkStorageLimit(UploadedFile $file, string $organizationId): void
    {
        try {
            $fileSizeInBytes = $file->getSize();
            $fileSizeInGB = $fileSizeInBytes / 1073741824; // Convert bytes to GB

            $check = $this->usageTrackingService->canStoreFile($organizationId, $fileSizeInGB);

            if (! $check['allowed']) {
                // Use HttpException so Laravel properly handles 402 status code
                throw new HttpException(
                    Response::HTTP_PAYMENT_REQUIRED,
                    $check['message'] ?? 'Storage limit exceeded',
                    null,
                    [
                        'code' => 'STORAGE_LIMIT_REACHED',
                        'resource_key' => 'storage_gb',
                        'current' => $check['current'],
                        'limit' => $check['limit'],
                        'file_size_gb' => $fileSizeInGB,
                        'upgrade_required' => true,
                    ]
                );
            }
        } catch (HttpException $e) {
            // Re-throw HttpException as-is (includes 402 status)
            throw $e;
        } catch (\Exception $e) {
            // Log other errors but don't block
            \Log::warning('Failed to check storage limit: '.$e->getMessage());
        }
    }

    /**
     * Update storage usage after file is stored
     */
    private function updateStorageUsage(UploadedFile $file, string $organizationId): void
    {
        try {
            $fileSizeInBytes = $file->getSize();
            $fileSizeInGB = $fileSizeInBytes / 1073741824; // Convert bytes to GB

            $this->usageTrackingService->incrementStorageUsage($organizationId, $fileSizeInGB);
        } catch (\Exception $e) {
            \Log::error('Failed to update storage usage: '.$e->getMessage());
            // Don't throw - file is already stored, just log the error
        }
    }

    /**
     * Update storage usage for file content (string)
     */
    private function updateStorageUsageForContent(string $content, string $organizationId): void
    {
        try {
            $fileSizeInBytes = strlen($content);
            $fileSizeInGB = $fileSizeInBytes / 1073741824; // Convert bytes to GB

            $this->usageTrackingService->incrementStorageUsage($organizationId, $fileSizeInGB);
        } catch (\Exception $e) {
            \Log::error('Failed to update storage usage for content: '.$e->getMessage());
        }
    }

    /**
     * Extract organization_id from file path
     * Path format: organizations/{org_id}/...
     */
    private function extractOrganizationIdFromPath(string $path): ?string
    {
        if (preg_match('/^organizations\/([^\/]+)/', $path, $matches)) {
            return $matches[1];
        }

        return null;
    }

    /**
     * Make a newly stored private file (and ancestors within the disk root) readable by www-data.
     * Queue/scheduler historically ran as root and created 0700 dirs that PHP-FPM could not open.
     */
    private function ensurePrivatePathPermissions(string $relativePath): void
    {
        try {
            $absolute = Storage::disk(self::DISK_PRIVATE)->path($relativePath);
            $root = rtrim(Storage::disk(self::DISK_PRIVATE)->path(''), DIRECTORY_SEPARATOR);
            $current = $absolute;

            while ($current !== '' && $current !== '/' && str_starts_with($current, $root)) {
                if (is_file($current)) {
                    @chmod($current, 0664);
                } elseif (is_dir($current)) {
                    @chmod($current, 0775);
                }

                if ($current === $root) {
                    break;
                }

                $parent = dirname($current);
                if ($parent === $current) {
                    break;
                }
                $current = $parent;
            }

            $wwwUid = function_exists('posix_getpwnam') ? (posix_getpwnam('www-data')['uid'] ?? null) : null;
            $wwwGid = function_exists('posix_getgrnam') ? (posix_getgrnam('www-data')['gid'] ?? null) : null;
            if ($wwwUid !== null && $wwwGid !== null && is_file($absolute)) {
                @chown($absolute, $wwwUid);
                @chgrp($absolute, $wwwGid);
                $dir = dirname($absolute);
                while ($dir !== '' && $dir !== '/' && str_starts_with($dir, $root)) {
                    @chown($dir, $wwwUid);
                    @chgrp($dir, $wwwGid);
                    if ($dir === $root) {
                        break;
                    }
                    $parent = dirname($dir);
                    if ($parent === $dir) {
                        break;
                    }
                    $dir = $parent;
                }
            }
        } catch (\Throwable $e) {
            \Log::warning('FileStorageService: Failed to fix private path permissions', [
                'path' => $relativePath,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Store file with UUID filename
     */
    private function storeFile(UploadedFile $file, string $path, string $disk): string
    {
        // Compress images before storing
        if ($this->isImage($file)) {
            try {
                $compressed = $this->imageCompressionService->compressImage($file);
                if ($compressed) {
                    $file = $compressed;
                }
            } catch (\Exception $e) {
                // Log error but continue with original file
                \Log::warning('ImageCompressionService: Failed to compress image, using original', [
                    'filename' => $file->getClientOriginalName(),
                    'error' => $e->getMessage(),
                ]);
            }
        }

        $extension = strtolower($file->getClientOriginalExtension());
        $filename = Str::uuid().'.'.$extension;

        return Storage::disk($disk)->putFileAs($path, $file, $filename);
    }

    /**
     * Check if file is an image
     */
    private function isImage(UploadedFile $file): bool
    {
        $mimeType = $file->getMimeType();

        return str_starts_with($mimeType, 'image/') &&
               in_array(strtolower($file->getClientOriginalExtension()), $this->getAllowedImageExtensions());
    }

    /**
     * Get disk constant for public files
     */
    public function getPublicDisk(): string
    {
        return self::DISK_PUBLIC;
    }

    /**
     * Get disk constant for private files
     */
    public function getPrivateDisk(): string
    {
        return self::DISK_PRIVATE;
    }

    /**
     * Determine MIME type from file extension (without php_fileinfo)
     */
    public function getMimeTypeFromExtension(string $path): string
    {
        $extension = strtolower(pathinfo($path, PATHINFO_EXTENSION));

        $mimeTypes = [
            // Images
            'jpg' => 'image/jpeg',
            'jpeg' => 'image/jpeg',
            'png' => 'image/png',
            'gif' => 'image/gif',
            'webp' => 'image/webp',
            'svg' => 'image/svg+xml',
            'bmp' => 'image/bmp',

            // Documents
            'pdf' => 'application/pdf',
            'doc' => 'application/msword',
            'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'xls' => 'application/vnd.ms-excel',
            'xlsx' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'ppt' => 'application/vnd.ms-powerpoint',
            'pptx' => 'application/vnd.openxmlformats-officedocument.presentationml.presentation',

            // Text
            'txt' => 'text/plain',
            'csv' => 'text/csv',
            'json' => 'application/json',
            'xml' => 'application/xml',

            // Archives
            'zip' => 'application/zip',
            'rar' => 'application/x-rar-compressed',
            'tar' => 'application/x-tar',
            'gz' => 'application/gzip',

            // Video
            'mp4' => 'video/mp4',
            'webm' => 'video/webm',
            'avi' => 'video/x-msvideo',

            // Audio
            'mp3' => 'audio/mpeg',
            'wav' => 'audio/wav',
            'ogg' => 'audio/ogg',
        ];

        return $mimeTypes[$extension] ?? 'application/octet-stream';
    }

    /**
     * Validate file extension against allowed types
     */
    public function isAllowedExtension(string $filename, array $allowedExtensions): bool
    {
        $extension = strtolower(pathinfo($filename, PATHINFO_EXTENSION));

        return in_array($extension, $allowedExtensions);
    }

    /**
     * Get allowed image extensions
     */
    public function getAllowedImageExtensions(): array
    {
        return ['jpg', 'jpeg', 'png', 'gif', 'webp'];
    }

    /**
     * Get allowed document extensions
     */
    public function getAllowedDocumentExtensions(): array
    {
        return ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv'];
    }
}
