import { zodResolver } from '@hookform/resolvers/zod';
import { format } from 'date-fns';
import { Plus, Search, BookCheck, RefreshCw, Calendar, User, X, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState, useMemo } from 'react';
import { useForm, Controller, FormProvider, useFieldArray } from 'react-hook-form';
import * as z from 'zod';

import { FilterPanel } from '@/components/layout/FilterPanel';
import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CalendarFormField } from '@/components/ui/calendar-form-field';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Combobox } from '@/components/ui/combobox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { LoadingSpinner } from '@/components/ui/loading';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';
import { useCourseStudents } from '@/hooks/useCourseStudents';
import { useCurrencies } from '@/hooks/useCurrencies';
import { useLanguage } from '@/hooks/useLanguage';
import {
    useLibraryLoans,
    useLibraryBooks,
    useCreateLibraryDistribution,
    useUpdateLibraryDistribution,
    useUpdateLibraryLoan,
    useReturnLibraryLoan,
    useDeleteLibraryLoan,
} from '@/hooks/useLibrary';
import { useLibraryCategories } from '@/hooks/useLibraryCategories';
import { useHasPermission } from '@/hooks/usePermissions';
import { useProfile } from '@/hooks/useProfiles';
import { useStaff } from '@/hooks/useStaff';
import { useStudentAdmissions } from '@/hooks/useStudentAdmissions';
import type { TranslationKey } from '@/lib/translations/keys.generated';
import { showToast } from '@/lib/toast';
import { formatDate } from '@/lib/utils';
import type { CourseStudent } from '@/types/domain/courseStudent';
import type { LibraryBook, LibraryBorrowerType, LibraryCopy, LibraryLoan } from '@/types/domain/library';

const defaultLoanDate = format(new Date(), 'yyyy-MM-dd');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const bookLineSchema = z.object({
    loan_id: z.string().uuid().nullable(),
    book_id: z.string().uuid(),
    book_copy_id: z.string().uuid(),
    serial_number: z.string().max(100).optional().nullable(),
    deposit_amount: z.preprocess((value) => {
        const next = typeof value === 'number' ? value : Number(value);
        return Number.isFinite(next) ? next : 0;
    }, z.number().min(0)),
});

const loanSchema = z.object({
    borrower_type: z.enum(['student', 'staff', 'course_student']),
    student_id: z.string().nullable().optional(),
    staff_id: z.string().nullable().optional(),
    course_student_id: z.string().nullable().optional(),
    currency_id: z.string().uuid().nullable().optional(),
    loan_date: z.string().min(1, 'library.loanDate'),
    due_date: z.string().nullable().optional(),
    books: z.array(bookLineSchema),
}).superRefine((data, ctx) => {
    const idForType = data.borrower_type === 'student'
        ? data.student_id
        : data.borrower_type === 'staff'
            ? data.staff_id
            : data.course_student_id;
    const field = data.borrower_type === 'student'
        ? 'student_id'
        : data.borrower_type === 'staff'
            ? 'staff_id'
            : 'course_student_id';
    if (!idForType || !z.string().uuid().safeParse(idForType).success) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'library.borrowerRequired',
            path: [field],
        });
    }
});

type LoanFormData = z.infer<typeof loanSchema>;

type DistributionGroupRow = {
    key: string;
    borrowerType: LibraryBorrowerType;
    borrowerName: string;
    loanDate: string;
    dueDate: string | null;
    overdue: boolean;
    loans: LibraryLoan[];
    guaranteeSum: number;
};

function groupKeyOf(loan: LibraryLoan): string {
    if (loan.distribution_group_id) {
        return loan.distribution_group_id;
    }
    const date = (loan.loan_date || '').slice(0, 10);
    return `legacy:${loan.student_id ?? ''}:${loan.staff_id ?? ''}:${loan.course_student_id ?? ''}:${date}`;
}

function borrowerTypeOf(loan: LibraryLoan): LibraryBorrowerType {
    if (loan.course_student_id || loan.distribution_group?.borrower_type === 'course_student') {
        return 'course_student';
    }
    if (loan.student_id) {
        return 'student';
    }
    if (loan.staff_id || loan.distribution_group?.borrower_type === 'staff') {
        return 'staff';
    }
    return loan.distribution_group?.borrower_type ?? 'student';
}

function bookPrice(book?: LibraryBook | null): number {
    if (!book || book.price === null || book.price === undefined) return 0;
    const price = typeof book.price === 'string' ? parseFloat(book.price) : book.price;
    return Number.isFinite(price) ? price : 0;
}

function formatAmount(value: number, currencyCode?: string | null): string {
    const amount = Number.isFinite(value) ? value.toFixed(2) : '0.00';
    return currencyCode ? `${amount} ${currencyCode}` : amount;
}

function currencyCodeOf(loans: LibraryLoan[]): string | null {
    return loans[0]?.distribution_group?.currency?.code ?? null;
}

function bookCategoryName(book?: LibraryBook | null): string | null {
    if (!book?.category) return null;
    if (typeof book.category === 'string') return book.category;
    return book.category.name ?? null;
}

function BookChips({ loans, unknownLabel }: { loans: LibraryLoan[]; unknownLabel: string }) {
    return (
        <div className="flex flex-wrap gap-1.5">
            {loans.map((loan) => {
                const marker = loan.serial_number || loan.copy?.copy_code;
                return (
                    <span
                        key={loan.id}
                        className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-md border bg-muted/40 px-2 py-1 text-sm"
                    >
                        <span className="truncate">
                            {loan.book?.title || unknownLabel}
                        </span>
                        {marker && (
                            <span className="shrink-0 text-xs text-muted-foreground">
                                {marker}
                            </span>
                        )}
                    </span>
                );
            })}
        </div>
    );
}

function borrowerExtra(loan?: LibraryLoan): { fatherName: string | null; admissionNo: string | null } {
    if (!loan) return { fatherName: null, admissionNo: null };
    const type = borrowerTypeOf(loan);
    if (type === 'course_student') {
        return {
            fatherName: loan.course_student?.father_name ?? null,
            admissionNo: loan.course_student?.admission_no ?? null,
        };
    }
    if (type === 'student') {
        return {
            fatherName: loan.student?.father_name ?? null,
            admissionNo: loan.student?.admission_no ?? null,
        };
    }
    return { fatherName: loan.staff?.father_name ?? null, admissionNo: null };
}

