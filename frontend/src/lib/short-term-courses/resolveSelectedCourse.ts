import type { ShortTermCourse } from '@/types/domain/shortTermCourse';

/**
 * Resolve the course for enrollment from the dialog Select value.
 * Never prefer a stale page `course` prop over `selectedCourseId`.
 */
export function resolveSelectedCourse(
  selectedCourseId: string | undefined | null,
  courses: ShortTermCourse[] | undefined | null,
  courseProp?: ShortTermCourse | null,
): ShortTermCourse | undefined {
  if (!selectedCourseId) return undefined;

  const fromList = courses?.find((c) => c.id === selectedCourseId);
  if (fromList) return fromList;

  if (courseProp?.id === selectedCourseId) return courseProp;

  return undefined;
}
