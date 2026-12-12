import { useQueryClient } from '@tanstack/react-query';
import { useEffect, memo, useMemo, useState as useReactState, useState } from 'react';
import { useForm, Controller } from 'react-hook-form';

import { CourseStudentDocumentsPanel } from './CourseStudentDocumentsPanel';
import { CourseStudentPictureUpload } from './CourseStudentPictureUpload';

// Callers: CourseStudents page. Existing dialog. User: implement plan (status/room/name order).
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { Button } from '@/components/ui/button';
import { CalendarFormField } from '@/components/ui/calendar-form-field';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/hooks/useAuth';
import { dateToLocalYYYYMMDD } from '@/lib/dateUtils';
import { useCourseStudentPictureUpload } from '@/hooks/useCourseStudentPictureUpload';
import { useCreateCourseStudent, useUpdateCourseStudent } from '@/hooks/useCourseStudents';
import { useLanguage } from '@/hooks/useLanguage';
import { useResidencyTypes } from '@/hooks/useResidencyTypes';
import { useRooms } from '@/hooks/useRooms';
import { useShortTermCourses } from '@/hooks/useShortTermCourses';
import { cn } from '@/lib/utils';
import type { CourseCompletionStatus } from '@/types/api/courseStudent';
import type { CourseFeeStatus, CourseStudent } from '@/types/domain/courseStudent';

interface CourseStudentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  student?: CourseStudent | null;
  courseId?: string;
  onSuccess?: () => void;
}

interface StudentFormValues {
  courseId: string;
  admissionNo?: string;
  registrationDate: string;
  fullName: string;
  tazkiraNumber: string;
  phone: string;
  notes: string;
  fatherName: string;
  grandfatherName: string;
  birthYear: number | undefined;
  birthDate: string;
  age: number | undefined;
  origProvince: string;
  origDistrict: string;
  origVillage: string;
  currProvince: string;
  currDistrict: string;
  currVillage: string;
  guardianName: string;
  guardianRelation: string;
  guardianPhone: string;
  homeAddress: string;
  isOrphan: boolean;
  disabilityStatus: string;
  residencyTypeId: string;
  completionStatus: CourseCompletionStatus;
  roomId: string;
  feeStatus: CourseFeeStatus;
  feeAmount: number | undefined;
}

const FORM_TABS = ['basic', 'address', 'guardian', 'documents'] as const;

function resolveFeeStatus(student?: CourseStudent | null): CourseFeeStatus {
  if (student?.feeStatus) return student.feeStatus;
  return student?.feePaid ? 'paid' : 'pending';
}

