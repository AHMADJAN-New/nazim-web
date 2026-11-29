import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from './useAuth';

import { courseAttendanceGroupsApi, courseAttendanceSessionsApi } from '@/lib/api/client';
import { showToast } from '@/lib/toast';

export interface CourseAttendanceSession {
  id: string;
  organization_id: string;
  school_id: string;
  course_id: string;
  attendance_group_id: string | null;
  session_date: string;
  session_title: string | null;
  method: 'manual' | 'barcode' | 'mixed';
  status: 'open' | 'closed';
  remarks: string | null;
  created_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
  created_at: string;
  updated_at: string;
  course?: {
    id: string;
    name: string;
  };
  courses?: Array<{
    id: string;
    name: string;
  }>;
  attendance_group?: {
    id: string;
    name: string;
  } | null;
  records?: CourseAttendanceRecord[];
  records_count?: number;
  present_count?: number;
  absent_count?: number;
}

export interface CourseAttendanceRecord {
  id: string;
  attendance_session_id: string;
  organization_id: string;
  school_id: string;
  course_id: string;
  course_student_id: string;
  status: 'present' | 'absent' | 'late' | 'excused' | 'sick' | 'leave';
  entry_method: 'manual' | 'barcode';
  marked_at: string | null;
  marked_by: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
  course_student?: {
    id: string;
    full_name: string;
    father_name: string;
    card_number: string | null;
    admission_no: string | null;
  };
}

export interface CourseAttendanceGroupStudent {
  id: string;
  full_name: string;
  father_name: string | null;
  admission_no: string | null;
}

export interface CourseAttendanceGroup {
  id: string;
  organization_id: string;
  school_id: string;
  course_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  students_count: number;
  students: CourseAttendanceGroupStudent[];
}

export interface CourseRosterStudent {
  id: string;
  course_id?: string;
  full_name: string;
  father_name: string;
  card_number: string | null;
  admission_no: string | null;
  status: string;
  course?: {
    id: string;
    name: string;
  } | null;
}

export const useCourseAttendanceSessions = (courseId?: string) => {
  const { user, profile } = useAuth();

  return useQuery<CourseAttendanceSession[]>({
    queryKey: ['course-attendance-sessions', courseId ?? 'all', profile?.organization_id ?? null, profile?.default_school_id ?? null],
    queryFn: async () => {
      if (!user || !profile) return [];
      const params: any = {};
      if (courseId) params.course_id = courseId;
      const sessions = await courseAttendanceSessionsApi.list(params);
      return sessions as CourseAttendanceSession[];
    },
    enabled: !!user && !!profile,
    staleTime: 30 * 1000,
  });
};

export const useCourseAttendanceSession = (sessionId: string) => {
  const { user, profile } = useAuth();

  return useQuery<CourseAttendanceSession>({
    queryKey: ['course-attendance-session', sessionId],
    queryFn: async () => {
      if (!user || !profile) throw new Error('Not authenticated');
      const session = await courseAttendanceSessionsApi.get(sessionId);
      return session as CourseAttendanceSession;
    },
    enabled: !!user && !!profile && !!sessionId,
  });
};

export const useCreateCourseAttendanceSession = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: {
      course_id: string;
      course_ids?: string[];
      attendance_group_id?: string | null;
      session_date: string;
      session_title?: string | null;
      method?: string;
      remarks?: string | null;
    }) => {
      const session = await courseAttendanceSessionsApi.create(data);
      return session as CourseAttendanceSession;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.sessionCreated');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.sessionCreateFailed'),
  });
};

export const useUpdateCourseAttendanceSession = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const session = await courseAttendanceSessionsApi.update(id, data);
      return session as CourseAttendanceSession;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.sessionUpdated');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-session'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.sessionUpdateFailed'),
  });
};

export const useDeleteCourseAttendanceSession = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await courseAttendanceSessionsApi.delete(id);
      return id;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.sessionDeleted');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.sessionDeleteFailed'),
  });
};

