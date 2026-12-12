import { useReactTable, getCoreRowModel, type PaginationState } from '@tanstack/react-table';
import {
  AlertTriangle,
  GraduationCap,
  RefreshCw,
  Users,
  Plus,
  MoreHorizontal,
  Pencil,
  Trash2,
  CheckCircle,
  XCircle,
  Award,
  Copy,
  UserPlus,
  BookOpen,
  Eye,
  ArrowRight,
} from 'lucide-react';
import { useMemo, useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

import { DataTablePagination } from '@/components/data-table/data-table-pagination';
import { AssignToCourseDialog } from '@/components/short-term-courses/AssignToCourseDialog';
import { CourseStudentDetailsPanel } from '@/components/short-term-courses/CourseStudentDetailsPanel';
import { CourseStudentFormDialog } from '@/components/short-term-courses/CourseStudentFormDialog';
import { CourseStudentPictureCell } from '@/components/short-term-courses/CourseStudentPictureCell';
import { EnrollFromMainDialog } from '@/components/short-term-courses/EnrollFromMainDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { StatsCard } from '@/components/dashboard/StatsCard';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { LoadingSpinner } from '@/components/ui/loading';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  useCourseStudents,
  useDeleteCourseStudent,
  useMarkCompleted,
  useMarkDropped,
  useIssueCertificate,
  useCopyToMain,
} from '@/hooks/useCourseStudents';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/hooks/useLanguage';
import { useResidencyTypes } from '@/hooks/useResidencyTypes';
import { useShortTermCourses } from '@/hooks/useShortTermCourses';
import { formatDate, formatDateTime } from '@/lib/utils';
import type { CourseStudent } from '@/types/domain/courseStudent';
import type { ShortTermCourse } from '@/types/domain/shortTermCourse';

const statusBadge: Record<string, string> = {
  active: 'bg-sky-100 text-sky-700 dark:bg-sky-900 dark:text-sky-200',
  inactive: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  enrolled: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-200',
  applicant: 'bg-violet-100 text-violet-700 dark:bg-violet-900 dark:text-violet-200',
  completed: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-200',
  dropped: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-200',
  failed: 'bg-rose-100 text-rose-700 dark:bg-rose-900 dark:text-rose-200',
};

const completionStatusLabelKey: Record<string, string> = {
  active: 'courses.statusActive',
  inactive: 'courses.statusInactive',
  enrolled: 'courses.statusEnrolled',
  applicant: 'courses.statusApplicant',
  completed: 'courses.completed',
  dropped: 'courses.statusDropped',
  failed: 'courses.failed',
};

interface StudentRowProps {
  student: CourseStudent;
  onEdit: (student: CourseStudent) => void;
  onDelete: (student: CourseStudent) => void;
  onMarkCompleted: (student: CourseStudent) => void;
  onMarkDropped: (student: CourseStudent) => void;
  onIssueCertificate: (student: CourseStudent) => void;
  onCopyToMain: (student: CourseStudent) => void;
  onViewDetails: (student: CourseStudent) => void;
}

