import { format } from 'date-fns';
import { Plus, ScanLine, Trash2, UserCheck } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { PageHeader } from '@/components/layout/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CalendarDatePicker } from '@/components/ui/calendar-date-picker';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { LoadingSpinner } from '@/components/ui/loading';
import { useLanguage } from '@/hooks/useLanguage';
import {
  useCloseStaffAttendanceSession,
  useCreateStaffAttendanceSession,
  useDeleteStaffAttendanceSession,
  useMarkStaffAttendance,
  useScanStaffAttendance,
  useStaffAttendanceRoster,
  useStaffAttendanceSessions,
  type StaffAttendanceStatus,
} from '@/hooks/useStaffAttendance';
import { dateToLocalYYYYMMDD, parseLocalDate } from '@/lib/dateUtils';
import { showToast } from '@/lib/toast';
import { formatDate } from '@/lib/utils';

const STATUSES: StaffAttendanceStatus[] = ['present', 'absent', 'late', 'leave'];

export default function StaffAttendance() {
  const { t } = useLanguage();
  const { data: sessions = [], isLoading } = useStaffAttendanceSessions();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [sessionDate, setSessionDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [method, setMethod] = useState<'manual' | 'barcode'>('manual');
  const [remarks, setRemarks] = useState('');
  const [draft, setDraft] = useState<Record<string, StaffAttendanceStatus>>({});
  const [cardCode, setCardCode] = useState('');
  const scanRef = useRef<HTMLInputElement | null>(null);

  const selected = sessions.find((session) => session.id === selectedId) ?? null;
  const { data: roster = [], isLoading: rosterLoading } = useStaffAttendanceRoster(selectedId);
  const createSession = useCreateStaffAttendanceSession();
  const markAttendance = useMarkStaffAttendance();
  const scanAttendance = useScanStaffAttendance();
  const closeSession = useCloseStaffAttendanceSession();
  const deleteSession = useDeleteStaffAttendanceSession();

  useEffect(() => {
    const next: Record<string, StaffAttendanceStatus> = {};
    roster.forEach((row) => {
      if (row.status) next[row.id] = row.status;
    });
    setDraft(next);
  }, [roster]);

  const markedCount = useMemo(
    () => roster.filter((row) => draft[row.id] || row.status).length,
    [draft, roster],
  );

  const statusLabel = (status: StaffAttendanceStatus) => {
    if (status === 'present') return t('staff.attendance.present');
    if (status === 'absent') return t('staff.attendance.absent');
    if (status === 'late') return t('staff.attendance.late');
    return t('staff.attendance.leave');
  };

  const handleCreate = async () => {
    if (!sessionDate) {
      showToast.error('staff.attendance.sessionRequired');
      return;
    }
    const created = await createSession.mutateAsync({
      session_date: sessionDate,
      method,
      remarks: remarks || null,
    });
    const session = created as { id?: string };
    if (session.id) setSelectedId(session.id);
    setCreateOpen(false);
    setRemarks('');
  };

  const handleSave = async () => {
    if (!selectedId) return;
    const records = Object.entries(draft).map(([staffId, status]) => ({
      staff_id: staffId,
      status,
    }));
    if (records.length === 0) return;
    await markAttendance.mutateAsync({ id: selectedId, records });
  };

  const handleScan = async () => {
    if (!selectedId || !cardCode.trim()) return;
    try {
      await scanAttendance.mutateAsync({ id: selectedId, code: cardCode.trim() });
      showToast.success('staff.attendance.scanSuccess');
      setCardCode('');
      scanRef.current?.focus();
    } catch {
      setCardCode('');
      scanRef.current?.focus();
    }
  };

  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl overflow-x-hidden">
      <PageHeader
        title={t('staff.attendance.title')}
        description={t('staff.attendance.description')}
        icon={<UserCheck className="h-5 w-5" />}
        primaryAction={{
          label: t('staff.attendance.newSession'),
          onClick: () => setCreateOpen(true),
          icon: <Plus className="h-4 w-4" />,
        }}
      />

      <div className="grid gap-4 grid-cols-1 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>{t('staff.attendance.sessions')}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {isLoading ? <LoadingSpinner /> : null}
            {!isLoading && sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('staff.attendance.noSessions')}</p>
            ) : null}
            {sessions.map((session) => (
              <button
                key={session.id}
                type="button"
                onClick={() => setSelectedId(session.id)}
                className={`w-full rounded-md border p-3 text-start ${selectedId === session.id ? 'border-primary bg-muted/40' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{formatDate(session.session_date)}</span>
                  <Badge variant="outline">
                    {session.status === 'closed' ? t('staff.attendance.closed') : t('staff.attendance.open')}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  {session.method === 'barcode' ? t('staff.attendance.card') : t('staff.attendance.manual')}
                  {' · '}
                  {session.records_count ?? 0} {t('staff.attendance.marked')}
                </p>
              </button>
            ))}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>{t('staff.attendance.roster')}</CardTitle>
            {selected && selected.status === 'open' ? (
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => closeSession.mutate(selected.id)}>
                  {t('staff.attendance.closeSession')}
                </Button>
                <Button type="button" variant="ghost" size="icon" aria-label={t('staff.attendance.deleteSession')} onClick={() => {
                  if (window.confirm(t('staff.attendance.deleteConfirm'))) {
                    deleteSession.mutate(selected.id);
                    setSelectedId(null);
                  }
                }}>
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            ) : null}
          </CardHeader>
          <CardContent>
            {!selected ? (
              <p className="text-sm text-muted-foreground">{t('staff.attendance.selectSession')}</p>
            ) : rosterLoading ? (
              <LoadingSpinner />
            ) : (
              <Tabs defaultValue={selected.method === 'barcode' ? 'card' : 'manual'}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="manual">{t('staff.attendance.manual')}</TabsTrigger>
                  <TabsTrigger value="card" className="flex items-center gap-2">
                    <ScanLine className="h-4 w-4" />
                    <span className="hidden sm:inline">{t('staff.attendance.card')}</span>
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="manual" className="space-y-3">
                  {roster.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('staff.attendance.emptyRoster')}</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>{t('staff.attendance.name')}</TableHead>
                            <TableHead>{t('staff.attendance.employeeId')}</TableHead>
                            <TableHead>{t('staff.attendance.status')}</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {roster.map((row) => (
                            <TableRow key={row.id}>
                              <TableCell>
                                <p className="font-medium">{row.full_name}</p>
                                <p className="text-xs text-muted-foreground">{row.position || row.staff_code || ''}</p>
                              </TableCell>
                              <TableCell className="font-mono text-xs">{row.employee_id || row.card_number || '—'}</TableCell>
                              <TableCell>
                                <Select
                                  value={draft[row.id] || ''}
                                  onValueChange={(value) => setDraft((current) => ({ ...current, [row.id]: value as StaffAttendanceStatus }))}
                                  disabled={selected.status === 'closed'}
                                >
                                  <SelectTrigger className="w-[140px]">
                                    <SelectValue placeholder={t('staff.attendance.status')} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {STATUSES.map((status) => (
                                      <SelectItem key={status} value={status}>{statusLabel(status)}</SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  <p className="text-sm text-muted-foreground">{t('staff.attendance.marked')}: {markedCount}</p>
                  <Button type="button" onClick={handleSave} disabled={selected.status === 'closed' || markAttendance.isPending}>
                    {t('staff.attendance.save')}
                  </Button>
                </TabsContent>
                <TabsContent value="card" className="space-y-3">
                  <Label htmlFor="staff-card">{t('staff.attendance.cardPrompt')}</Label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      id="staff-card"
                      ref={scanRef}
                      value={cardCode}
                      onChange={(event) => setCardCode(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          void handleScan();
                        }
                      }}
                      placeholder={t('staff.attendance.cardPrompt')}
                      disabled={selected.status === 'closed'}
                      autoFocus
                    />
                    <Button type="button" onClick={() => void handleScan()} disabled={selected.status === 'closed' || scanAttendance.isPending}>
                      <ScanLine className="h-4 w-4" />
                      <span className="hidden sm:inline ms-2">{t('staff.attendance.card')}</span>
                    </Button>
                  </div>
                  <div className="overflow-x-auto">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>{t('staff.attendance.name')}</TableHead>
                          <TableHead>{t('staff.attendance.cardNumber')}</TableHead>
                          <TableHead>{t('staff.attendance.status')}</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {roster.filter((row) => row.status).map((row) => (
                          <TableRow key={row.id}>
                            <TableCell>{row.full_name}</TableCell>
                            <TableCell className="font-mono text-xs">{row.card_number || row.employee_id || row.staff_code || '—'}</TableCell>
                            <TableCell>{row.status ? statusLabel(row.status) : '—'}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </TabsContent>
              </Tabs>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('staff.attendance.newSession')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>{t('staff.attendance.sessionDate')}</Label>
              <CalendarDatePicker
                date={sessionDate ? parseLocalDate(sessionDate) : undefined}
                onDateChange={(date) => setSessionDate(date ? dateToLocalYYYYMMDD(date) : '')}
              />
            </div>
            <div>
              <Label>{t('staff.attendance.method')}</Label>
              <Select value={method} onValueChange={(value) => setMethod(value as 'manual' | 'barcode')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="manual">{t('staff.attendance.manual')}</SelectItem>
                  <SelectItem value="barcode">{t('staff.attendance.card')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="staff-attendance-notes">{t('staff.attendance.notes')}</Label>
              <Textarea id="staff-attendance-notes" value={remarks} onChange={(event) => setRemarks(event.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>{t('common.cancel')}</Button>
            <Button type="button" onClick={() => void handleCreate()} disabled={createSession.isPending}>
              {t('staff.attendance.create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
