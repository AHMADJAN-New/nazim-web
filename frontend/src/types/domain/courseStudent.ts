import type { CourseCompletionStatus, CourseFeeStatus } from '@/types/api/courseStudent';

export type { CourseFeeStatus };

export interface CourseStudent {
  id: string;
  organizationId: string;
  schoolId: string;
  courseId: string;
  mainStudentId?: string | null;
  admissionNo: string;
  registrationDate: string;
  completionStatus: CourseCompletionStatus;
  completionDate?: string | null;
  grade?: string | null;
  certificateIssued: boolean;
  certificateIssuedDate?: string | null;
  feeStatus?: CourseFeeStatus | null;
  feePaid: boolean;
  feePaidDate?: string | null;
  feeAmount?: number | null;
  tazkiraNumber?: string | null;
  phone?: string | null;
  notes?: string | null;
  fullName: string;
  fatherName?: string | null;
  grandfatherName?: string | null;
  motherName?: string | null;
  gender?: string | null;
  birthYear?: number | null;
  birthDate?: string | null;
  age?: number | null;
  origProvince?: string | null;
  origDistrict?: string | null;
  origVillage?: string | null;
  currProvince?: string | null;
  currDistrict?: string | null;
  currVillage?: string | null;
  nationality?: string | null;
  preferredLanguage?: string | null;
  guardianName?: string | null;
  guardianRelation?: string | null;
  guardianPhone?: string | null;
  homeAddress?: string | null;
  picturePath?: string | null;
  isOrphan?: boolean | null;
  disabilityStatus?: string | null;
  residencyTypeId?: string | null;
  residencyTypeName?: string | null;
  // Callers: CourseStudentFormDialog, CourseDashboard, mappers. Existing domain type.
  // User: "Implement the plan as specified... Don't stop until you have completed all the to-dos."
  roomId?: string | null;
  roomNumber?: string | null;
  createdAt: string;
  updatedAt: string;
}
