// Callers: domain courseStudent, mappers, forms, CourseDashboard. Existing API type file.
// User: "Implement the plan as specified... Don't stop until you have completed all the to-dos."
export type CourseCompletionStatus =
  | 'enrolled'
  | 'completed'
  | 'dropped'
  | 'failed'
  | 'active'
  | 'inactive'
  | 'applicant';
export type CourseFeeStatus = 'waived' | 'partial' | 'pending' | 'paid' | 'installments';

export interface CourseStudent {
  id: string;
  organization_id: string;
  school_id: string;
  course_id: string;
  main_student_id?: string | null;
  admission_no: string;
  registration_date: string;
  completion_status: CourseCompletionStatus;
  completion_date?: string | null;
  grade?: string | null;
  certificate_issued: boolean;
  certificate_issued_date?: string | null;
  fee_status?: CourseFeeStatus | null;
  fee_paid: boolean;
  fee_paid_date?: string | null;
  fee_amount?: number | null;
  full_name: string;
  tazkira_number?: string | null;
  phone?: string | null;
  notes?: string | null;
  father_name?: string | null;
  grandfather_name?: string | null;
  mother_name?: string | null;
  gender?: string | null;
  birth_year?: number | null;
  birth_date?: string | null;
  age?: number | null;
  orig_province?: string | null;
  orig_district?: string | null;
  orig_village?: string | null;
  curr_province?: string | null;
  curr_district?: string | null;
  curr_village?: string | null;
  nationality?: string | null;
  preferred_language?: string | null;
  guardian_name?: string | null;
  guardian_relation?: string | null;
  guardian_phone?: string | null;
  home_address?: string | null;
  picture_path?: string | null;
  is_orphan?: boolean | null;
  disability_status?: string | null;
  residency_type_id?: string | null;
  residency_type?: {
    id: string;
    name: string;
  } | null;
  /** Eloquent relation key when serialized without an API resource */
  residencyType?: {
    id: string;
    name: string;
  } | null;
  room_id?: string | null;
  room?: {
    id: string;
    room_number?: string | null;
    building_id?: string | null;
    school_id?: string | null;
  } | null;
  created_at: string;
  updated_at: string;
}

export interface CourseStudentInsert {
  organization_id: string;
  course_id: string;
  admission_no?: string | null;
  registration_date: string;
  completion_status?: CourseCompletionStatus;
  fee_status?: CourseFeeStatus | null;
  fee_paid?: boolean;
  fee_amount?: number | null;
  full_name: string;
  tazkira_number?: string | null;
  phone?: string | null;
  notes?: string | null;
  father_name?: string | null;
  grandfather_name?: string | null;
  mother_name?: string | null;
  gender?: string | null;
  birth_year?: number | null;
  birth_date?: string | null;
  age?: number | null;
  orig_province?: string | null;
  orig_district?: string | null;
  orig_village?: string | null;
  curr_province?: string | null;
  curr_district?: string | null;
  curr_village?: string | null;
  nationality?: string | null;
  preferred_language?: string | null;
  guardian_name?: string | null;
  guardian_relation?: string | null;
  guardian_phone?: string | null;
  home_address?: string | null;
  is_orphan?: boolean;
  disability_status?: string | null;
  residency_type_id?: string | null;
  room_id?: string | null;
}

export interface CourseStudentUpdate extends Partial<CourseStudentInsert> {
  completion_status?: CourseCompletionStatus;
  completion_date?: string | null;
  grade?: string | null;
  certificate_issued?: boolean;
  certificate_issued_date?: string | null;
  fee_paid_date?: string | null;
}

export interface CourseStudentDocument {
  id: string;
  course_student_id: string;
  organization_id: string;
  school_id: string | null;
  document_type: string;
  file_name: string;
  file_path: string;
  file_size: number | null;
  mime_type: string | null;
  description: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
  uploaded_by_profile?: {
    id: string;
    full_name: string | null;
    email: string | null;
  } | null;
}