const StudentRow = ({
  student,
  onEdit,
  onDelete,
  onMarkCompleted,
  onMarkDropped,
  onIssueCertificate,
  onCopyToMain,
  onViewDetails,
  courses,
}: StudentRowProps & { courses?: ShortTermCourse[] }) => {
  const { t } = useLanguage();
  const course = courses?.find((c) => c.id === student.courseId);
  
  return (
    <TableRow 
      key={`course-student-${student.id}`}
      className="cursor-pointer hover:bg-muted/50"
      onClick={() => onViewDetails(student)}
    >
      <TableCell>
        <CourseStudentPictureCell student={student} size="md" />
      </TableCell>
      <TableCell>
        <div className="font-semibold leading-tight">{student.fullName || '-'}</div>
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {student.fatherName || '-'}
      </TableCell>
      <TableCell className="text-sm text-muted-foreground">
        {student.admissionNo || '-'}
      </TableCell>
      <TableCell className="hidden lg:table-cell text-sm">
          {course?.name || '-'}
      </TableCell>
      <TableCell className="hidden lg:table-cell text-sm">
        {student.guardianName || '-'}
      </TableCell>
      <TableCell className="hidden lg:table-cell text-sm">
        {student.residencyTypeName || '-'}
      </TableCell>
      <TableCell className="hidden lg:table-cell text-sm">
        {student.guardianPhone || '-'}
      </TableCell>
      <TableCell className="hidden md:table-cell text-sm">
        {student.registrationDate 
          ? formatDate(student.registrationDate)
          : '-'}
      </TableCell>
      <TableCell>
        <Badge variant="outline" className={statusBadge[student.completionStatus] || ''}>
          {t(completionStatusLabelKey[student.completionStatus] || 'courses.status') || student.completionStatus}
        </Badge>
        {student.certificateIssued && (
                          <Badge variant="outline" className="ml-1 bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-200">
                            <Award className="h-3 w-3 mr-1" />
                            {t('courses.certified')}
                          </Badge>
        )}
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8 flex-shrink-0" aria-label={t('events.actions')}>
                <MoreHorizontal className="h-4 w-4" />
                <span className="sr-only">{t('events.actions')}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onViewDetails(student)}>
              <Eye className="mr-2 h-4 w-4" />
              {t('events.viewDetails')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onEdit(student)}>
              <Pencil className="mr-2 h-4 w-4" />
              {t('events.edit')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {student.completionStatus === 'enrolled' && (
              <>
                <DropdownMenuItem onClick={() => onMarkCompleted(student)}>
                  <CheckCircle className="mr-2 h-4 w-4 text-emerald-500" />
                  {t('courses.markCompleted')} ({course?.name || t('courses.unknownCourse')})
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onMarkDropped(student)}>
                  <XCircle className="mr-2 h-4 w-4 text-amber-500" />
                  {t('courses.markDropped')} ({course?.name || t('courses.unknownCourse')})
                </DropdownMenuItem>
              </>
            )}
            {student.completionStatus === 'completed' && !student.certificateIssued && (
              <DropdownMenuItem onClick={() => onIssueCertificate(student)}>
                <Award className="mr-2 h-4 w-4 text-purple-500" />
                {t('courses.issueCertificate')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            {!student.mainStudentId && (
              <DropdownMenuItem onClick={() => onCopyToMain(student)}>
                <Copy className="mr-2 h-4 w-4" />
                {t('courses.copyToMain')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onDelete(student)} className="text-destructive">
              <Trash2 className="mr-2 h-4 w-4" />
              {t('events.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        </div>
      </TableCell>
    </TableRow>
  );
};

const CourseStudents = () => {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const courseIdFromUrl = searchParams.get('courseId');

  const [status, setStatus] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [selectedCourseId, setSelectedCourseId] = useState<string>(courseIdFromUrl || 'all');
  const [residencyTypeId, setResidencyTypeId] = useState<string>('all');

  const [formDialogOpen, setFormDialogOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<CourseStudent | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [studentToDelete, setStudentToDelete] = useState<CourseStudent | null>(null);
  const [enrollDialogOpen, setEnrollDialogOpen] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState<ShortTermCourse | null>(null);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [studentToCopy, setStudentToCopy] = useState<CourseStudent | null>(null);
  const [detailsPanelOpen, setDetailsPanelOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<CourseStudent | null>(null);
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);

  // Update selectedCourseId when URL param changes
  useEffect(() => {
    if (courseIdFromUrl) {
      setSelectedCourseId(courseIdFromUrl);
    }
  }, [courseIdFromUrl]);

  const { profile } = useAuth();
  const effectiveCourseId = selectedCourseId === 'all' ? undefined : selectedCourseId;
  const effectiveResidencyTypeId = residencyTypeId === 'all' ? null : residencyTypeId;
  const { data: students, isLoading, error, pagination, summary: apiSummary, page, pageSize, setPage, setPageSize, refetch } = useCourseStudents(
    effectiveCourseId,
    true,
    true,
    { residencyTypeId: effectiveResidencyTypeId },
  );
  const { data: courses } = useShortTermCourses();
  const { data: residencyTypes = [] } = useResidencyTypes(profile?.organization_id || undefined);
  
  // Type assertions to ensure domain types
  const typedStudents = (students || []) as CourseStudent[];
  const typedCourses = (courses || []) as ShortTermCourse[];

  useEffect(() => {
    setPage(1);
  }, [selectedCourseId, residencyTypeId, setPage]);

  const deleteMutation = useDeleteCourseStudent();
  const markCompletedMutation = useMarkCompleted();
  const markDroppedMutation = useMarkDropped();
  const issueCertificateMutation = useIssueCertificate();
  const copyToMainMutation = useCopyToMain();

  // Find the selected course object
  useEffect(() => {
    if (typedCourses && selectedCourseId && selectedCourseId !== 'all') {
      const course = typedCourses.find((c) => c.id === selectedCourseId);
      setSelectedCourse(course || null);
    } else {
      setSelectedCourse(null);
    }
  }, [typedCourses, selectedCourseId]);

  const filtered = useMemo(() => {
    return typedStudents.filter((student) => {
      const matchesStatus = status === 'all' || student.completionStatus === status;
      const matchesSearch =
        !search ||
        student.fullName.toLowerCase().includes(search.toLowerCase()) ||
        student.admissionNo.toLowerCase().includes(search.toLowerCase());
      return matchesStatus && matchesSearch;
    });
  }, [typedStudents, status, search]);

  // Use API summary (all students for current course filter) for cards; fallback to current-page counts if API has no summary
  const summary = useMemo(() => {
    if (apiSummary) {
      return {
        total: apiSummary.total,
        enrolled: apiSummary.enrolled,
        completed: apiSummary.completed,
        dropped: apiSummary.dropped,
      };
    }
    const total = filtered.length;
    const completed = filtered.filter((s) => s.completionStatus === 'completed').length;
    const enrolled = filtered.filter((s) => s.completionStatus === 'enrolled').length;
    const dropped = filtered.filter((s) => s.completionStatus === 'dropped').length;
    return { total, completed, enrolled, dropped };
  }, [apiSummary, filtered]);

  const paginationState: PaginationState = {
    pageIndex: page - 1,
    pageSize,
  };

  const table = useReactTable({
    data: filtered,
    columns: [{ id: 'name', header: t('events.name'), cell: () => null }],
    state: { pagination: paginationState },
    manualPagination: true,
    pageCount: pagination?.last_page ?? 1,
    getCoreRowModel: getCoreRowModel(),
    onPaginationChange: (updater) => {
      const next = typeof updater === 'function' ? updater(paginationState) : updater;
      setPage(next.pageIndex + 1);
      setPageSize(next.pageSize);
    },
  });

  const handleCreate = () => {
    setEditingStudent(null);
    setFormDialogOpen(true);
  };

  const handleEdit = (student: CourseStudent) => {
    setEditingStudent(student);
    setFormDialogOpen(true);
  };

  const handleDeleteClick = (student: CourseStudent) => {
    setStudentToDelete(student);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (studentToDelete) {
      await deleteMutation.mutateAsync(studentToDelete.id);
      setDeleteDialogOpen(false);
      setStudentToDelete(null);
    }
  };

  const handleMarkCompleted = async (student: CourseStudent) => {
    await markCompletedMutation.mutateAsync({ id: student.id });
  };

  const handleMarkDropped = async (student: CourseStudent) => {
    await markDroppedMutation.mutateAsync(student.id);
  };

  const handleIssueCertificate = async (student: CourseStudent) => {
    await issueCertificateMutation.mutateAsync(student.id);
  };

  const handleCopyClick = (student: CourseStudent) => {
    setStudentToCopy(student);
    setCopyDialogOpen(true);
  };

  const handleCopyConfirm = async () => {
    if (studentToCopy) {
      await copyToMainMutation.mutateAsync({
        id: studentToCopy.id,
        data: { generate_new_admission: true, link_to_course_student: true },
      });
      setCopyDialogOpen(false);
      setStudentToCopy(null);
    }
  };

  const handleViewDetails = (student: CourseStudent) => {
    setSelectedStudent(student);
    setDetailsPanelOpen(true);
  };

  const handleEnrollFromMain = () => {
    if (openCourses.length === 0) {
      alert(t('courses.noOpenCoursesMessage'));
      return;
    }
    // Do not force the first open course when filter is "all".
    // EnrollFromMainDialog lets the user pick the target course.
    setEnrollDialogOpen(true);
  };

  const openCourses = typedCourses.filter((c) => c.status === 'open' || c.status === 'draft');

  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl overflow-x-hidden">
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div>
              <CardTitle className="text-2xl">{t('courses.courseStudents')}</CardTitle>
              <p className="text-sm text-muted-foreground mt-1 hidden md:block">
                {t('courses.manageEnrollments')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2 w-full sm:w-auto">
              <Button onClick={handleCreate} className="w-full sm:w-auto">
                <Plus className="h-4 w-4" />
                <span className="ml-2">{t('dashboard.addStudent')}</span>
              </Button>
              {openCourses.length > 0 && (
                <>
                  <Button variant="outline" onClick={handleEnrollFromMain} className="w-full sm:w-auto">
                    <UserPlus className="h-4 w-4" />
                    <span className="hidden sm:inline ml-2">{t('courses.enrollFromMain')}</span>
                  </Button>
                  <Button variant="outline" onClick={() => setAssignDialogOpen(true)} className="w-full sm:w-auto">
                    <ArrowRight className="h-4 w-4" />
                    <span className="hidden sm:inline ml-2">{t('courses.assignToNewCourse')}</span>
                  </Button>
                </>
              )}
              <Button variant="outline" onClick={() => refetch()} className="w-full sm:w-auto">
                <RefreshCw className="h-4 w-4" />
                <span className="hidden sm:inline ml-2">{t('events.refresh')}</span>
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-3 md:gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
        <StatsCard
          title={t('events.total')}
          value={summary.total}
          icon={Users}
          description={t('courses.totalStudents') || 'Total students'}
          color="blue"
        />
        <StatsCard
          title={t('courses.enrolled')}
          value={summary.enrolled}
          icon={BookOpen}
          description={t('courses.enrolledStudents') || 'Enrolled students'}
          color="blue"
        />
        <StatsCard
          title={t('courses.completed')}
          value={summary.completed}
          icon={GraduationCap}
          description={t('courses.completedStudents') || 'Completed students'}
          color="green"
        />
        <StatsCard
          title={t('courses.dropped')}
          value={summary.dropped}
          icon={AlertTriangle}
          description={t('courses.droppedStudents') || 'Dropped students'}
          color="amber"
        />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="space-y-1 pb-3">
          <CardTitle className="text-lg font-semibold">{t('courses.studentRoster')}</CardTitle>
          <p className="text-sm text-muted-foreground hidden md:block">
            {t('courses.filterByCourseStatus')}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 grid-cols-1 md:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-2">
              <Label>{t('certificateTemplates.course')}</Label>
              <Select value={selectedCourseId} onValueChange={setSelectedCourseId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('courses.allCourses')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('courses.allCourses')}</SelectItem>
                  {(courses || []).map((course) => (
                    <SelectItem key={course.id} value={course.id}>
                      {course.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t('events.status')}</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger>
                  <SelectValue placeholder={t('subjects.all')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('subjects.all')}</SelectItem>
                  <SelectItem value="active">{t('courses.statusActive')}</SelectItem>
                  <SelectItem value="inactive">{t('courses.statusInactive')}</SelectItem>
                  <SelectItem value="enrolled">{t('courses.statusEnrolled')}</SelectItem>
                  <SelectItem value="applicant">{t('courses.statusApplicant')}</SelectItem>
                  <SelectItem value="dropped">{t('courses.statusDropped')}</SelectItem>
                  <SelectItem value="completed">{t('courses.completed')}</SelectItem>
                  <SelectItem value="failed">{t('courses.failed')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>{t('courses.registrationForm.residencyType')}</Label>
              <Select value={residencyTypeId} onValueChange={setResidencyTypeId}>
                <SelectTrigger>
                  <SelectValue placeholder={t('subjects.all')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('subjects.all')}</SelectItem>
                  {residencyTypes.map((type) => (
                    <SelectItem key={type.id} value={type.id}>
                      {type.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 md:col-span-2">
              <Label>{t('events.search')}</Label>
              <Input
                placeholder={t('courses.nameOrAdmission')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {isLoading ? (
            <div className="flex justify-center py-10">
              <LoadingSpinner />
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center py-10 space-y-2">
              <AlertTriangle className="h-8 w-8 text-destructive" />
              <p className="text-sm text-destructive font-medium">{t('courses.errorLoadingStudents')}</p>
              <p className="text-xs text-muted-foreground">{error instanceof Error ? error.message : t('events.unexpectedError')}</p>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                <RefreshCw className="mr-2 h-4 w-4" />
                {t('events.retry')}
              </Button>
            </div>
          ) : (
            <>
              <div className="rounded-md border overflow-x-auto">
                <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead></TableHead>
                        <TableHead>{t('events.name')}</TableHead>
                        <TableHead>{t('examReports.fatherName')}</TableHead>
                        <TableHead>{t('examReports.admissionNo')}</TableHead>
                      <TableHead className="hidden lg:table-cell">{t('certificateTemplates.course')}</TableHead>
                      <TableHead className="hidden lg:table-cell">{t('students.guardianName')}</TableHead>
                      <TableHead className="hidden lg:table-cell">{t('courses.registrationForm.residencyType')}</TableHead>
                      <TableHead className="hidden lg:table-cell">{t('events.phone')}</TableHead>
                      <TableHead className="hidden md:table-cell">{t('courses.registration')}</TableHead>
                      <TableHead>{t('events.status')}</TableHead>
                      <TableHead className="w-[50px]">{t('events.actions')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.length ? (
                      filtered.map((student) => (
                        <StudentRow
                          key={student.id}
                          student={student}
                          courses={typedCourses}
                          onEdit={handleEdit}
                          onDelete={handleDeleteClick}
                          onMarkCompleted={handleMarkCompleted}
                          onMarkDropped={handleMarkDropped}
                          onIssueCertificate={handleIssueCertificate}
                          onCopyToMain={handleCopyClick}
                          onViewDetails={handleViewDetails}
                        />
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={11} className="py-8 text-center text-muted-foreground">
                          {typedStudents.length === 0 
                            ? t('courses.noCourseStudentsFound')
                            : t('courses.noStudentsMatchFilters')}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
              {pagination && pagination.total > 0 && (
                <DataTablePagination
                  table={table}
                  paginationMeta={pagination}
                  onPageChange={setPage}
                  onPageSizeChange={setPageSize}
                  showPageSizeSelector
                  showTotalCount
                />
              )}
            </>
          )}
        </CardContent>
      </Card>

      <CourseStudentFormDialog
        open={formDialogOpen}
        onOpenChange={setFormDialogOpen}
        student={editingStudent}
        courseId={effectiveCourseId}
        onSuccess={() => {
          // Reset to page 1 to see newly created student (sorted by registration_date desc)
          setPage(1);
          refetch();
        }}
      />

      <EnrollFromMainDialog
        open={enrollDialogOpen}
        onOpenChange={setEnrollDialogOpen}
        course={selectedCourse || undefined}
        courses={openCourses}
        onSuccess={() => refetch()}
      />

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('students.deleteStudent')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('assets.deleteConfirm')} "{studentToDelete?.fullName}"? {t('events.unexpectedError')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('events.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteConfirm}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {t('events.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={copyDialogOpen} onOpenChange={setCopyDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('courses.copyToMain')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('courses.copyToMain')}: "{studentToCopy?.fullName}". {t('courses.manageEnrollments')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('events.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleCopyConfirm}>{t('courses.copyToMain')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <CourseStudentDetailsPanel
        open={detailsPanelOpen}
        onOpenChange={setDetailsPanelOpen}
        student={selectedStudent}
      />

      <AssignToCourseDialog
        open={assignDialogOpen}
        onOpenChange={setAssignDialogOpen}
        onSuccess={() => refetch()}
      />
    </div>
  );
};

export default CourseStudents;
