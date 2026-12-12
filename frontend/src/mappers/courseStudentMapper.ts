import type * as Api from '@/types/api/courseStudent';
import type { CourseFeeStatus, CourseStudent } from '@/types/domain/courseStudent';

/** Coerce value to string or null for API string columns (avoids sending numbers as strings). */
function toStr(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return String(value);
  const s = typeof value === 'string' ? value.trim() : String(value);
  return s === '' ? null : s;
}

/** Coerce value to integer or null for API integer columns (birth_year, age). */
function toInt(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);
  if (typeof value === 'string') {
    const n = parseInt(value, 10);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

/** Coerce value to number or null for fee_amount. */
function toNum(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const n = parseFloat(value);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

function resolveFeeStatus(student: Api.CourseStudent): CourseFeeStatus {
  if (student.fee_status) return student.fee_status;
  return student.fee_paid ? 'paid' : 'pending';
}

export const mapCourseStudentApiToDomain = (student: Api.CourseStudent): CourseStudent => ({
  id: student.id,
  organizationId: student.organization_id,
  schoolId: student.school_id,
  courseId: student.course_id,
  mainStudentId: student.main_student_id ?? null,
  admissionNo: student.admission_no,
  registrationDate: student.registration_date,
  completionStatus: student.completion_status,
  completionDate: student.completion_date ?? null,
  grade: student.grade ?? null,
  certificateIssued: student.certificate_issued,
  certificateIssuedDate: student.certificate_issued_date ?? null,
  feeStatus: resolveFeeStatus(student),
  feePaid: student.fee_paid,
  feePaidDate: student.fee_paid_date ?? null,
  feeAmount: student.fee_amount ?? null,
  tazkiraNumber: student.tazkira_number ?? null,
  phone: student.phone ?? null,
  notes: student.notes ?? null,
  fullName: student.full_name,
  fatherName: student.father_name ?? null,
  grandfatherName: student.grandfather_name ?? null,
  motherName: student.mother_name ?? null,
  gender: student.gender ?? null,
  birthYear: student.birth_year ?? null,
  birthDate: student.birth_date ?? null,
  age: student.age ?? null,
  origProvince: student.orig_province ?? null,
  origDistrict: student.orig_district ?? null,
  origVillage: student.orig_village ?? null,
  currProvince: student.curr_province ?? null,
  currDistrict: student.curr_district ?? null,
  currVillage: student.curr_village ?? null,
  nationality: student.nationality ?? null,
  preferredLanguage: student.preferred_language ?? null,
  guardianName: student.guardian_name ?? null,
  guardianRelation: student.guardian_relation ?? null,
  guardianPhone: student.guardian_phone ?? null,
  homeAddress: student.home_address ?? null,
  picturePath: student.picture_path ?? null,
  isOrphan: student.is_orphan ?? null,
  disabilityStatus: student.disability_status ?? null,
  residencyTypeId: student.residency_type_id ?? null,
  residencyTypeName: student.residency_type?.name ?? student.residencyType?.name ?? null,
  // Callers: useCourseStudents. Existing mapper. User: implement plan (status/room/filters).
  roomId: student.room_id ?? null,
  roomNumber: student.room?.room_number ?? null,
  createdAt: student.created_at,
  updatedAt: student.updated_at,
});

export const mapCourseStudentDomainToInsert = (student: Partial<CourseStudent>): Api.CourseStudentInsert => {
  const feeStatus = student.feeStatus ?? (student.feePaid ? 'paid' : 'pending');

  return {
    organization_id: student.organizationId!,
    course_id: student.courseId!,
    admission_no: toStr(student.admissionNo) ?? undefined,
    registration_date: student.registrationDate!,
    completion_status: student.completionStatus ?? undefined,
    fee_status: feeStatus,
    fee_paid: feeStatus === 'paid',
    fee_amount: toNum(student.feeAmount),
    full_name: toStr(student.fullName) ?? '',
    tazkira_number: toStr(student.tazkiraNumber),
    phone: toStr(student.phone),
    notes: toStr(student.notes),
    father_name: toStr(student.fatherName),
    grandfather_name: toStr(student.grandfatherName),
    birth_year: toInt(student.birthYear),
    birth_date: student.birthDate || undefined,
    age: toInt(student.age),
    orig_province: toStr(student.origProvince),
    orig_district: toStr(student.origDistrict),
    orig_village: toStr(student.origVillage),
    curr_province: toStr(student.currProvince),
    curr_district: toStr(student.currDistrict),
    curr_village: toStr(student.currVillage),
    guardian_name: toStr(student.guardianName),
    guardian_relation: toStr(student.guardianRelation),
    guardian_phone: toStr(student.guardianPhone),
    home_address: toStr(student.homeAddress),
    is_orphan: student.isOrphan ?? undefined,
    disability_status: toStr(student.disabilityStatus),
    residency_type_id: student.residencyTypeId || undefined,
    room_id: student.roomId || undefined,
  };
};

export const mapCourseStudentDomainToUpdate = (
  student: Partial<CourseStudent>,
): Api.CourseStudentUpdate => {
  const update: Api.CourseStudentUpdate = {};

  if (student.courseId !== undefined) update.course_id = student.courseId;
  if (student.admissionNo !== undefined) update.admission_no = toStr(student.admissionNo) ?? undefined;
  if (student.registrationDate !== undefined) update.registration_date = student.registrationDate;
  if (student.completionStatus !== undefined) update.completion_status = student.completionStatus;
  if (student.completionDate !== undefined) update.completion_date = student.completionDate;
  if (student.grade !== undefined) update.grade = toStr(student.grade) ?? undefined;
  if (student.certificateIssued !== undefined) update.certificate_issued = student.certificateIssued;
  if (student.certificateIssuedDate !== undefined) {
    update.certificate_issued_date = student.certificateIssuedDate;
  }

  if (student.feeStatus !== undefined) {
    update.fee_status = student.feeStatus;
    update.fee_paid = student.feeStatus === 'paid';
  } else if (student.feePaid !== undefined) {
    update.fee_paid = student.feePaid;
    update.fee_status = student.feePaid ? 'paid' : 'pending';
  }
  if (student.feePaidDate !== undefined) update.fee_paid_date = student.feePaidDate;
  if (student.feeAmount !== undefined) update.fee_amount = toNum(student.feeAmount);

  if (student.fullName !== undefined) update.full_name = toStr(student.fullName) ?? undefined;
  if (student.tazkiraNumber !== undefined) update.tazkira_number = toStr(student.tazkiraNumber);
  if (student.phone !== undefined) update.phone = toStr(student.phone);
  if (student.notes !== undefined) update.notes = toStr(student.notes);
  if (student.fatherName !== undefined) update.father_name = toStr(student.fatherName);
  if (student.grandfatherName !== undefined) update.grandfather_name = toStr(student.grandfatherName);
  if (student.birthYear !== undefined) update.birth_year = toInt(student.birthYear);
  if (student.birthDate !== undefined) update.birth_date = student.birthDate || undefined;
  if (student.age !== undefined) update.age = toInt(student.age);
  if (student.origProvince !== undefined) update.orig_province = toStr(student.origProvince);
  if (student.origDistrict !== undefined) update.orig_district = toStr(student.origDistrict);
  if (student.origVillage !== undefined) update.orig_village = toStr(student.origVillage);
  if (student.currProvince !== undefined) update.curr_province = toStr(student.currProvince);
  if (student.currDistrict !== undefined) update.curr_district = toStr(student.currDistrict);
  if (student.currVillage !== undefined) update.curr_village = toStr(student.currVillage);
  if (student.guardianName !== undefined) update.guardian_name = toStr(student.guardianName);
  if (student.guardianRelation !== undefined) update.guardian_relation = toStr(student.guardianRelation);
  if (student.guardianPhone !== undefined) update.guardian_phone = toStr(student.guardianPhone);
  if (student.homeAddress !== undefined) update.home_address = toStr(student.homeAddress);
  if (student.isOrphan !== undefined) update.is_orphan = student.isOrphan ?? undefined;
  if (student.disabilityStatus !== undefined) update.disability_status = toStr(student.disabilityStatus);
  if (student.residencyTypeId !== undefined) {
    update.residency_type_id = student.residencyTypeId || null;
  }
  if (student.roomId !== undefined) {
    update.room_id = student.roomId || null;
  }

  return update;
};
