import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useAuth } from './useAuth';

import { staffAttendanceApi } from '@/lib/api/client';
import { showToast } from '@/lib/toast';

export type StaffAttendanceStatus = 'present' | 'absent' | 'late' | 'leave';

export interface StaffAttendanceSession {
  id: string;
  session_date: string;
  method: 'manual' | 'barcode';
  status: 'open' | 'closed';
  remarks: string | null;
  records_count?: number;
}

export interface StaffAttendanceRosterRow {
  id: string;
  full_name: string;
  father_name: string | null;
  employee_id: string | null;
  staff_code: string | null;
  card_number: string | null;
  position: string | null;
  status: StaffAttendanceStatus | null;
  entry_method: 'manual' | 'barcode' | null;
  note: string | null;
}

export const useStaffAttendanceSessions = () => {
  const { user, profile } = useAuth();

  return useQuery<StaffAttendanceSession[]>({
    queryKey: ['staff-attendance-sessions', profile?.organization_id, profile?.default_school_id ?? null],
    queryFn: async () => {
      const response = await staffAttendanceApi.list();
      return Array.isArray(response) ? response as StaffAttendanceSession[] : [];
    },
    enabled: !!user && !!profile?.organization_id && !!profile?.default_school_id,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useStaffAttendanceRoster = (sessionId: string | null) => {
  const { user, profile } = useAuth();

  return useQuery<StaffAttendanceRosterRow[]>({
    queryKey: ['staff-attendance-roster', sessionId, profile?.organization_id, profile?.default_school_id ?? null],
    queryFn: async () => {
      if (!sessionId) return [];
      const response = await staffAttendanceApi.roster(sessionId);
      return Array.isArray(response) ? response as StaffAttendanceRosterRow[] : [];
    },
    enabled: !!user && !!sessionId,
    staleTime: 30 * 1000,
    refetchOnWindowFocus: false,
  });
};

export const useCreateStaffAttendanceSession = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: staffAttendanceApi.create,
    onSuccess: async () => {
      showToast.success('staff.attendance.saved');
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'staff.attendance.sessionRequired'),
  });
};

export const useMarkStaffAttendance = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, records }: { id: string; records: Array<{ staff_id: string; status: StaffAttendanceStatus; note?: string | null }> }) =>
      staffAttendanceApi.mark(id, records),
    onSuccess: async () => {
      showToast.success('staff.attendance.saved');
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-roster'] });
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message),
  });
};

export const useScanStaffAttendance = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, code }: { id: string; code: string }) => staffAttendanceApi.scan(id, code, 'present'),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-roster'] });
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message || 'staff.attendance.cardNotFound'),
  });
};

export const useCloseStaffAttendanceSession = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => staffAttendanceApi.close(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message),
  });
};

export const useDeleteStaffAttendanceSession = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => staffAttendanceApi.delete(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['staff-attendance-sessions'] });
      await queryClient.refetchQueries({ queryKey: ['staff-attendance-sessions'] });
    },
    onError: (error: Error) => showToast.error(error.message),
  });
};
