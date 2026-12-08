import { describe, expect, it } from 'vitest';

import { resolveSelectedCourse } from '@/lib/short-term-courses/resolveSelectedCourse';
import type { ShortTermCourse } from '@/types/domain/shortTermCourse';

const course = (id: string, name: string): ShortTermCourse =>
  ({
    id,
    name,
    status: 'open',
  }) as ShortTermCourse;

describe('resolveSelectedCourse', () => {
  const irshad = course('course-irshad', 'Irshad-us-Sarf');
  const nahw = course('course-nahw', 'Nahw');
  const courses = [irshad, nahw];

  it('uses selectedCourseId even when a different course prop is provided', () => {
    expect(resolveSelectedCourse('course-nahw', courses, irshad)?.id).toBe('course-nahw');
  });

  it('does not fall back to the course prop when ids differ', () => {
    expect(resolveSelectedCourse('course-nahw', [], irshad)).toBeUndefined();
  });

  it('returns undefined when nothing is selected', () => {
    expect(resolveSelectedCourse('', courses, irshad)).toBeUndefined();
    expect(resolveSelectedCourse(undefined, courses, irshad)).toBeUndefined();
  });

  it('falls back to course prop only when it matches selectedCourseId', () => {
    expect(resolveSelectedCourse('course-irshad', [], irshad)?.id).toBe('course-irshad');
  });
});
