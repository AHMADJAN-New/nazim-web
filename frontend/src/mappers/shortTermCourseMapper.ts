import type * as Api from '@/types/api/shortTermCourse';
import type { ShortTermCourse } from '@/types/domain/shortTermCourse';

function toDateOnly(value: string | null | undefined): string | null {
  if (!value) return null;
  const head = value.trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(head) ? head : null;
}

function finiteOrNull(value: number | null | undefined): number | null {
  if (value === undefined || value === null || Number.isNaN(value)) return null;
  return value;
}

export const mapShortTermCourseApiToDomain = (course: Api.ShortTermCourse): ShortTermCourse => ({
  id: course.id,
  organizationId: course.organization_id,
  schoolId: course.school_id,
  name: course.name,
  nameEn: course.name_en ?? null,
  nameAr: course.name_ar ?? null,
  namePs: course.name_ps ?? null,
  nameFa: course.name_fa ?? null,
  description: course.description ?? null,
  startDate: toDateOnly(course.start_date),
  endDate: toDateOnly(course.end_date),
  durationDays: course.duration_days ?? null,
  maxStudents: course.max_students ?? null,
  status: course.status,
  feeAmount: course.fee_amount ?? null,
  instructorName: course.instructor_name ?? null,
  location: course.location ?? null,
  createdBy: course.created_by ?? null,
  closedAt: course.closed_at ?? null,
  closedBy: course.closed_by ?? null,
  createdAt: course.created_at,
  updatedAt: course.updated_at,
});

export const mapShortTermCourseDomainToInsert = (course: Partial<ShortTermCourse>): Api.ShortTermCourseInsert => ({
  organization_id: course.organizationId!,
  name: course.name!,
  name_en: course.nameEn ?? null,
  name_ar: course.nameAr ?? null,
  name_ps: course.namePs ?? null,
  name_fa: course.nameFa ?? null,
  description: course.description ?? null,
  start_date: toDateOnly(course.startDate),
  end_date: toDateOnly(course.endDate),
  duration_days: finiteOrNull(course.durationDays),
  max_students: finiteOrNull(course.maxStudents),
  status: course.status,
  fee_amount: finiteOrNull(course.feeAmount),
  instructor_name: course.instructorName ?? null,
  location: course.location ?? null,
});

export const mapShortTermCourseDomainToUpdate = (
  course: Partial<ShortTermCourse>,
): Api.ShortTermCourseUpdate => ({
  name: course.name,
  name_en: course.nameEn,
  name_ar: course.nameAr,
  name_ps: course.namePs,
  name_fa: course.nameFa,
  description: course.description,
  start_date: toDateOnly(course.startDate ?? null),
  end_date: toDateOnly(course.endDate ?? null),
  duration_days: finiteOrNull(course.durationDays),
  max_students: finiteOrNull(course.maxStudents),
  status: course.status,
  fee_amount: finiteOrNull(course.feeAmount),
  instructor_name: course.instructorName,
  location: course.location,
});