export const useCourseAttendanceGroups = (courseId?: string) => {
  const { user, profile } = useAuth();

  return useQuery<CourseAttendanceGroup[]>({
    queryKey: ['course-attendance-groups', courseId ?? null, profile?.organization_id ?? null, profile?.default_school_id ?? null],
    queryFn: async () => {
      if (!user || !profile?.organization_id || !profile.default_school_id || !courseId) return [];
      const groups = await courseAttendanceGroupsApi.list({ course_id: courseId });
      return (Array.isArray(groups) ? groups : []) as CourseAttendanceGroup[];
    },
    enabled: !!user && !!profile?.organization_id && !!profile?.default_school_id && !!courseId,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useCreateCourseAttendanceGroup = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: {
      course_id: string;
      name: string;
      description?: string | null;
      student_ids: string[];
    }) => {
      const group = await courseAttendanceGroupsApi.create(data);
      return group as CourseAttendanceGroup;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.groupCreated');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-groups'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.groupCreateFailed'),
  });
};

export const useUpdateCourseAttendanceGroup = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, data }: {
      id: string;
      data: {
        name?: string;
        description?: string | null;
        is_active?: boolean;
        student_ids?: string[];
      };
    }) => {
      const group = await courseAttendanceGroupsApi.update(id, data);
      return group as CourseAttendanceGroup;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.groupUpdated');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-groups'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.groupUpdateFailed'),
  });
};

export const useDeleteCourseAttendanceGroup = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      await courseAttendanceGroupsApi.delete(id);
      return id;
    },
    onSuccess: async () => {
      showToast.success('toast.courseAttendance.groupDeleted');
      await queryClient.invalidateQueries({ queryKey: ['course-attendance-groups'] });
      await queryClient.refetchQueries({ queryKey: ['course-attendance-groups'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.groupDeleteFailed'),
  });
};

export const useCourseRoster = (
  courseId: string | undefined,
  attendanceGroupId?: string | null,
  sessionId?: string | null,
) => {
  const { user, profile } = useAuth();

  return useQuery<CourseRosterStudent[]>({
    queryKey: ['course-roster', sessionId ?? null, courseId ?? null, attendanceGroupId ?? null, profile?.organization_id ?? null, profile?.default_school_id ?? null],
    queryFn: async () => {
      if (!user || !profile?.organization_id || !profile.default_school_id) return [];
      if (sessionId) {
        const roster = await courseAttendanceSessionsApi.roster({ session_id: sessionId });
        return roster as CourseRosterStudent[];
      }
      if (!courseId) return [];
      const roster = await courseAttendanceSessionsApi.roster({
        course_id: courseId,
        ...(attendanceGroupId ? { attendance_group_id: attendanceGroupId } : {}),
      });
      return roster as CourseRosterStudent[];
    },
    enabled: !!user && !!profile?.organization_id && !!profile?.default_school_id && (!!sessionId || (!!courseId && courseId.trim() !== '')),
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useMarkCourseAttendanceRecords = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ sessionId, records }: {
      sessionId: string;
      records: Array<{
        course_student_id: string;
        status: 'present' | 'absent' | 'late' | 'excused' | 'sick' | 'leave';
        note?: string | null;
      }>;
    }) => {
      const result = await courseAttendanceSessionsApi.markRecords(sessionId, { records });
      return result;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.recordsSaved');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-session'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.recordsSaveFailed'),
  });
};

export const useScanCourseAttendance = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ sessionId, code }: { sessionId: string; code: string }) => {
      const result = await courseAttendanceSessionsApi.scan(sessionId, { code });
      return result;
    },
    onSuccess: (data: any) => {
      if (data.student) {
        showToast.success(`${data.student.full_name} marked ${data.status}`);
      }
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-session'] });
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-scans'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.scanFailed'),
  });
};

