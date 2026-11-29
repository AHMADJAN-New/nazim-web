import { ScanLine } from 'lucide-react';
import { FormEvent, useMemo, useRef, useState } from 'react';

import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAttendanceSessions } from '@/hooks/useAttendance';
import { useCourseAttendanceSessions } from '@/hooks/useCourseAttendance';
import { useLanguage } from '@/hooks/useLanguage';
import { attendanceSessionsApi } from '@/lib/api/client';
import { formatDate } from '@/lib/utils';

type ScanStatus = 'present' | 'absent' | 'late' | 'excused' | 'sick' | 'leave';

interface ScanMark {
  kind: 'class' | 'course';
  session_id: string;
  session_label?: string | null;
  session_date: string;
  target: string;
  student_name?: string | null;
  status: string;
}

interface ScanResult {
  code: string;
  name: string;
  father_name?: string | null;
  admission_no?: string | null;
  marks: ScanMark[];
  scannedAt: Date;
}

const STATUS_OPTIONS: ScanStatus[] = ['present', 'absent', 'late', 'excused', 'sick', 'leave'];

export default function CombinedAttendance() {
  const { t } = useLanguage();
  const scanRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<ScanStatus>('present');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [latest, setLatest] = useState<ScanResult | null>(null);
  const [recent, setRecent] = useState<ScanResult[]>([]);

  const { sessions: classSessions = [] } = useAttendanceSessions({ status: 'open' }, true, 100);
  const courseQuery = useCourseAttendanceSessions();
  const courseSessions = Array.isArray(courseQuery.data) ? courseQuery.data : [];

  const openClassSessions = useMemo(
    () => classSessions.filter((session) => session.status === 'open'),
    [classSessions],
  );
  const openCourseSessions = useMemo(
    () => courseSessions.filter((session) => session.status === 'open'),
    [courseSessions],
  );

  const statusLabel = (value: string) => {
    const key = `attendancePage.status${value.charAt(0).toUpperCase()}${value.slice(1)}`;
    return t(key as 'attendancePage.statusPresent');
  };

  const scanErrorMessage = (message: string) => {
    if (message.includes('not found')) return t('attendanceCombined.studentNotFound');
    if (message.includes('No open')) return t('attendanceCombined.notInSession');
    return message || t('attendanceCombined.scanFailed');
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const scanned = code.trim();
    if (!scanned || submitting) return;

    setSubmitting(true);
    setError('');
    try {
      const response = await attendanceSessionsApi.combinedScan({
        code: scanned,
        status,
        note: note.trim() || undefined,
      });
      const result: ScanResult = {
        code: response.code,
        name: response.name,
        father_name: response.father_name,
        admission_no: response.admission_no,
        marks: response.marks,
        scannedAt: new Date(),
      };
      setLatest(result);
      setRecent((current) => [result, ...current].slice(0, 20));
      setCode('');
      setNote('');
    } catch (scanError) {
      const message = scanError instanceof Error ? scanError.message : '';
      setLatest(null);
      setError(scanErrorMessage(message));
    } finally {
      setSubmitting(false);
      scanRef.current?.focus();
    }
  };

  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-3xl overflow-x-hidden">
      <PageHeader
        title={t('attendanceCombined.title')}
        description={t('attendanceCombined.description')}
        icon={<ScanLine className="h-5 w-5" />}
        showDescriptionOnMobile
      />

      <Card>
        <CardContent className="pt-6 space-y-3">
          <p className="text-sm font-medium">{t('attendanceCombined.openSessions')}</p>
          {openClassSessions.length === 0 && openCourseSessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('attendanceCombined.noOpenSessions')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {openClassSessions.map((session) => {
                const names = (session.classes && session.classes.length > 0)
                  ? session.classes.map((item) => item.name)
                  : (session.className ? [session.className] : []);
                const label = [names.filter(Boolean).join(' + '), session.sessionLabel].filter(Boolean).join(' · ');
                return (
                  <Badge key={`class-${session.id}`} variant="default" className="max-w-full whitespace-normal">
                    {t('attendanceCombined.typeClass')}: {label || formatDate(session.sessionDate)}
                  </Badge>
                );
              })}
              {openCourseSessions.map((session) => {
                const names = (session.courses && session.courses.length > 0)
                  ? session.courses.map((course) => course.name)
                  : (session.course?.name ? [session.course.name] : []);
                const label = [names.filter(Boolean).join(' + '), session.session_title].filter(Boolean).join(' · ');
                return (
                  <Badge key={`course-${session.id}`} variant="secondary" className="max-w-full whitespace-normal">
                    {t('attendanceCombined.typeCourse')}: {label || formatDate(session.session_date)}
                  </Badge>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="combined-scan">{t('attendanceCombined.scanLabel')}</Label>
              <Input
                id="combined-scan"
                ref={scanRef}
                value={code}
                autoFocus
                autoComplete="off"
                onChange={(event) => setCode(event.target.value)}
                placeholder={t('attendanceCombined.scanPlaceholder')}
                className="h-12 text-base"
              />
              <p className="text-sm text-muted-foreground">{t('attendanceCombined.scanHint')}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t('attendanceCombined.status')}</Label>
                <Select value={status} onValueChange={(value) => setStatus(value as ScanStatus)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {STATUS_OPTIONS.map((option) => (
                      <SelectItem key={option} value={option}>
                        {statusLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="combined-note">{t('common.notes')}</Label>
                <Input
                  id="combined-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                />
              </div>
            </div>

            {error && <p className="text-sm text-destructive">{error}</p>}

            <Button type="submit" className="w-full sm:w-auto" disabled={submitting || !code.trim()}>
              {t('attendanceCombined.scanButton')}
            </Button>
          </form>
        </CardContent>
      </Card>

      {latest && (
        <Card>
          <CardContent className="pt-6 space-y-3">
            <div>
              <p className="text-lg font-semibold break-words">{latest.name}</p>
              {latest.father_name && (
                <p className="text-sm text-muted-foreground">
                  {t('common.fatherName')}: {latest.father_name}
                </p>
              )}
              {latest.admission_no && (
                <p className="text-sm text-muted-foreground">
                  {t('students.admissionNumber')}: {latest.admission_no}
                </p>
              )}
            </div>
            <p className="text-sm font-medium">{t('attendanceCombined.markedIn')}</p>
            <div className="space-y-2">
              {latest.marks.map((mark) => (
                <div key={mark.session_id + (mark.student_name || '')} className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge variant={mark.kind === 'class' ? 'default' : 'secondary'}>
                    {mark.kind === 'class' ? t('attendanceCombined.typeClass') : t('attendanceCombined.typeCourse')}
                  </Badge>
                  <span className="font-medium break-words">{mark.target || mark.student_name}</span>
                  {mark.session_label && <span className="text-muted-foreground">{mark.session_label}</span>}
                  <span className="text-muted-foreground">{formatDate(mark.session_date)}</span>
                  <span>{statusLabel(mark.status)}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {recent.length > 0 && (
        <Card>
          <CardContent className="pt-6 space-y-3">
            <p className="text-sm font-medium">{t('attendanceCombined.recentScans')}</p>
            <div className="space-y-2">
              {recent.map((scan) => (
                <div key={`${scan.code}-${scan.scannedAt.getTime()}`} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{scan.name}</span>
                  {scan.marks.map((mark) => (
                    <Badge key={`${scan.scannedAt.getTime()}-${mark.kind}-${mark.session_id}`} variant={mark.kind === 'class' ? 'default' : 'secondary'}>
                      {mark.kind === 'class' ? t('attendanceCombined.typeClass') : t('attendanceCombined.typeCourse')}
                      {mark.target ? `: ${mark.target}` : ''}
                    </Badge>
                  ))}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
