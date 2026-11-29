import { z } from 'zod';

export function createCourseAttendanceSessionSchema(labels: {
  coursesRequired: string;
  dateRequired: string;
}) {
  return z.object({
    course_ids: z.array(z.string().uuid()).min(1, labels.coursesRequired),
    session_date: z.string().min(1, labels.dateRequired),
    session_title: z.string().max(255).optional().or(z.literal('')),
    method: z.enum(['manual', 'barcode', 'mixed']),
    remarks: z.string().optional().or(z.literal('')),
    attendance_group_id: z.string().optional().or(z.literal('')),
  });
}

export type CourseAttendanceSessionFormData = z.infer<ReturnType<typeof createCourseAttendanceSessionSchema>>;