export const CourseStudentFormDialog = memo(function CourseStudentFormDialog({
  open,
  onOpenChange,
  student,
  courseId,
  onSuccess,
}: CourseStudentFormDialogProps) {
  const { t } = useLanguage();
  const { profile } = useAuth();
  const isEdit = !!student;
  const createMutation = useCreateCourseStudent();
  const updateMutation = useUpdateCourseStudent();
  const { data: courses } = useShortTermCourses();
  const { data: residencyTypes = [] } = useResidencyTypes(profile?.organization_id || undefined);
  const { data: rooms } = useRooms(undefined, profile?.organization_id || undefined);
  const [selectedPictureFile, setSelectedPictureFile] = useReactState<File | null>(null);
  const [activeTab, setActiveTab] = useState<string>('basic');
  const pictureUpload = useCourseStudentPictureUpload();
  const queryClient = useQueryClient();

  // Keep the student's current course selectable even if it is no longer open/draft
  const courseOptions = useMemo(() => {
    const options = (courses || []).filter((c) => c.status === 'open' || c.status === 'draft');
    if (student?.courseId && courses) {
      const current = courses.find((c) => c.id === student.courseId);
      if (current && !options.some((c) => c.id === current.id)) {
        options.unshift(current);
      }
    }
    return options;
  }, [courses, student?.courseId]);

  const roomOptions: ComboboxOption[] = useMemo(() => {
    return (
      rooms?.map((room) => ({
        value: room.id,
        label:
          room.roomNumber || room.building?.buildingName
            ? `${room.roomNumber}${room.building?.buildingName ? ` - ${room.building.buildingName}` : ''}`
            : room.id,
      })) || []
    );
  }, [rooms]);

  const form = useForm<StudentFormValues>({
    defaultValues: {
      courseId: courseId || '',
      admissionNo: '',
      registrationDate: dateToLocalYYYYMMDD(new Date()),
      fullName: '',
      tazkiraNumber: '',
      phone: '',
      notes: '',
      fatherName: '',
      grandfatherName: '',
      birthYear: undefined,
      birthDate: '',
      age: undefined,
      origProvince: '',
      origDistrict: '',
      origVillage: '',
      currProvince: '',
      currDistrict: '',
      currVillage: '',
      guardianName: '',
      guardianRelation: '',
      guardianPhone: '',
      homeAddress: '',
      isOrphan: false,
      disabilityStatus: '',
      residencyTypeId: '',
      completionStatus: 'enrolled',
      roomId: '',
      feeStatus: 'pending',
      feeAmount: undefined,
    },
  });
  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = form;

  const watchedBirthDate = watch('birthDate');

  useEffect(() => {
    if (watchedBirthDate && typeof watchedBirthDate === 'string' && watchedBirthDate.trim()) {
      const birthDate = new Date(watchedBirthDate);
      if (!isNaN(birthDate.getTime())) {
        const today = new Date();
        const calculatedAge = today.getFullYear() - birthDate.getFullYear();
        setValue('age', calculatedAge >= 0 ? calculatedAge : 0);
        setValue('birthYear', birthDate.getFullYear());
      }
    }
  }, [watchedBirthDate, setValue]);

  useEffect(() => {
    if (!open) {
      setActiveTab('basic');
      return;
    }
    if (student) {
      reset({
        courseId: student.courseId || '',
        admissionNo: student.admissionNo || '',
        registrationDate: student.registrationDate || dateToLocalYYYYMMDD(new Date()),
        fullName: student.fullName || '',
        tazkiraNumber: student.tazkiraNumber || '',
        phone: student.phone || '',
        notes: student.notes || '',
        fatherName: student.fatherName || '',
        grandfatherName: student.grandfatherName || '',
        birthYear: student.birthYear ?? undefined,
        birthDate: student.birthDate || '',
        age: student.age ?? undefined,
        origProvince: student.origProvince || '',
        origDistrict: student.origDistrict || '',
        origVillage: student.origVillage || '',
        currProvince: student.currProvince || '',
        currDistrict: student.currDistrict || '',
        currVillage: student.currVillage || '',
        guardianName: student.guardianName || '',
        guardianRelation: student.guardianRelation || '',
        guardianPhone: student.guardianPhone || '',
        homeAddress: student.homeAddress || '',
        isOrphan: student.isOrphan ?? false,
        disabilityStatus: student.disabilityStatus || '',
        residencyTypeId: student.residencyTypeId || '',
        completionStatus: student.completionStatus || 'enrolled',
        roomId: student.roomId || '',
        feeStatus: resolveFeeStatus(student),
        feeAmount: student.feeAmount ?? undefined,
      });
    } else {
      reset({
        courseId: courseId || '',
        admissionNo: '',
        registrationDate: dateToLocalYYYYMMDD(new Date()),
        fullName: '',
        tazkiraNumber: '',
        phone: '',
        notes: '',
        fatherName: '',
        grandfatherName: '',
        birthYear: undefined,
        birthDate: '',
        age: undefined,
        origProvince: '',
        origDistrict: '',
        origVillage: '',
        currProvince: '',
        currDistrict: '',
        currVillage: '',
        guardianName: '',
        guardianRelation: '',
        guardianPhone: '',
        homeAddress: '',
        isOrphan: false,
        disabilityStatus: '',
        residencyTypeId: '',
        completionStatus: 'enrolled',
        roomId: '',
        feeStatus: 'pending',
        feeAmount: undefined,
      });
    }
  }, [open, student, courseId, reset]);

  const onSubmit = async (values: StudentFormValues) => {
    if (import.meta.env.DEV) {
      console.log('[CourseStudentFormDialog] FORM SUBMITTED with values:', values);
    }

    const payload: Partial<CourseStudent> = {
      courseId: values.courseId,
      admissionNo: values.admissionNo || undefined,
      registrationDate: values.registrationDate,
      fullName: values.fullName,
      tazkiraNumber: values.tazkiraNumber || null,
      phone: values.phone || null,
      notes: values.notes || null,
      fatherName: values.fatherName || null,
      grandfatherName: values.grandfatherName || null,
      birthYear: values.birthYear ?? null,
      birthDate: values.birthDate || null,
      age: values.age ?? null,
      origProvince: values.origProvince || null,
      origDistrict: values.origDistrict || null,
      origVillage: values.origVillage || null,
      currProvince: values.currProvince || null,
      currDistrict: values.currDistrict || null,
      currVillage: values.currVillage || null,
      guardianName: values.guardianName || null,
      guardianRelation: values.guardianRelation || null,
      guardianPhone: values.guardianPhone || null,
      homeAddress: values.homeAddress || null,
      isOrphan: values.isOrphan ?? null,
      disabilityStatus: values.disabilityStatus || null,
      residencyTypeId: values.residencyTypeId || null,
      completionStatus: values.completionStatus,
      roomId: values.roomId || null,
      feeStatus: values.feeStatus,
      feePaid: values.feeStatus === 'paid',
      feeAmount: values.feeAmount ?? null,
    };

    if (isEdit && student) {
      await updateMutation.mutateAsync({ id: student.id, data: payload });
    } else {
      const newStudent = await createMutation.mutateAsync(payload);
      if (selectedPictureFile && newStudent?.id && profile?.organization_id) {
        try {
          await pictureUpload.mutateAsync({
            courseStudentId: newStudent.id,
            organizationId: profile.organization_id,
            schoolId: profile.default_school_id || null,
            file: selectedPictureFile,
          });
          await queryClient.refetchQueries({ queryKey: ['course-students'] });
        } catch (error) {
          if (import.meta.env.DEV) {
            console.error('[CourseStudentFormDialog] Failed to upload picture after creation:', error);
          }
        }
      }
    }
    onSuccess?.();
    onOpenChange(false);
  };

  const lastTab = isEdit ? 'documents' : 'guardian';

  return (
    <>
      <style>{`
        @media (max-width: 639px) {
          [data-radix-dialog-content][data-state="open"] {
            position: fixed !important;
            left: 0 !important;
            top: 0 !important;
            right: 0 !important;
            bottom: 0 !important;
            transform: none !important;
            margin: 0 !important;
            max-width: 100% !important;
            width: 100% !important;
            height: 100vh !important;
            max-height: 100vh !important;
            border-radius: 0 !important;
          }
        }
      `}</style>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          className="max-w-5xl max-h-[100vh] h-[100vh] sm:max-h-[95vh] sm:h-[95vh] w-full sm:w-[95vw] md:w-[90vw] lg:w-full p-0 gap-0 flex flex-col m-0 sm:m-4 rounded-none sm:rounded-lg"
          aria-describedby="course-student-form-description"
        >
          <DialogHeader className="px-4 sm:px-6 pt-4 sm:pt-6 pb-3 sm:pb-4 flex-shrink-0">
            <DialogTitle className="text-lg sm:text-xl">
              {isEdit
                ? t('courses.registrationForm.editCourseStudent')
                : t('courses.registrationForm.registerCourseStudent')}
            </DialogTitle>
            <DialogDescription id="course-student-form-description" className="text-sm">
              {isEdit
                ? t('courses.registrationForm.updateDescription')
                : t('courses.registrationForm.registerDescription')}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col flex-1 min-h-0">
              <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col flex-1 min-h-0 px-4 sm:px-6">
                <TabsList className="flex w-full gap-1 h-auto mb-3 sm:mb-4 flex-shrink-0 overflow-x-auto pb-1 scrollbar-hide">
                  <TabsTrigger value="basic" className="text-[10px] sm:text-xs md:text-sm px-1.5 sm:px-2 md:px-3 py-1.5 sm:py-2 whitespace-nowrap flex-shrink-0 min-w-fit">
                    {t('courses.registrationForm.basicInfo')}
                  </TabsTrigger>
                  <TabsTrigger value="address" className="text-[10px] sm:text-xs md:text-sm px-1.5 sm:px-2 md:px-3 py-1.5 sm:py-2 whitespace-nowrap flex-shrink-0 min-w-fit">
                    {t('courses.registrationForm.address')}
                  </TabsTrigger>
                  <TabsTrigger value="guardian" className="text-[10px] sm:text-xs md:text-sm px-1.5 sm:px-2 md:px-3 py-1.5 sm:py-2 whitespace-nowrap flex-shrink-0 min-w-fit">
                    {t('courses.registrationForm.guardianFee')}
                  </TabsTrigger>
                  <TabsTrigger value="documents" className="text-[10px] sm:text-xs md:text-sm px-1.5 sm:px-2 md:px-3 py-1.5 sm:py-2 whitespace-nowrap flex-shrink-0 min-w-fit">
                    {t('courses.registrationForm.documents')}
                  </TabsTrigger>
                </TabsList>

                <div className="flex-1 overflow-y-auto pb-4 min-h-0">
                  <TabsContent value="basic" className="space-y-4 mt-0">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="courseId">{t('courses.registrationForm.course')} *</Label>
                        <Controller
                          name="courseId"
                          control={control}
                          rules={{ required: t('courses.registrationForm.courseRequired') }}
                          render={({ field }) => (
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger>
                                <SelectValue placeholder={t('events.selectCourse')} />
                              </SelectTrigger>
                              <SelectContent>
                                {courseOptions.map((course) => (
                                  <SelectItem key={course.id} value={course.id}>
                                    {course.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                        {errors.courseId && (
                          <p className="text-sm text-destructive mt-1">{errors.courseId.message}</p>
                        )}
                      </div>

                      <div>
                        <CalendarFormField
                          control={control}
                          name="registrationDate"
                          label={t('courses.registrationForm.registrationDate')}
                          required
                        />
                      </div>

                      <div>
                        <Label htmlFor="admissionNo">{t('courses.registrationForm.admissionNo')}</Label>
                        <Input
                          id="admissionNo"
                          placeholder={t('courses.registrationForm.autoGenerated')}
                          {...register('admissionNo')}
                          readOnly
                          disabled
                          className="bg-muted"
                        />
                        <p className="text-xs text-muted-foreground mt-1">
                          {t('courses.registrationForm.autoGenerated')}
                        </p>
                      </div>

                      <div>
                        <Label htmlFor="fullName">{t('courses.registrationForm.fullName')} *</Label>
                        <Input
                          id="fullName"
                          placeholder={t('courses.registrationForm.fullNamePlaceholder')}
                          {...register('fullName', { required: t('userManagement.fullNameRequired') })}
                        />
                        {errors.fullName && (
                          <p className="text-sm text-destructive mt-1">{errors.fullName.message}</p>
                        )}
                      </div>

                      <div>
                        <Label htmlFor="fatherName">{t('courses.registrationForm.fatherName')}</Label>
                        <Input
                          id="fatherName"
                          placeholder={t('courses.registrationForm.fatherNamePlaceholder')}
                          {...register('fatherName')}
                        />
                      </div>

                      <div>
                        <Label htmlFor="grandfatherName">{t('courses.registrationForm.grandfatherName')}</Label>
                        <Input
                          id="grandfatherName"
                          placeholder={t('courses.registrationForm.grandfatherNamePlaceholder')}
                          {...register('grandfatherName')}
                        />
                      </div>

                      <div>
                        <Label htmlFor="tazkiraNumber">{t('courses.registrationForm.tazkiraNumber')}</Label>
                        <Input
                          id="tazkiraNumber"
                          placeholder={t('courses.registrationForm.tazkiraNumberPlaceholder')}
                          {...register('tazkiraNumber')}
                        />
                      </div>

                      <div>
                        <Label htmlFor="phone">{t('courses.registrationForm.phoneNumber')}</Label>
                        <Input
                          id="phone"
                          placeholder={t('courses.registrationForm.phoneNumberPlaceholder')}
                          {...register('phone')}
                        />
                      </div>

                      <div>
                        <Label htmlFor="birthYear">{t('courses.registrationForm.birthYear')}</Label>
                        <Input
                          id="birthYear"
                          type="number"
                          placeholder="1387"
                          readOnly={!!watchedBirthDate}
                          {...register('birthYear', { valueAsNumber: true })}
                          className={cn(watchedBirthDate ? 'bg-muted cursor-not-allowed' : '')}
                        />
                        {watchedBirthDate && (
                          <p className="text-xs text-muted-foreground mt-1">
                            {t('students.autoCalculated') || 'Auto-calculated from birth date'}
                          </p>
                        )}
                      </div>

                      <div>
                        <CalendarFormField
                          control={control}
                          name="birthDate"
                          label={t('courses.registrationForm.birthDate')}
                          maxDate={new Date()}
                        />
                      </div>

                      <div>
                        <Label htmlFor="age">{t('courses.registrationForm.age')}</Label>
                        <Input
                          id="age"
                          type="number"
                          placeholder={t('courses.registrationForm.agePlaceholder')}
                          readOnly={!!watchedBirthDate}
                          {...register('age', { valueAsNumber: true })}
                          className={cn(watchedBirthDate ? 'bg-muted cursor-not-allowed' : '')}
                        />
                        {watchedBirthDate && (
                          <p className="text-xs text-muted-foreground mt-1">
                            {t('students.autoCalculated') || 'Auto-calculated from birth date'}
                          </p>
                        )}
                      </div>

                      <div>
                        <Label htmlFor="residencyTypeId">{t('courses.registrationForm.residencyType')}</Label>
                        <Controller
                          name="residencyTypeId"
                          control={control}
                          render={({ field }) => (
                            <Select
                              value={field.value || 'none'}
                              onValueChange={(value) => field.onChange(value === 'none' ? '' : value)}
                            >
                              <SelectTrigger id="residencyTypeId">
                                <SelectValue placeholder={t('courses.registrationForm.selectResidencyType')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">{t('courses.registrationForm.noResidencyType')}</SelectItem>
                                {residencyTypes
                                  .filter((type) => type.is_active)
                                  .map((type) => (
                                    <SelectItem key={type.id} value={type.id}>
                                      {type.name}
                                    </SelectItem>
                                  ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>

                      <div>
                        <Label htmlFor="completionStatus">{t('courses.registrationForm.completionStatus')}</Label>
                        <Controller
                          name="completionStatus"
                          control={control}
                          render={({ field }) => (
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger id="completionStatus">
                                <SelectValue placeholder={t('courses.registrationForm.selectStatus')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="active">{t('courses.statusActive')}</SelectItem>
                                <SelectItem value="inactive">{t('courses.statusInactive')}</SelectItem>
                                <SelectItem value="enrolled">{t('courses.statusEnrolled')}</SelectItem>
                                <SelectItem value="applicant">{t('courses.statusApplicant')}</SelectItem>
                                <SelectItem value="dropped">{t('courses.statusDropped')}</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>

                      <div>
                        <Label htmlFor="roomId">{t('courses.registrationForm.room')}</Label>
                        <Controller
                          name="roomId"
                          control={control}
                          render={({ field }) => (
                            <Combobox
                              options={roomOptions}
                              value={field.value || ''}
                              onValueChange={field.onChange}
                              placeholder={t('courses.registrationForm.selectRoom')}
                              searchPlaceholder={t('courses.registrationForm.searchRoom')}
                              emptyText={t('courses.registrationForm.noRooms')}
                            />
                          )}
                        />
                      </div>
                    </div>

                    <div className="mt-4">
                      <CourseStudentPictureUpload
                        courseStudentId={student?.id}
                        organizationId={profile?.organization_id}
                        schoolId={profile?.default_school_id || null}
                        currentFileName={student?.picturePath || null}
                        onFileSelected={setSelectedPictureFile}
                        allowUploadWithoutStudent={!isEdit}
                      />
                    </div>
                  </TabsContent>

                  <TabsContent value="address" className="space-y-4 mt-0">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div>
                        <Label htmlFor="origProvince">{t('courses.registrationForm.originProvince')}</Label>
                        <Input
                          id="origProvince"
                          placeholder={t('courses.registrationForm.originProvince')}
                          {...register('origProvince')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="origDistrict">{t('courses.registrationForm.originDistrict')}</Label>
                        <Input
                          id="origDistrict"
                          placeholder={t('courses.registrationForm.originDistrict')}
                          {...register('origDistrict')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="origVillage">{t('courses.registrationForm.originVillage')}</Label>
                        <Input
                          id="origVillage"
                          placeholder={t('courses.registrationForm.originVillage')}
                          {...register('origVillage')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="currProvince">{t('courses.registrationForm.currentProvince')}</Label>
                        <Input
                          id="currProvince"
                          placeholder={t('courses.registrationForm.currentProvince')}
                          {...register('currProvince')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="currDistrict">{t('courses.registrationForm.currentDistrict')}</Label>
                        <Input
                          id="currDistrict"
                          placeholder={t('courses.registrationForm.currentDistrict')}
                          {...register('currDistrict')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="currVillage">{t('courses.registrationForm.currentVillage')}</Label>
                        <Input
                          id="currVillage"
                          placeholder={t('courses.registrationForm.currentVillage')}
                          {...register('currVillage')}
                        />
                      </div>
                      <div className="md:col-span-3">
                        <Label htmlFor="homeAddress">{t('courses.registrationForm.homeAddress')}</Label>
                        <Textarea
                          id="homeAddress"
                          placeholder={t('courses.registrationForm.homeAddressPlaceholder')}
                          {...register('homeAddress')}
                        />
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="guardian" className="space-y-4 mt-0">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <Label htmlFor="guardianName">{t('courses.registrationForm.guardianName')}</Label>
                        <Input
                          id="guardianName"
                          placeholder={t('courses.registrationForm.guardianNamePlaceholder')}
                          {...register('guardianName')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="guardianRelation">{t('courses.registrationForm.relation')}</Label>
                        <Input
                          id="guardianRelation"
                          placeholder={t('courses.registrationForm.relationPlaceholder')}
                          {...register('guardianRelation')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="guardianPhone">{t('courses.registrationForm.guardianPhone')}</Label>
                        <Input
                          id="guardianPhone"
                          placeholder={t('courses.registrationForm.guardianPhonePlaceholder')}
                          {...register('guardianPhone')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="isOrphan">{t('courses.registrationForm.orphanStatus')}</Label>
                        <Controller
                          name="isOrphan"
                          control={control}
                          render={({ field }) => (
                            <Select
                              value={field.value ? 'yes' : 'no'}
                              onValueChange={(val) => field.onChange(val === 'yes')}
                            >
                              <SelectTrigger>
                                <SelectValue placeholder={t('courses.registrationForm.selectStatus')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="no">{t('courses.registrationForm.hasParents')}</SelectItem>
                                <SelectItem value="yes">{t('courses.registrationForm.orphan')}</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>
                      <div>
                        <Label htmlFor="disabilityStatus">{t('courses.registrationForm.disabilityStatus')}</Label>
                        <Input
                          id="disabilityStatus"
                          placeholder={t('courses.registrationForm.disabilityStatusPlaceholder')}
                          {...register('disabilityStatus')}
                        />
                      </div>
                      <div>
                        <Label htmlFor="feeStatus">{t('courses.registrationForm.feeStatus')}</Label>
                        <Controller
                          name="feeStatus"
                          control={control}
                          render={({ field }) => (
                            <Select value={field.value} onValueChange={field.onChange}>
                              <SelectTrigger>
                                <SelectValue placeholder={t('courses.registrationForm.selectStatus')} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="waived">{t('courses.registrationForm.waived')}</SelectItem>
                                <SelectItem value="partial">{t('courses.registrationForm.partial')}</SelectItem>
                                <SelectItem value="pending">{t('courses.registrationForm.pending')}</SelectItem>
                                <SelectItem value="paid">{t('courses.registrationForm.paid')}</SelectItem>
                                <SelectItem value="installments">
                                  {t('courses.registrationForm.installments')}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>
                      <div>
                        <Label htmlFor="feeAmount">{t('courses.registrationForm.feeAmount')}</Label>
                        <Input
                          id="feeAmount"
                          type="number"
                          min={0}
                          step={0.01}
                          placeholder={t('courses.registrationForm.feeAmountPlaceholder')}
                          {...register('feeAmount', { valueAsNumber: true })}
                        />
                      </div>
                      <div className="md:col-span-2">
                        <Label htmlFor="notes">{t('courses.registrationForm.notes')}</Label>
                        <Textarea
                          id="notes"
                          placeholder={t('courses.registrationForm.notesPlaceholder')}
                          {...register('notes')}
                        />
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="documents" className="space-y-4 mt-0">
                    {isEdit && student ? (
                      <CourseStudentDocumentsPanel courseStudent={student} />
                    ) : (
                      <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                        {t('courses.registrationForm.documentsAfterSave')}
                      </div>
                    )}
                  </TabsContent>
                </div>
              </Tabs>

              <DialogFooter className="px-4 sm:px-6 pb-4 sm:pb-6 pt-3 sm:pt-4 flex-shrink-0 border-t bg-background">
                <div className="flex flex-col sm:flex-row gap-2 w-full">
                  <div className="flex gap-2 flex-1 order-2 sm:order-1">
                    {activeTab !== 'basic' && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          const currentIndex = FORM_TABS.indexOf(activeTab as (typeof FORM_TABS)[number]);
                          if (currentIndex > 0) {
                            setActiveTab(FORM_TABS[currentIndex - 1]);
                          }
                        }}
                        className="flex-1 sm:flex-initial text-sm"
                      >
                        {t('events.previous') || 'Previous'}
                      </Button>
                    )}
                    {activeTab !== lastTab && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          const tabs = isEdit ? FORM_TABS : FORM_TABS.filter((tab) => tab !== 'documents');
                          const currentIndex = tabs.indexOf(activeTab as (typeof FORM_TABS)[number]);
                          if (currentIndex < tabs.length - 1) {
                            setActiveTab(tabs[currentIndex + 1]);
                          } else if (!isEdit && activeTab === 'guardian') {
                            setActiveTab('documents');
                          }
                        }}
                        className="flex-1 sm:flex-initial text-sm"
                      >
                        {t('events.next') || 'Next'}
                      </Button>
                    )}
                  </div>
                  <div className="flex gap-2 order-1 sm:order-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onOpenChange(false)}
                      className="w-full sm:w-auto text-sm"
                    >
                      {t('courses.registrationForm.cancel') || t('events.cancel')}
                    </Button>
                    <Button
                      type="submit"
                      disabled={isSubmitting || createMutation.isPending || updateMutation.isPending}
                      className="w-full sm:w-auto sm:min-w-[150px] text-sm"
                    >
                      {isEdit
                        ? t('courses.registrationForm.updateStudent')
                        : t('courses.registrationForm.registerStudent')}
                    </Button>
                  </div>
                </div>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );
});

export default CourseStudentFormDialog;