export const useCourseAttendanceScans = (sessionId: string, limit: number = 10) => {
  const { user, profile } = useAuth();

  return useQuery({
    queryKey: ['course-attendance-scans', sessionId, limit],
    queryFn: async () => {
      if (!user || !profile || !sessionId) return [];
      const scans = await courseAttendanceSessionsApi.scans(sessionId, { limit });
      return scans as CourseAttendanceRecord[];
    },
    enabled: !!user && !!profile && !!sessionId,
    refetchInterval: 3000, // Poll every 3 seconds for new scans
  });
};

export const useCloseCourseAttendanceSession = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (sessionId: string) => {
      const result = await courseAttendanceSessionsApi.close(sessionId);
      return result as CourseAttendanceSession;
    },
    onSuccess: () => {
      showToast.success('toast.courseAttendance.sessionClosed');
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['course-attendance-session'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'toast.courseAttendance.sessionCloseFailed'),
  });
};

export interface SessionReportItem {
  course_student_id: string;
  course_id?: string;
  course_name?: string | null;
  student_name: string;
  father_name: string | null;
  card_number: string | null;
  admission_no: string;
  status: 'present' | 'absent' | 'late' | 'excused' | 'sick' | 'leave';
  note: string | null;
  has_record: boolean;
}

export interface CourseReportItem {
  course_student_id: string;
  student_name: string;
  father_name: string | null;
  card_number: string | null;
  admission_no: string;
  completion_status: 'enrolled' | 'completed' | 'dropped' | 'failed';
  total_sessions: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  sick: number;
  leave: number;
  attendance_rate: number;
}

export const useCourseAttendanceSessionReport = (sessionId: string | null) => {
  const { user, profile } = useAuth();

  return useQuery<SessionReportItem[]>({
    queryKey: ['course-attendance-session-report', sessionId],
    queryFn: async () => {
      if (!user || !profile || !sessionId) return [];
      const report = await courseAttendanceSessionsApi.sessionReport(sessionId);
      return report as SessionReportItem[];
    },
    enabled: !!user && !!profile && !!sessionId,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useCourseAttendanceCourseReport = (params?: {
  courseId?: string;
  completionStatus?: 'enrolled' | 'completed' | 'dropped' | 'failed';
  dateFrom?: string;
  dateTo?: string;
}) => {
  const { user, profile } = useAuth();

  return useQuery<CourseReportItem[]>({
    queryKey: ['course-attendance-course-report', params, profile?.organization_id ?? null, profile?.default_school_id ?? null],
    queryFn: async () => {
      if (!user || !profile) return [];
      const apiParams: any = {};
      if (params?.courseId) apiParams.course_id = params.courseId;
      if (params?.completionStatus) apiParams.completion_status = params.completionStatus;
      if (params?.dateFrom) apiParams.date_from = params.dateFrom;
      if (params?.dateTo) apiParams.date_to = params.dateTo;
      const report = await courseAttendanceSessionsApi.report(apiParams);
      return report as CourseReportItem[];
    },
    enabled: !!user && !!profile && !!params?.courseId,
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useCourseAttendanceReport = (params?: {
  courseId?: string;
  courseStudentId?: string;
  dateFrom?: string;
  dateTo?: string;
}) => {
  const { user, profile } = useAuth();

  return useQuery({
    queryKey: ['course-attendance-report', params],
    queryFn: async () => {
      if (!user || !profile) return [];
      const apiParams: any = {};
      if (params?.courseId) apiParams.course_id = params.courseId;
      if (params?.courseStudentId) apiParams.course_student_id = params.courseStudentId;
      if (params?.dateFrom) apiParams.date_from = params.dateFrom;
      if (params?.dateTo) apiParams.date_to = params.dateTo;
      const report = await courseAttendanceSessionsApi.report(apiParams);
      return report;
    },
    enabled: !!user && !!profile && !!params?.courseId,
  });
};
