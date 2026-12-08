import { zodResolver } from '@hookform/resolvers/zod';
import { Download, Eye, FileText, Plus, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingSpinner } from '@/components/ui/loading';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import {
  useCourseStudentDocuments,
  useDeleteCourseStudentDocument,
  useUploadCourseStudentDocument,
  type CourseStudentDocument,
} from '@/hooks/useCourseStudentDocuments';
import { useLanguage } from '@/hooks/useLanguage';
import { apiClient } from '@/lib/api/client';
import { showToast } from '@/lib/toast';
import { formatDate } from '@/lib/utils';
import { documentUploadSchema, type DocumentUploadFormData } from '@/lib/validations';
import type { CourseStudent } from '@/types/domain/courseStudent';

interface CourseStudentDocumentsPanelProps {
  courseStudent: CourseStudent;
}

export function CourseStudentDocumentsPanel({ courseStudent }: CourseStudentDocumentsPanelProps) {
  const { t } = useLanguage();
  const [isUploadDialogOpen, setIsUploadDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [isViewerOpen, setIsViewerOpen] = useState(false);
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const [viewerDocument, setViewerDocument] = useState<CourseStudentDocument | null>(null);
  const [isLoadingViewer, setIsLoadingViewer] = useState(false);
  const [selectedDocument, setSelectedDocument] = useState<CourseStudentDocument | null>(null);

  const { data: documents, isLoading } = useCourseStudentDocuments(courseStudent.id);
  const uploadDocument = useUploadCourseStudentDocument();
  const deleteDocument = useDeleteCourseStudentDocument();

  const {
    register,
    handleSubmit,
    control,
    reset,
    formState: { errors },
  } = useForm<DocumentUploadFormData>({
    resolver: zodResolver(documentUploadSchema),
    defaultValues: {
      documentType: '',
      description: '',
    },
  });

  const handleUpload = async (data: DocumentUploadFormData) => {
    if (!data.file) return;

    await uploadDocument.mutateAsync({
      courseStudentId: courseStudent.id,
      file: data.file,
      documentType: data.documentType,
      description: data.description || null,
    });

    setIsUploadDialogOpen(false);
    reset();
  };

  const handleDelete = async () => {
    if (!selectedDocument) return;

    await deleteDocument.mutateAsync({
      documentId: selectedDocument.id,
      courseStudentId: courseStudent.id,
    });

    setIsDeleteDialogOpen(false);
    setSelectedDocument(null);
  };

  const formatFileSize = (bytes: number | null) => {
    if (!bytes) return '—';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const isImageFile = (mimeType: string | null, fileName: string): boolean => {
    const imageMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml'];
    const imageExtensions = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'];
    if (mimeType && imageMimes.includes(mimeType.toLowerCase())) return true;
    if (fileName) {
      const ext = fileName.toLowerCase().substring(fileName.lastIndexOf('.'));
      return imageExtensions.includes(ext);
    }
    return false;
  };

  const isPdfFile = (mimeType: string | null, fileName: string): boolean => {
    if (mimeType && mimeType.toLowerCase() === 'application/pdf') return true;
    return !!fileName && fileName.toLowerCase().endsWith('.pdf');
  };

  const fetchDocumentBlob = async (doc: CourseStudentDocument) => {
    const token = apiClient.getToken();
    const response = await fetch(`/api/course-student-documents/${doc.id}/download`, {
      headers: {
        Authorization: token ? `Bearer ${token}` : '',
        Accept: '*/*',
      },
      credentials: 'include',
    });

    if (!response.ok) {
      if (response.status === 401) {
        showToast.error(t('events.unauthorized'));
        return null;
      }
      throw new Error(`Failed to load document: ${response.statusText}`);
    }

    return response.blob();
  };

  const handleDownload = async (doc: CourseStudentDocument) => {
    try {
      const blob = await fetchDocumentBlob(doc);
      if (!blob) return;

      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = doc.file_name;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error('Error downloading course student document:', error);
      }
      showToast.error(t('students.downloadDocumentError'));
    }
  };

  const handleView = async (doc: CourseStudentDocument) => {
    setIsLoadingViewer(true);
    setViewerDocument(doc);

    try {
      const blob = await fetchDocumentBlob(doc);
      if (!blob) {
        setIsViewerOpen(false);
        return;
      }

      const blobUrl = window.URL.createObjectURL(blob);
      setViewerUrl(blobUrl);
      setIsViewerOpen(true);
    } catch (error) {
      if (import.meta.env.DEV) {
        console.error('Error viewing course student document:', error);
      }
      showToast.error(t('students.downloadDocumentError'));
      setIsViewerOpen(false);
    } finally {
      setIsLoadingViewer(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <FileText className="h-4 w-4" />
          <span>{t('courses.registrationForm.documentsDescription')}</span>
        </div>
        <Button type="button" onClick={() => setIsUploadDialogOpen(true)}>
          <Plus className="h-4 w-4 mr-2" />
          {t('students.uploadDocument')}
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-8">
          <LoadingSpinner />
        </div>
      ) : documents && documents.length > 0 ? (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('students.documentType')}</TableHead>
                <TableHead>{t('students.fileName')}</TableHead>
                <TableHead>{t('students.fileSize')}</TableHead>
                <TableHead>{t('students.uploadDate')}</TableHead>
                <TableHead className="text-right">{t('events.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {documents.map((doc) => {
                const canView = isImageFile(doc.mime_type, doc.file_name) || isPdfFile(doc.mime_type, doc.file_name);
                return (
                  <TableRow
                    key={doc.id}
                    className={canView ? 'cursor-pointer hover:bg-muted/50' : ''}
                    onClick={canView ? () => handleView(doc) : undefined}
                  >
                    <TableCell>
                      <Badge variant="outline">{doc.document_type}</Badge>
                    </TableCell>
                    <TableCell className="max-w-[200px] truncate" title={doc.file_name}>
                      {doc.file_name}
                    </TableCell>
                    <TableCell>{formatFileSize(doc.file_size)}</TableCell>
                    <TableCell>{formatDate(doc.created_at)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                        {canView && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleView(doc)}
                            title={t('events.view')}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => handleDownload(doc)}
                          title={t('events.download')}
                        >
                          <Download className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            setSelectedDocument(doc);
                            setIsDeleteDialogOpen(true);
                          }}
                          title={t('events.delete')}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <div className="text-center py-8 text-muted-foreground">{t('students.noDocuments')}</div>
      )}

      <Dialog
        open={isUploadDialogOpen}
        onOpenChange={(open) => {
          setIsUploadDialogOpen(open);
          if (!open) reset();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              <Upload className="h-5 w-5 inline mr-2" />
              {t('students.uploadDocument')}
            </DialogTitle>
            <DialogDescription>{t('students.uploadDocumentDescription')}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit(handleUpload)} className="space-y-4">
            <div>
              <Label htmlFor="course-student-doc-file">{t('courses.selectFile')} *</Label>
              <Controller
                control={control}
                name="file"
                render={({ field: { onChange, value: _value, ...field } }) => (
                  <Input
                    id="course-student-doc-file"
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.gif,.webp"
                    {...field}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      onChange(file);
                    }}
                  />
                )}
              />
              {errors.file && (
                <p className="text-sm text-destructive mt-1">{errors.file.message}</p>
              )}
            </div>
            <div>
              <Label htmlFor="course-student-doc-type">{t('students.documentType')} *</Label>
              <Input
                id="course-student-doc-type"
                {...register('documentType')}
                placeholder={t('students.documentTypePlaceholder')}
              />
              {errors.documentType && (
                <p className="text-sm text-destructive mt-1">{errors.documentType.message}</p>
              )}
            </div>
            <div>
              <Label htmlFor="course-student-doc-description">{t('students.description')}</Label>
              <Textarea
                id="course-student-doc-description"
                {...register('description')}
                placeholder={t('permissions.descriptionPlaceholder')}
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setIsUploadDialogOpen(false)}>
                {t('events.cancel')}
              </Button>
              <Button type="submit" disabled={uploadDocument.isPending}>
                {uploadDocument.isPending ? t('events.uploading') : t('events.upload')}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('students.deleteDocument')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('students.deleteDocumentConfirm') || 'Are you sure you want to delete this document?'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('events.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} disabled={deleteDocument.isPending}>
              {t('events.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={isViewerOpen}
        onOpenChange={(open) => {
          setIsViewerOpen(open);
          if (!open && viewerUrl) {
            window.URL.revokeObjectURL(viewerUrl);
            setViewerUrl(null);
            setViewerDocument(null);
          }
        }}
      >
        <DialogContent className="max-w-4xl max-h-[90vh]">
          <DialogHeader>
            <DialogTitle>
              {viewerDocument?.document_type
                ? `${t('students.documentType')}: ${viewerDocument.document_type}`
                : t('students.studentDocuments')}
            </DialogTitle>
          </DialogHeader>
          {isLoadingViewer ? (
            <div className="flex justify-center py-12">
              <LoadingSpinner />
            </div>
          ) : viewerUrl && viewerDocument ? (
            isImageFile(viewerDocument.mime_type, viewerDocument.file_name) ? (
              <img src={viewerUrl} alt={viewerDocument.file_name} className="max-h-[70vh] mx-auto object-contain" />
            ) : (
              <iframe src={viewerUrl} title={viewerDocument.file_name} className="w-full h-[70vh] border rounded" />
            )
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default CourseStudentDocumentsPanel;
