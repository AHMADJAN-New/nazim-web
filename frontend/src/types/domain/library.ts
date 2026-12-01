export interface LibraryCategory {
  id: string;
  organization_id: string;
  name: string;
  code?: string | null;
  description?: string | null;
  is_active: boolean;
  display_order: number;
  created_at?: string;
  updated_at?: string;
  deleted_at?: string | null;
}

export interface LibraryBook {
  id: string;
  organization_id: string;
  currency_id?: string | null;
  finance_account_id?: string | null;
  title: string;
  author?: string | null;
  isbn?: string | null;
  book_number?: string | null;
  /** Legacy string column and/or nested `category` object from API when relation is loaded */
  category?: string | { id?: string; name?: string; code?: string | null } | null;
  category_id?: string | null;
  volume?: string | null;
  description?: string | null;
  price: number;
  default_loan_days: number;
  total_copies?: number;
  available_copies?: number;
  copies?: LibraryCopy[];
  categoryRelation?: LibraryCategory | null; // Relationship to LibraryCategory
  currency?: { id: string; code: string; name: string; symbol: string | null } | null;
  finance_account?: { 
    id: string; 
    name: string; 
    code: string | null;
    currency_id: string | null;
    currency?: { id: string; code: string; name: string; symbol: string | null } | null;
  } | null;
  deleted_at?: string | null; // Soft delete timestamp
}

export interface LibraryCopy {
  id: string;
  book_id: string;
  copy_code?: string | null;
  status: string;
  acquired_at?: string | null;
}

export type LibraryBorrowerType = 'student' | 'staff' | 'course_student';

export interface LibraryDistributionGroup {
  id: string;
  organization_id: string;
  school_id?: string | null;
  borrower_type: LibraryBorrowerType;
  student_id?: string | null;
  staff_id?: string | null;
  course_student_id?: string | null;
  loan_date: string;
  due_date?: string | null;
  deposit_total: number | string;
  currency_id?: string | null;
  currency?: { id: string; code: string; name: string; symbol: string | null } | null;
  notes?: string | null;
}

export interface LibraryLoan {
  id: string;
  organization_id: string;
  book_id: string;
  book_copy_id: string;
  distribution_group_id?: string | null;
  student_id?: string | null;
  staff_id?: string | null;
  course_student_id?: string | null;
  serial_number?: string | null;
  assigned_by?: string | null;
  loan_date: string;
  due_date?: string | null;
  returned_at?: string | null;
  deposit_amount: number;
  fee_retained: number;
  refunded: boolean;
  notes?: string | null;
  book?: LibraryBook;
  copy?: LibraryCopy;
  distribution_group?: LibraryDistributionGroup | null;
  student?: {
    id: string;
    full_name?: string | null;
    father_name?: string | null;
    admission_no?: string | null;
  } | null;
  staff?: {
    id: string;
    first_name?: string | null;
    father_name?: string | null;
  } | null;
  course_student?: {
    id: string;
    full_name?: string | null;
    father_name?: string | null;
    admission_no?: string | null;
  } | null;
}
