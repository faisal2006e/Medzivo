import { useMemo, useReducer, useState } from 'react';
import type { Column } from '@medicore/data-grid';
import { useTranslation } from 'react-i18next';
import { API } from '@/api/endpoints';
import { codeColumn, dateTimeColumn, openCell, openColumn, statusColumn, textColumn } from '@/components/grid/columns';
import { APPOINTMENT_STATUSES, statusSet } from '@/features/clinical/statuses';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import type { AppointmentStatus } from '@/types/api';
import { useFormat } from '@/utils/format';
import { AppointmentDialog, type AppointmentSeed } from './AppointmentDialog';
import { AppointmentDrawer } from './AppointmentDrawer';

interface AppointmentRow {
  id: number;
  status: AppointmentStatus;
  patientId: number;
  doctorId: number;
}

const REQUIRED_FIELDS = ['id', 'status', 'patientId', 'doctorId'];

/** The appointments grid with its dialogs: the list, and a patient's own. */
export function useAppointmentGrid({ withPatient }: { withPatient: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const phone = useMediaQuery('(max-width: 639px)');
  const [refreshToken, refresh] = useReducer((count: number) => count + 1, 0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [booking, setBooking] = useState<AppointmentSeed | null>(null);
  const columns = useMemo<Column[]>(() => {
    // On a phone the day, the time and the name leave room for the status: whether somebody has come.
    const when = phone
      ? dateTimeColumn('startsAt', t('appointments.when'), 165, {
          phoneWidth: 128,
          cellRenderer: (value: unknown) =>
            format.dayOf(value as string)?.slice(0, 4) === format.today().slice(0, 4)
              ? `${format.shortDate(value as string)}, ${format.time(value as string)}`
              : format.dateTime(value as string),
        })
      : dateTimeColumn('startsAt', t('appointments.when'), 165);
    const open = (row: AppointmentRow) => setOpenId(row.id);
    return [
      // The name opens the row's own record, as in every list; on the patient's own page the time does.
      ...(withPatient
        ? [when, openColumn<AppointmentRow>('patientName', t('fields.patient'), 200, open, { phoneWidth: 145 })]
        : [
            {
              ...when,
              cellRenderer: (value: unknown, row?: AppointmentRow) =>
                openCell<AppointmentRow>(open)(when.cellRenderer?.(value), row),
            },
          ]),
      statusColumn('status', t('common.status'), statusSet('appointments.statuses', APPOINTMENT_STATUSES), 145),
      textColumn('doctorName', t('fields.doctor'), 180),
      textColumn('reason', t('appointments.reason'), 260),
      ...(withPatient
        ? [
            textColumn('patientPhone', t('fields.phone'), 145),
            codeColumn('patientCode', t('fields.recordNumber'), 115, { visible: false }),
          ]
        : []),
      dateTimeColumn('checkedInAt', t('appointments.arrivedAt'), 165, { visible: false }),
      textColumn('branchName', t('fields.branch'), 150, { visible: !withPatient }),
      codeColumn('number', t('fields.number'), 130, { visible: false }),
    ];
  }, [t, withPatient, phone, format]);
  return {
    refresh,
    book: setBooking,
    dialogs: (
      <>
        {openId !== null ? (
          <AppointmentDrawer id={openId} onClose={() => setOpenId(null)} onChanged={refresh} />
        ) : null}
        {booking ? (
          <AppointmentDialog seed={booking} onClose={() => setBooking(null)} onSaved={refresh} />
        ) : null}
      </>
    ),
    grid: {
      gridId: 'appointments',
      apiUrl: API.APPOINTMENTS.LIST,
      columns,
      requiredFields: REQUIRED_FIELDS,
      refreshToken,
      exportFilename: 'appointments',
      onOpen: (row: { id: number }) => setOpenId(row.id),
    },
  };
}
