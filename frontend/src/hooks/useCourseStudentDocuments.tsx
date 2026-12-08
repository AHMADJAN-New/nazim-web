import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from './useAuth';

import { courseStudentDocumentsApi } from '@/lib/api/client';
import { queryOptionsNoRefetchOnFocus } from '@/lib/queryClient';
import { showToast } from '@/lib/toast';
import type { CourseStudentDocument } from '@/types/api/courseStudent';

export type { CourseStudentDocument };

export const useCourseStudentDocuments = (courseStudentId?: string) => {
  const { user, profile } = useAuth();

  return useQuery<CourseStudentDocument[]>({
    queryKey: [
      'course-student-documents',
      courseStudentId,
      profile?.organization_id ?? null,
      profile?.default_school_id ?? null,
    ],
    queryFn: async () => {
      if (!user || !profile || !courseStudentId) {
        return [];
      }

      const documents = await courseStudentDocumentsApi.list(courseStudentId);
      return documents as CourseStudentDocument[];
    },
    enabled: !!user && !!profile && !!courseStudentId,
    staleTime: 5 * 60 * 1000,
    ...queryOptionsNoRefetchOnFocus,
  });
};

export const useUploadCourseStudentDocument = () => {
  const queryClient = useQueryClient();
  const { user } = useAuth();

  return useMutation({
    mutationFn: async ({
      courseStudentId,
      file,
      documentType,
      description,
    }: {
      courseStudentId: string;
      file: File;
      documentType: string;
      description?: string | null;
    }) => {
      if (!user) throw new Error('User not authenticated');

      const document = await courseStudentDocumentsApi.create(
        courseStudentId,
        file,
        documentType,
        description,
      );

      return document as CourseStudentDocument;
    },
    onSuccess: async (_, variables) => {
      showToast.success('toast.documentUploaded');
      await queryClient.invalidateQueries({
        queryKey: ['course-student-documents', variables.courseStudentId],
      });
      await queryClient.refetchQueries({
        queryKey: ['course-student-documents', variables.courseStudentId],
      });
    },
    onError: (error: Error) => {
      showToast.error(error.message || 'toast.documentUploadFailed');
    },
  });
};

export const useDeleteCourseStudentDocument = () => {
  const queryClient = useQueryClient();
  const { profile } = useAuth();

  return useMutation({
    mutationFn: async ({
      documentId,
      courseStudentId,
    }: {
      documentId: string;
      courseStudentId: string;
    }) => {
      if (!profile?.organization_id) {
        throw new Error('Organization is required');
      }

      await courseStudentDocumentsApi.delete(documentId);
      return { documentId, courseStudentId };
    },
    onSuccess: async (result) => {
      showToast.success('courses.documentDeleted');
      await queryClient.invalidateQueries({
        queryKey: ['course-student-documents', result.courseStudentId],
      });
      await queryClient.refetchQueries({
        queryKey: ['course-student-documents', result.courseStudentId],
      });
    },
    onError: (error: Error) => {
      showToast.error(error.message || 'toast.documentDeleteFailed');
    },
  });
};