function toDateInput(value?: string | null): string | null {
    return value ? value.slice(0, 10) : null;
}

function nextAvailableCopy(book: LibraryBook | undefined, usedCopyIds: Set<string>): LibraryCopy | null {
    if (!book || !Array.isArray(book.copies)) return null;
    return book.copies.find((copy) => {
        const status = (copy.status || '').toLowerCase();
        return status === 'available' && !!copy.id && UUID_RE.test(copy.id) && !usedCopyIds.has(copy.id);
    }) ?? null;
}

function emptyForm(): LoanFormData {
    return {
        borrower_type: 'student',
        student_id: null,
        staff_id: null,
        course_student_id: null,
        currency_id: null,
        loan_date: defaultLoanDate,
        due_date: null,
        books: [],
    };
}

export default function LibraryDistribution() {
    const { t } = useLanguage();
    const hasCreatePermission = useHasPermission('library_loans.create');
    const hasUpdatePermission = useHasPermission('library_loans.update');

    const [isLoanDialogOpen, setIsLoanDialogOpen] = useState(false);
    const [isReturnDialogOpen, setIsReturnDialogOpen] = useState(false);
    const [isDeleteLoanDialogOpen, setIsDeleteLoanDialogOpen] = useState(false);
    const [selectedLoan, setSelectedLoan] = useState<LibraryLoan | null>(null);
    const [loanToDelete, setLoanToDelete] = useState<LibraryLoan | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [borrowerFilter, setBorrowerFilter] = useState<string>('all');
    const [categoryFilter, setCategoryFilter] = useState<string>('');
    const [isEditing, setIsEditing] = useState(false);
    const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
    const [draftBookId, setDraftBookId] = useState('');
    const [draftSerial, setDraftSerial] = useState('');
    const [lineMeta, setLineMeta] = useState<Record<string, { title: string; copyCode: string }>>({});
    const [detailGroupKey, setDetailGroupKey] = useState<string | null>(null);

    const { data: profile } = useProfile();
    const { data: currencies } = useCurrencies({ isActive: true });
    const { data: openLoans, isLoading: loansLoading } = useLibraryLoans(true);
    const { data: books } = useLibraryBooks();
    const { data: categories } = useLibraryCategories();
    const { data: studentAdmissions } = useStudentAdmissions(profile?.organization_id, false, {
        enrollment_status: 'active',
    });
    const students = useMemo(() => {
        if (!studentAdmissions || !Array.isArray(studentAdmissions)) return [];
        return studentAdmissions
            .map((admission) => admission.student)
            .filter((student): student is NonNullable<typeof student> => student !== null && student !== undefined);
    }, [studentAdmissions]);
    const { data: staff } = useStaff();
    const { data: courseStudentsData } = useCourseStudents(undefined, false, isLoanDialogOpen);
    const courseStudents = Array.isArray(courseStudentsData) ? courseStudentsData : [];

    const createDistribution = useCreateLibraryDistribution();
    const updateDistribution = useUpdateLibraryDistribution();
    const updateLoan = useUpdateLibraryLoan();
    const deleteLoan = useDeleteLibraryLoan();
    const returnLoan = useReturnLibraryLoan();

    const formMethods = useForm<LoanFormData>({
        resolver: zodResolver(loanSchema),
        defaultValues: emptyForm(),
    });

    const {
        handleSubmit,
        reset,
        control,
        watch,
        setValue,
        formState: { errors },
    } = formMethods;

    const { fields, append, remove } = useFieldArray({ control, name: 'books' });
    const borrowerType = watch('borrower_type');
    const watchedBooks = watch('books');
    const selectedCurrencyId = watch('currency_id');

    useEffect(() => {
        if (!isLoanDialogOpen || isEditing || selectedCurrencyId) return;
        const base = currencies?.find((currency) => currency.isBase) ?? currencies?.[0];
        if (base) {
            setValue('currency_id', base.id);
        }
    }, [currencies, isEditing, isLoanDialogOpen, selectedCurrencyId, setValue]);

    const errorText = (message?: string) => {
        if (!message) return null;
        if (message.startsWith('library.')) {
            return t(message as TranslationKey);
        }
        return message;
    };

    const usedCopyIds = useMemo(
        () => new Set((watchedBooks ?? []).map((line) => line.book_copy_id).filter(Boolean)),
        [watchedBooks],
    );

    const guaranteeSum = useMemo(
        () => (watchedBooks ?? []).reduce((sum, line) => sum + (Number(line.deposit_amount) || 0), 0),
        [watchedBooks],
    );

    const resolveBorrowerName = (loan: LibraryLoan): string => {
        const type = borrowerTypeOf(loan);
        if (type === 'course_student') {
            const listed = courseStudents.find((student) => student.id === loan.course_student_id);
            return loan.course_student?.full_name || listed?.fullName || t('library.unknownBorrower');
        }
        if (type === 'student') {
            const listed = students.find((student) => student.id === loan.student_id);
            return loan.student?.full_name || listed?.fullName || t('library.unknownBorrower');
        }
        const listedStaff = staff?.find((member) => member.id === loan.staff_id);
        const staffFromLoan = [loan.staff?.first_name, loan.staff?.father_name].filter(Boolean).join(' ').trim();
        return staffFromLoan || listedStaff?.fullName || t('library.unknownBorrower');
    };

    const borrowerTypeLabel = (type: LibraryBorrowerType) => {
        if (type === 'course_student') return t('library.borrowerTypeCourseStudent');
        if (type === 'staff') return t('library.borrowerTypeStaff');
        return t('library.borrowerTypeStudent');
    };

    const bookOptions = useMemo(() => {
        if (!Array.isArray(books)) return [];
        return books.flatMap((book) => {
            if (categoryFilter && book.category_id !== categoryFilter) return [];
            const freeCopies = Array.isArray(book.copies)
                ? book.copies.filter((copy) => {
                    const status = (copy.status || '').toLowerCase();
                    return status === 'available' && !!copy.id && UUID_RE.test(copy.id) && !usedCopyIds.has(copy.id);
                }).length
                : 0;
            if (freeCopies === 0) return [];
            const categoryName = Array.isArray(categories)
                ? categories.find((category) => category.id === book.category_id)?.name
                : (typeof book.category === 'object' ? book.category?.name : undefined);
            const author = book.author ? ` ${t('library.viewByAuthor', { author: book.author })}` : '';
            const categoryLabel = categoryName ? ` [${categoryName}]` : '';
            return [{
                value: book.id,
                label: `${book.title}${author}${categoryLabel} (${freeCopies})`,
            }];
        });
    }, [books, categories, categoryFilter, t, usedCopyIds]);

    const studentOptions = useMemo(() => {
        if (!Array.isArray(students)) return [];
        const seen = new Set<string>();
        return students.flatMap((student) => {
            if (!student.id || seen.has(student.id)) return [];
            seen.add(student.id);
            const admissionNumber = student.admissionNumber?.trim();
            const fatherName = student.fatherName?.trim();
            const details = [
                admissionNumber ? `${t('common.admissionNo')}: ${admissionNumber}` : null,
                fatherName ? `${t('common.fatherName')}: ${fatherName}` : null,
            ].filter((part): part is string => !!part);
            return [{
                value: student.id,
                label: student.fullName,
                description: details.length > 0 ? details.join(' · ') : undefined,
                filterKeywords: [admissionNumber, fatherName].filter(Boolean).join(' '),
            }];
        });
    }, [students, t]);

    const staffOptions = useMemo(() => {
        if (!Array.isArray(staff)) return [];
        return staff.map((member) => ({
            value: member.id,
            label: member.fullName || t('library.unknownBorrower'),
        }));
    }, [staff, t]);

    const courseStudentOptions = useMemo(() => {
        const seen = new Set<string>();
        return courseStudents.flatMap((student: CourseStudent) => {
            if (!student.id || seen.has(student.id)) return [];
            seen.add(student.id);
            const admissionNumber = student.admissionNo?.trim();
            const fatherName = student.fatherName?.trim();
            const details = [
                admissionNumber ? `${t('common.admissionNo')}: ${admissionNumber}` : null,
                fatherName ? `${t('common.fatherName')}: ${fatherName}` : null,
            ].filter((part): part is string => !!part);
            return [{
                value: student.id,
                label: student.fullName,
                description: details.length > 0 ? details.join(' · ') : undefined,
                filterKeywords: [admissionNumber, fatherName].filter(Boolean).join(' '),
            }];
        });
    }, [courseStudents, t]);

    const distributionGroups = useMemo(() => {
        if (!Array.isArray(openLoans)) return [];
        const seenIds = new Set<string>();
        let loans = openLoans.filter((loan) => {
            if (!loan.id || seenIds.has(loan.id)) return false;
            seenIds.add(loan.id);
            return true;
        });

        if (searchQuery) {
            const query = searchQuery.toLowerCase();
            const matchingKeys = new Set<string>();
            loans.forEach((loan) => {
                const matches =
                    loan.book?.title?.toLowerCase().includes(query) ||
                    loan.copy?.copy_code?.toLowerCase().includes(query) ||
                    loan.serial_number?.toLowerCase().includes(query) ||
                    resolveBorrowerName(loan).toLowerCase().includes(query);
                if (matches) matchingKeys.add(groupKeyOf(loan));
            });
            loans = loans.filter((loan) => matchingKeys.has(groupKeyOf(loan)));
        }

        if (borrowerFilter !== 'all') {
            loans = loans.filter((loan) => borrowerTypeOf(loan) === borrowerFilter);
        }

        if (categoryFilter) {
            const matchingKeys = new Set(
                loans.filter((loan) => loan.book?.category_id === categoryFilter).map(groupKeyOf),
            );
            loans = loans.filter((loan) => matchingKeys.has(groupKeyOf(loan)));
        }

        const grouped = new Map<string, LibraryLoan[]>();
        loans.forEach((loan) => {
            const key = groupKeyOf(loan);
            const current = grouped.get(key) ?? [];
            current.push(loan);
            grouped.set(key, current);
        });

        return Array.from(grouped.entries()).map(([key, groupLoans]): DistributionGroupRow => {
            const first = groupLoans[0];
            const dueDates = groupLoans
                .map((loan) => loan.due_date)
                .filter((value): value is string => !!value)
                .sort();
            return {
                key,
                borrowerType: borrowerTypeOf(first),
                borrowerName: resolveBorrowerName(first),
                loanDate: first.loan_date,
                dueDate: dueDates[0] ?? null,
                overdue: groupLoans.some((loan) => loan.due_date && new Date(loan.due_date) < new Date()),
                loans: groupLoans,
                guaranteeSum: groupLoans.reduce((sum, loan) => sum + (Number(loan.deposit_amount) || 0), 0),
            };
        }).sort((a, b) => a.borrowerName.localeCompare(b.borrowerName));
    }, [openLoans, searchQuery, borrowerFilter, categoryFilter, students, staff, courseStudents, t]);

    const detailGroup = useMemo(
        () => distributionGroups.find((group) => group.key === detailGroupKey) ?? null,
        [distributionGroups, detailGroupKey],
    );

    const borrowerFieldName = borrowerType === 'staff'
        ? 'staff_id'
        : borrowerType === 'course_student'
            ? 'course_student_id'
            : 'student_id';

    const borrowerOptions = borrowerType === 'staff'
        ? staffOptions
        : borrowerType === 'course_student'
            ? courseStudentOptions
            : studentOptions;

    const borrowerPlaceholder = borrowerType === 'staff'
        ? t('library.selectStaff')
        : borrowerType === 'course_student'
            ? t('library.selectCourseStudent')
            : t('library.selectStudent');

    const borrowerSearchPlaceholder = borrowerType === 'staff'
        ? t('library.searchStaff')
        : borrowerType === 'course_student'
            ? t('library.searchCourseStudents')
            : t('library.searchStudents');

    const borrowerEmptyText = borrowerType === 'staff'
        ? t('library.noStaffAvailable')
        : borrowerType === 'course_student'
            ? t('library.noCourseStudentsAvailable')
            : t('library.noStudentsAvailable');

    const handleCloseLoanDialog = () => {
        setIsLoanDialogOpen(false);
        setIsEditing(false);
        setEditingGroupId(null);
        setDraftBookId('');
        setDraftSerial('');
        setLineMeta({});
        reset(emptyForm());
    };

    const handleOpenLoanDialog = () => {
        setIsEditing(false);
        setEditingGroupId(null);
        setDraftBookId('');
        setDraftSerial('');
        setLineMeta({});
        reset(emptyForm());
        setIsLoanDialogOpen(true);
    };

    const handleEditGroup = (group: DistributionGroupRow) => {
        const source = Array.isArray(openLoans) ? openLoans : [];
        const loans = source.filter((loan) => groupKeyOf(loan) === group.key);
        const first = loans[0];
        if (!first) return;

        const meta: Record<string, { title: string; copyCode: string }> = {};
        const lines = loans.map((loan) => {
            meta[loan.book_copy_id] = {
                title: loan.book?.title || t('library.unknownBook'),
                copyCode: loan.copy?.copy_code || '',
            };
            return {
                loan_id: loan.id,
                book_id: loan.book_id,
                book_copy_id: loan.book_copy_id,
                serial_number: loan.serial_number ?? '',
                deposit_amount: Number(loan.deposit_amount) || 0,
            };
        });

        setIsEditing(true);
        setEditingGroupId(first.distribution_group_id ?? null);
        setLineMeta(meta);
        setDraftBookId('');
        setDraftSerial('');
        reset({
            borrower_type: borrowerTypeOf(first),
            student_id: first.student_id ?? null,
            staff_id: first.staff_id ?? null,
            course_student_id: first.course_student_id ?? null,
            currency_id: first.distribution_group?.currency_id ?? first.distribution_group?.currency?.id ?? null,
            loan_date: toDateInput(first.loan_date) || defaultLoanDate,
            due_date: toDateInput(first.due_date),
            books: lines,
        });
        setIsLoanDialogOpen(true);
    };

    const handleAddBook = () => {
        if (!draftBookId) {
            showToast.error('library.bookRequired');
            return;
        }
        const book = Array.isArray(books) ? books.find((item) => item.id === draftBookId) : undefined;
        const copy = nextAvailableCopy(book, usedCopyIds);
        if (!book || !copy) {
            showToast.error('library.noAvailableCopyForBook');
            return;
        }
        append({
            loan_id: null,
            book_id: book.id,
            book_copy_id: copy.id,
            serial_number: draftSerial.trim(),
            deposit_amount: bookPrice(book),
        });
        setLineMeta((current) => ({
            ...current,
            [copy.id]: {
                title: book.title || t('library.unknownBook'),
                copyCode: copy.copy_code || '',
            },
        }));
        setDraftBookId('');
        setDraftSerial('');
    };

    const onSubmitLoan = async (data: LoanFormData) => {
        const studentId = data.borrower_type === 'student' && data.student_id ? data.student_id : null;
        const staffId = data.borrower_type === 'staff' && data.staff_id ? data.staff_id : null;
        const courseStudentId = data.borrower_type === 'course_student' && data.course_student_id
            ? data.course_student_id
            : null;

        if (data.books.length === 0 && !editingGroupId) {
            formMethods.setError('books', { type: 'manual', message: 'library.bookLinesEmpty' });
            return;
        }

        const payload = {
            borrower_type: data.borrower_type,
            student_id: studentId,
            staff_id: staffId,
            course_student_id: courseStudentId,
            currency_id: data.currency_id || null,
            loan_date: data.loan_date,
            due_date: data.due_date || null,
            books: data.books.map((line) => ({
                id: line.loan_id || undefined,
                book_id: line.book_id,
                book_copy_id: line.book_copy_id,
                serial_number: line.serial_number?.trim() || null,
                deposit_amount: Number(line.deposit_amount) || 0,
            })),
        };

        try {
            if (editingGroupId) {
                await updateDistribution.mutateAsync({ id: editingGroupId, ...payload });
            } else if (isEditing) {
                for (const line of payload.books.filter((line) => line.id)) {
                    await updateLoan.mutateAsync({
                        id: line.id as string,
                        student_id: studentId,
                        staff_id: staffId,
                        course_student_id: courseStudentId,
                        serial_number: line.serial_number,
                        loan_date: payload.loan_date,
                        due_date: payload.due_date,
                        deposit_amount: line.deposit_amount,
                    });
                }
                const freshBooks = payload.books
                    .filter((line) => !line.id)
                    .map(({ id: _id, ...line }) => line);
                if (freshBooks.length > 0) {
                    await createDistribution.mutateAsync({ ...payload, books: freshBooks });
                }
            } else {
                const freshBooks = payload.books.map(({ id: _id, ...line }) => line);
                await createDistribution.mutateAsync({ ...payload, books: freshBooks });
            }
            handleCloseLoanDialog();
        } catch (error) {
            if (import.meta.env.DEV) {
                console.error('Failed to save library distribution:', error);
            }
        }
    };

    const handleConfirmDeleteLoan = () => {
        if (!loanToDelete) return;
        deleteLoan.mutate(loanToDelete.id, {
            onSuccess: () => {
                setIsDeleteLoanDialogOpen(false);
                setLoanToDelete(null);
            },
        });
    };

    const handleConfirmReturn = () => {
        if (!selectedLoan?.id || !UUID_RE.test(selectedLoan.id)) {
            showToast.error('library.invalidRecord');
            return;
        }
        returnLoan.mutate({ id: selectedLoan.id }, {
            onSuccess: () => {
                setIsReturnDialogOpen(false);
                setSelectedLoan(null);
            },
        });
    };

    const hasActiveFilters = borrowerFilter !== 'all' || !!searchQuery || !!categoryFilter;
    const categoryOptions = useMemo(() => {
        if (!Array.isArray(categories)) return [];
        return [
            { value: '', label: t('library.allCategories') },
            ...categories.map((category) => ({
                value: category.id,
                label: category.name,
            })),
        ];
    }, [categories, t]);

    const selectedCurrency = currencies?.find((currency) => currency.id === selectedCurrencyId) ?? null;
    const booksError = errors.books && 'message' in errors.books
        ? errors.books.message
        : errors.books?.root?.message;
    const borrowerError = errors.student_id?.message || errors.staff_id?.message || errors.course_student_id?.message;
    const isSaving = createDistribution.isPending || updateDistribution.isPending || updateLoan.isPending;

    if (loansLoading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <LoadingSpinner />
            </div>
        );
    }

    return (
        <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl overflow-x-hidden">
            <PageHeader
                title={t('library.distribution')}
                description={t('library.manageLoans')}
                icon={<BookCheck className="h-5 w-5" />}
                primaryAction={
                    hasCreatePermission
                        ? {
                            label: t('library.assignBook'),
                            onClick: handleOpenLoanDialog,
                            icon: <Plus className="h-4 w-4" />,
                        }
                        : undefined
                }
            />

            <Card>
                <CardHeader>
                    <CardTitle>{t('library.activeLoans')}</CardTitle>
                    <CardDescription>
                        {t('library.activeLoansCount', {
                            count: Array.isArray(openLoans) ? openLoans.length : 0,
                        })}
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    <div className="space-y-4">
                        <FilterPanel title={t('library.filters')}>
                            <div className="flex flex-col md:flex-row gap-4 items-end">
                                <div className="relative flex-1 max-w-md w-full">
                                    <Label htmlFor="search" className="mb-2 block">
                                        {t('common.search')}
                                    </Label>
                                    <div className="relative">
                                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                                        <Input
                                            id="search"
                                            placeholder={t('library.searchLoansPlaceholder')}
                                            value={searchQuery}
                                            onChange={(event) => setSearchQuery(event.target.value)}
                                            className="pl-10"
                                        />
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1 w-full">
                                    <div className="space-y-2">
                                        <Label htmlFor="category-filter">{t('library.category')}</Label>
                                        <Combobox
                                            options={categoryOptions}
                                            value={categoryFilter}
                                            onValueChange={setCategoryFilter}
                                            placeholder={t('library.allCategories')}
                                            searchPlaceholder={t('library.searchCategories')}
                                            emptyText={t('library.noCategoriesAvailable')}
                                            className="w-full"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="borrower-filter">{t('library.borrower')}</Label>
                                        <Select value={borrowerFilter} onValueChange={setBorrowerFilter}>
                                            <SelectTrigger id="borrower-filter" className="w-full">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="all">{t('library.allBorrowers')}</SelectItem>
                                                <SelectItem value="student">{t('library.studentsOnly')}</SelectItem>
                                                <SelectItem value="staff">{t('library.staffOnly')}</SelectItem>
                                                <SelectItem value="course_student">{t('library.courseStudentsOnly')}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>
                                {hasActiveFilters && (
                                    <div className="w-full md:w-auto">
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => {
                                                setBorrowerFilter('all');
                                                setCategoryFilter('');
                                                setSearchQuery('');
                                            }}
                                            className="w-full md:w-auto"
                                        >
                                            <X className="h-4 w-4 me-2" />
                                            {t('library.reset')}
                                        </Button>
                                    </div>
                                )}
                            </div>
                        </FilterPanel>

                        {distributionGroups.length === 0 ? (
                            <div className="rounded-md border px-4 py-8 text-center text-muted-foreground">
                                {hasActiveFilters
                                    ? t('library.noLoansMatchFilters')
                                    : t('library.noActiveLoans')}
                            </div>
                        ) : (
                            <>
                                <div className="space-y-3 md:hidden">
                                    {distributionGroups.map((group) => (
                                        <div
                                            key={group.key}
                                            className="w-full cursor-pointer rounded-lg border p-3 text-start hover:bg-muted/50"
                                            onClick={() => setDetailGroupKey(group.key)}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="break-words font-medium">{group.borrowerName}</p>
                                                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                                        <Badge variant="secondary" className="text-xs">
                                                            {borrowerTypeLabel(group.borrowerType)}
                                                        </Badge>
                                                        <span className="text-xs text-muted-foreground">
                                                            {t('library.booksCount', { count: group.loans.length })}
                                                        </span>
                                                    </div>
                                                </div>
                                                {hasUpdatePermission && (
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="shrink-0"
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            handleEditGroup(group);
                                                        }}
                                                        aria-label={t('library.editLoan')}
                                                    >
                                                        <Pencil className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </div>
                                            <div className="mt-3">
                                                <BookChips loans={group.loans} unknownLabel={t('library.unknownBook')} />
                                            </div>
                                            <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
                                                <div className="min-w-0">
                                                    <p className="text-xs text-muted-foreground">{t('library.loanDate')}</p>
                                                    <p className="break-words">{group.loanDate ? formatDate(group.loanDate) : '—'}</p>
                                                </div>
                                                <div className="min-w-0">
                                                    <p className="text-xs text-muted-foreground">{t('library.dueDate')}</p>
                                                    <p className={`break-words ${group.overdue ? 'font-medium text-destructive' : ''}`}>
                                                        {group.dueDate ? formatDate(group.dueDate) : '—'}
                                                    </p>
                                                </div>
                                                <div className="col-span-2 flex items-center justify-between gap-2 border-t pt-2">
                                                    <span className="text-xs text-muted-foreground">{t('library.guaranteeSum')}</span>
                                                    <span className="font-medium tabular-nums">{formatAmount(group.guaranteeSum, currencyCodeOf(group.loans))}</span>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                <div className="hidden overflow-x-auto rounded-md border md:block">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>{t('library.borrower')}</TableHead>
                                        <TableHead>{t('library.booksInDistribution')}</TableHead>
                                        <TableHead>{t('library.loanDate')}</TableHead>
                                        <TableHead>{t('library.dueDate')}</TableHead>
                                        <TableHead>{t('library.guaranteeSum')}</TableHead>
                                        <TableHead className="text-end">{t('common.actions')}</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {distributionGroups.map((group) => (
                                            <TableRow
                                                key={group.key}
                                                className="cursor-pointer hover:bg-muted/50"
                                                onClick={() => setDetailGroupKey(group.key)}
                                            >
                                                <TableCell className="align-middle min-w-[180px]">
                                                    <div className="flex items-center gap-2">
                                                        <User className="h-4 w-4 text-muted-foreground shrink-0" />
                                                        <span className="font-medium">{group.borrowerName}</span>
                                                    </div>
                                                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                                        <Badge variant="secondary" className="text-xs">
                                                            {borrowerTypeLabel(group.borrowerType)}
                                                        </Badge>
                                                        <span className="text-xs text-muted-foreground">
                                                            {t('library.booksCount', { count: group.loans.length })}
                                                        </span>
                                                    </div>
                                                </TableCell>
                                                <TableCell className="align-middle max-w-md">
                                                    <BookChips loans={group.loans} unknownLabel={t('library.unknownBook')} />
                                                </TableCell>
                                                <TableCell className="align-middle whitespace-nowrap">
                                                    {group.loanDate ? formatDate(group.loanDate) : '—'}
                                                </TableCell>
                                                <TableCell className="align-middle whitespace-nowrap">
                                                    {group.dueDate ? (
                                                        <div className="flex items-center gap-2">
                                                            <Calendar className="h-4 w-4 text-muted-foreground" />
                                                            <span className={group.overdue ? 'text-destructive font-medium' : ''}>
                                                                {formatDate(group.dueDate)}
                                                            </span>
                                                            {group.overdue && (
                                                                <Badge variant="destructive" className="text-xs">
                                                                    {t('library.overdue')}
                                                                </Badge>
                                                            )}
                                                        </div>
                                                    ) : '—'}
                                                </TableCell>
                                                <TableCell className="align-middle font-medium tabular-nums">
                                                    {formatAmount(group.guaranteeSum, currencyCodeOf(group.loans))}
                                                </TableCell>
                                                <TableCell className="align-middle text-end">
                                                    {hasUpdatePermission && (
                                                        <Button
                                                            variant="ghost"
                                                            size="icon"
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                handleEditGroup(group);
                                                            }}
                                                            aria-label={t('library.editLoan')}
                                                        >
                                                            <Pencil className="h-4 w-4" />
                                                        </Button>
                                                    )}
                                                </TableCell>
                                            </TableRow>
                                    ))}
                                </TableBody>
                            </Table>
                                </div>
                            </>
                        )}
                    </div>
                </CardContent>
            </Card>

            <Dialog open={!!detailGroup} onOpenChange={(open) => { if (!open) setDetailGroupKey(null); }}>
                <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
                    {detailGroup && (() => {
                        const borrower = borrowerExtra(detailGroup.loans[0]);
                        return (
                        <>
                            <DialogHeader className="pe-8">
                                <p className="text-sm text-muted-foreground">{t('library.distributionDetails')}</p>
                                <DialogTitle className="break-words">{detailGroup.borrowerName}</DialogTitle>
                                <DialogDescription className="hidden sm:block">
                                    {t('library.distributionDetailsDescription')}
                                </DialogDescription>
                            </DialogHeader>
                            <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
                                <div className="col-span-2 rounded-md border p-3 lg:col-span-1">
                                    <p className="text-xs text-muted-foreground">{t('library.borrower')}</p>
                                    <p className="mt-1 break-words font-medium">{detailGroup.borrowerName}</p>
                                    <Badge variant="secondary" className="mt-2 text-xs">
                                        {borrowerTypeLabel(detailGroup.borrowerType)}
                                    </Badge>
                                    {borrower.fatherName && (
                                        <p className="mt-2 text-sm text-muted-foreground">
                                            {t('common.fatherName')}: {borrower.fatherName}
                                        </p>
                                    )}
                                    {borrower.admissionNo && (
                                        <p className="text-sm text-muted-foreground">
                                            {t('students.admissionNumber')}: {borrower.admissionNo}
                                        </p>
                                    )}
                                </div>
                                <div className="rounded-md border p-3">
                                    <p className="text-xs text-muted-foreground">{t('library.loanDate')}</p>
                                    <p className="mt-1 font-medium">
                                        {detailGroup.loanDate ? formatDate(detailGroup.loanDate) : '—'}
                                    </p>
                                </div>
                                <div className="rounded-md border p-3">
                                    <p className="text-xs text-muted-foreground">{t('library.dueDate')}</p>
                                    <p className={`mt-1 font-medium ${detailGroup.overdue ? 'text-destructive' : ''}`}>
                                        {detailGroup.dueDate ? formatDate(detailGroup.dueDate) : '—'}
                                    </p>
                                    {detailGroup.overdue && (
                                        <Badge variant="destructive" className="mt-2 text-xs">
                                            {t('library.overdue')}
                                        </Badge>
                                    )}
                                </div>
                                <div className="col-span-2 rounded-md border p-3 sm:col-span-1">
                                    <p className="text-xs text-muted-foreground">{t('library.guaranteeSum')}</p>
                                    <p className="mt-1 text-lg font-semibold tabular-nums">
                                        {formatAmount(detailGroup.guaranteeSum, currencyCodeOf(detailGroup.loans))}
                                    </p>
                                    <p className="mt-1 text-xs text-muted-foreground">
                                        {t('library.booksCount', { count: detailGroup.loans.length })}
                                    </p>
                                </div>
                            </div>
                            {detailGroup.loans[0]?.distribution_group?.notes && (
                                <p className="text-sm text-muted-foreground">
                                    {t('common.notes')}: {detailGroup.loans[0].distribution_group.notes}
                                </p>
                            )}
                            <div className="space-y-2 md:hidden">
                                {detailGroup.loans.map((loan) => (
                                    <div key={loan.id} className="space-y-2 rounded-md border p-3">
                                        <p className="break-words font-medium">{loan.book?.title || t('library.unknownBook')}</p>
                                        <p className="break-words text-xs text-muted-foreground">
                                            {[loan.book?.author, loan.book?.book_number, bookCategoryName(loan.book)]
                                                .filter(Boolean)
                                                .join(' · ') || '—'}
                                        </p>
                                        <div className="grid grid-cols-2 gap-2 text-sm">
                                            <div className="min-w-0">
                                                <p className="text-xs text-muted-foreground">{t('library.serialNumber')}</p>
                                                <p className="break-all">{loan.serial_number || '—'}</p>
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-xs text-muted-foreground">{t('library.copy')}</p>
                                                <p className="break-all">{loan.copy?.copy_code || '—'}</p>
                                            </div>
                                            <div className="col-span-2">
                                                <p className="text-xs text-muted-foreground">{t('library.guarantee')}</p>
                                                <p className="tabular-nums">{formatAmount(Number(loan.deposit_amount) || 0, loan.distribution_group?.currency?.code)}</p>
                                            </div>
                                        </div>
                                        {loan.notes && (
                                            <p className="break-words text-xs text-muted-foreground">
                                                {t('common.notes')}: {loan.notes}
                                            </p>
                                        )}
                                        {hasUpdatePermission && (
                                            <div className="flex items-center justify-end gap-1">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => {
                                                        setSelectedLoan(loan);
                                                        setIsReturnDialogOpen(true);
                                                    }}
                                                    aria-label={t('library.return')}
                                                >
                                                    <RefreshCw className="h-4 w-4" />
                                                    <span className="sr-only">{t('library.return')}</span>
                                                </Button>
                                                <Button
                                                    variant="ghost"
                                                    size="icon"
                                                    onClick={() => {
                                                        setLoanToDelete(loan);
                                                        setIsDeleteLoanDialogOpen(true);
                                                    }}
                                                    aria-label={t('library.deleteLoan')}
                                                >
                                                    <Trash2 className="h-4 w-4 text-destructive" />
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                            <div className="hidden overflow-x-auto rounded-md border md:block">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{t('library.book')}</TableHead>
                                            <TableHead>{t('library.serialNumber')}</TableHead>
                                            <TableHead>{t('library.copy')}</TableHead>
                                            <TableHead>{t('library.guarantee')}</TableHead>
                                            {hasUpdatePermission && (
                                                <TableHead className="text-end">{t('common.actions')}</TableHead>
                                            )}
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {detailGroup.loans.map((loan) => (
                                            <TableRow key={loan.id}>
                                                <TableCell className="min-w-[180px]">
                                                    <p className="font-medium">{loan.book?.title || t('library.unknownBook')}</p>
                                                    <p className="text-xs text-muted-foreground">
                                                        {[loan.book?.author, loan.book?.book_number, bookCategoryName(loan.book)]
                                                            .filter(Boolean)
                                                            .join(' · ') || '—'}
                                                    </p>
                                                    {loan.notes && (
                                                        <p className="mt-1 text-xs text-muted-foreground">
                                                            {t('common.notes')}: {loan.notes}
                                                        </p>
                                                    )}
                                                </TableCell>
                                                <TableCell>{loan.serial_number || '—'}</TableCell>
                                                <TableCell>{loan.copy?.copy_code || '—'}</TableCell>
                                                <TableCell className="tabular-nums">
                                                    {formatAmount(Number(loan.deposit_amount) || 0, loan.distribution_group?.currency?.code)}
                                                </TableCell>
                                                {hasUpdatePermission && (
                                                    <TableCell className="text-end">
                                                        <div className="flex items-center justify-end gap-1">
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                onClick={() => {
                                                                    setSelectedLoan(loan);
                                                                    setIsReturnDialogOpen(true);
                                                                }}
                                                                aria-label={t('library.return')}
                                                            >
                                                                <RefreshCw className="h-4 w-4 sm:me-2" />
                                                                <span className="hidden sm:inline">{t('library.return')}</span>
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                onClick={() => {
                                                                    setLoanToDelete(loan);
                                                                    setIsDeleteLoanDialogOpen(true);
                                                                }}
                                                                aria-label={t('library.deleteLoan')}
                                                            >
                                                                <Trash2 className="h-4 w-4 text-destructive" />
                                                            </Button>
                                                        </div>
                                                    </TableCell>
                                                )}
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                            <DialogFooter className="gap-2">
                                <Button variant="outline" className="w-full sm:w-auto" onClick={() => setDetailGroupKey(null)}>
                                    {t('common.close')}
                                </Button>
                                {hasUpdatePermission && (
                                    <Button
                                        className="w-full sm:w-auto"
                                        onClick={() => {
                                            const group = detailGroup;
                                            setDetailGroupKey(null);
                                            handleEditGroup(group);
                                        }}
                                    >
                                        <Pencil className="h-4 w-4 me-2" />
                                        {t('library.editLoan')}
                                    </Button>
                                )}
                            </DialogFooter>
                        </>
                        );
                    })()}
                </DialogContent>
            </Dialog>

            <Dialog open={isLoanDialogOpen} onOpenChange={(open) => {
                if (!open) handleCloseLoanDialog();
                else setIsLoanDialogOpen(true);
            }}>
                <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>
                            {isEditing ? t('library.editLoan') : t('library.assignBook')}
                        </DialogTitle>
                        <DialogDescription>
                            {isEditing ? t('library.editLoanDescription') : t('library.distributionGroupDescription')}
                        </DialogDescription>
                    </DialogHeader>
                    <FormProvider {...formMethods}>
                        <form onSubmit={handleSubmit(onSubmitLoan)}>
                            <div className="space-y-4 py-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div>
                                        <Label htmlFor="borrower_type">{t('library.borrowerType')}</Label>
                                        <Controller
                                            control={control}
                                            name="borrower_type"
                                            render={({ field }) => (
                                                <Select
                                                    value={field.value}
                                                    onValueChange={(value) => {
                                                        field.onChange(value);
                                                        setValue('student_id', null);
                                                        setValue('staff_id', null);
                                                        setValue('course_student_id', null);
                                                    }}
                                                >
                                                    <SelectTrigger id="borrower_type">
                                                        <SelectValue />
                                                    </SelectTrigger>
                                                    <SelectContent>
                                                        <SelectItem value="student">{t('library.borrowerTypeStudent')}</SelectItem>
                                                        <SelectItem value="staff">{t('library.borrowerTypeStaff')}</SelectItem>
                                                        <SelectItem value="course_student">{t('library.borrowerTypeCourseStudent')}</SelectItem>
                                                    </SelectContent>
                                                </Select>
                                            )}
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="borrower">
                                            {t('library.borrower')} <span className="text-destructive">*</span>
                                        </Label>
                                        <Controller
                                            control={control}
                                            name={borrowerFieldName}
                                            render={({ field }) => (
                                                <Combobox
                                                    options={borrowerOptions}
                                                    value={field.value || ''}
                                                    onValueChange={(value) => field.onChange(value === '' ? null : value)}
                                                    placeholder={borrowerPlaceholder}
                                                    searchPlaceholder={borrowerSearchPlaceholder}
                                                    emptyText={borrowerEmptyText}
                                                    className="w-full"
                                                />
                                            )}
                                        />
                                        {borrowerError && (
                                            <p className="text-sm text-destructive mt-1">{errorText(borrowerError)}</p>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <CalendarFormField
                                        control={control}
                                        name="loan_date"
                                        label={t('library.loanDate')}
                                        required
                                    />
                                    <CalendarFormField
                                        control={control}
                                        name="due_date"
                                        label={t('library.dueDate')}
                                    />
                                </div>

                                <div className="space-y-3 rounded-md border p-3">
                                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                                        <div className="space-y-1">
                                            <Label>{t('library.booksInDistribution')}</Label>
                                            <p className="text-sm font-medium">
                                                {t('library.guaranteeSum')}: {formatAmount(guaranteeSum, selectedCurrency?.code)}
                                            </p>
                                        </div>
                                        <div className="w-full sm:w-56">
                                            <Label htmlFor="guarantee-currency">{t('finance.currency')}</Label>
                                            <Controller
                                                control={control}
                                                name="currency_id"
                                                render={({ field }) => (
                                                    <Select
                                                        value={field.value || undefined}
                                                        onValueChange={field.onChange}
                                                    >
                                                        <SelectTrigger id="guarantee-currency">
                                                            <SelectValue placeholder={t('finance.selectCurrency')} />
                                                        </SelectTrigger>
                                                        <SelectContent>
                                                            {(currencies ?? []).map((currency) => (
                                                                <SelectItem key={currency.id} value={currency.id}>
                                                                    {currency.code}{currency.symbol ? ` (${currency.symbol})` : ''} — {currency.name}
                                                                </SelectItem>
                                                            ))}
                                                        </SelectContent>
                                                    </Select>
                                                )}
                                            />
                                        </div>
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                        <Combobox
                                            options={bookOptions}
                                            value={draftBookId}
                                            onValueChange={setDraftBookId}
                                            placeholder={t('library.searchBookPlaceholder')}
                                            searchPlaceholder={t('library.searchBookPlaceholder')}
                                            emptyText={t('library.noBooksAvailable')}
                                            className="w-full"
                                        />
                                        <Input
                                            value={draftSerial}
                                            onChange={(event) => setDraftSerial(event.target.value)}
                                            placeholder={t('library.serialNumberPlaceholder')}
                                            maxLength={100}
                                            aria-label={t('library.serialNumber')}
                                        />
                                    </div>
                                    <Button type="button" variant="outline" size="sm" onClick={handleAddBook}>
                                        <Plus className="h-4 w-4 me-2" />
                                        {t('library.addBookLine')}
                                    </Button>
                                    {booksError && (
                                        <p className="text-sm text-destructive">{errorText(booksError)}</p>
                                    )}
                                    {fields.length === 0 ? (
                                        <p className="text-sm text-muted-foreground">{t('library.noBooksInGroup')}</p>
                                    ) : (
                                        <ul className="space-y-3">
                                            {fields.map((field, index) => {
                                                const copyId = watchedBooks?.[index]?.book_copy_id;
                                                const meta = copyId ? lineMeta[copyId] : undefined;
                                                return (
                                                    <li key={field.id} className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end rounded-md border p-3">
                                                        <div className="md:col-span-4">
                                                            <p className="text-sm font-medium">{meta?.title || t('library.unknownBook')}</p>
                                                            {meta?.copyCode && (
                                                                <p className="text-xs text-muted-foreground">{meta.copyCode}</p>
                                                            )}
                                                        </div>
                                                        <div className="md:col-span-4">
                                                            <Label htmlFor={`serial-${field.id}`}>{t('library.serialNumber')}</Label>
                                                            <Input
                                                                id={`serial-${field.id}`}
                                                                maxLength={100}
                                                                placeholder={t('library.serialNumberPlaceholder')}
                                                                {...formMethods.register(`books.${index}.serial_number`)}
                                                            />
                                                        </div>
                                                        <div className="md:col-span-3">
                                                            <Label htmlFor={`guarantee-${field.id}`}>{t('library.guaranteeAmount')}</Label>
                                                            <Input
                                                                id={`guarantee-${field.id}`}
                                                                type="number"
                                                                min={0}
                                                                step="0.01"
                                                                inputMode="decimal"
                                                                {...formMethods.register(`books.${index}.deposit_amount`, { valueAsNumber: true })}
                                                            />
                                                        </div>
                                                        <div className="md:col-span-1 flex justify-end">
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="icon"
                                                                onClick={() => remove(index)}
                                                                aria-label={t('library.removeBookLine')}
                                                            >
                                                                <X className="h-4 w-4" />
                                                            </Button>
                                                        </div>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    )}
                                </div>
                            </div>
                            <DialogFooter>
                                <Button type="button" variant="outline" onClick={handleCloseLoanDialog}>
                                    {t('common.cancel')}
                                </Button>
                                <Button type="submit" disabled={isSaving}>
                                    {isEditing ? t('common.save') : t('library.assignBook')}
                                </Button>
                            </DialogFooter>
                        </form>
                    </FormProvider>
                </DialogContent>
            </Dialog>

            <Dialog open={isDeleteLoanDialogOpen} onOpenChange={setIsDeleteLoanDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('library.deleteLoan')}</DialogTitle>
                        <DialogDescription>
                            {t('library.deleteLoanConfirm', {
                                title: loanToDelete?.book?.title ?? '',
                            })}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsDeleteLoanDialogOpen(false)}>
                            {t('common.cancel')}
                        </Button>
                        <Button variant="destructive" onClick={handleConfirmDeleteLoan} disabled={deleteLoan.isPending}>
                            {t('library.deleteLoan')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            <Dialog open={isReturnDialogOpen} onOpenChange={setIsReturnDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('library.returnBookTitle')}</DialogTitle>
                        <DialogDescription>
                            {t('library.returnBookConfirm', {
                                title: selectedLoan?.book?.title ?? '',
                            })}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setIsReturnDialogOpen(false)}>
                            {t('common.cancel')}
                        </Button>
                        <Button onClick={handleConfirmReturn} disabled={returnLoan.isPending}>
                            {returnLoan.isPending ? t('library.returning') : t('library.confirmReturn')}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
