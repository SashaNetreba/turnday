import { useState, type SubmitEvent } from 'react';

import { Alert } from './components/Alert';
import { Button } from './components/Button';
import { Card } from './components/Card';
import { Field } from './components/Field';
import { PageShell } from './components/PageShell';
import { dayLabel, rangeLabel } from './schedule/labels';
import type { BookingWithoutCottage, ImportWarning, ScheduleResponse } from './schedule/response';
import { CarriedOverPanel, ShortfallPanel } from './schedule/SchedulePanels';
import { WeekGrid } from './schedule/WeekGrid';

/** One page (ADR 0006): upload the RezLynx export, pick the week, see the schedule. No domain logic here (ADR 0001). */
export function App() {
  const [schedule, setSchedule] = useState<ScheduleResponse>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    setSchedule(undefined);
    try {
      const res = await fetch('/api/schedule', { method: 'POST', body: form });
      const body: unknown = await res.json();
      if (res.ok) setSchedule(body as ScheduleResponse);
      else setError((body as { message: string }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageShell>
      <h1>{pageTitle(schedule)}</h1>
      <Card>
        <form className="upload-form" onSubmit={(e) => void submit(e)}>
          <Field
            label="RezLynx Guest List CSV"
            type="file"
            name="file"
            accept=".csv,text/csv"
            required
          />
          <div className="upload-export">
            <Field
              label="Export from"
              type="date"
              name="exportFrom"
              aria-describedby="export-hint"
              required
            />
            <Field
              label="Export to"
              type="date"
              name="exportTo"
              aria-describedby="export-hint"
              required
            />
            <p id="export-hint">The dates you chose in RezLynx (Residents, Predicted)</p>
          </div>
          <Field label="Week starting (Monday)" type="date" name="weekStart" required />
          <Button type="submit" disabled={busy}>
            Show schedule
          </Button>
        </form>
      </Card>
      {error !== undefined && (
        <Alert kind="danger">
          <p>{error}</p>
        </Alert>
      )}
      {schedule !== undefined && (
        <>
          <NoCottageAlert
            bookings={schedule.importWarnings.flatMap((w) => (w.booking ? [w.booking] : []))}
          />
          <Messages
            title="Import warnings"
            level="WARNING"
            kind="warning"
            from={schedule.importWarnings}
          />
          <Messages title="Import notes" level="NOTE" kind="info" from={schedule.importWarnings} />
          <div className="schedule">
            <WeekGrid schedule={schedule} />
            <div className="schedule-panels">
              <ShortfallPanel shortfall={schedule.shortfall} maxShifts={schedule.maxShifts} />
              <CarriedOverPanel tasks={schedule.carriedOver} />
            </div>
          </div>
        </>
      )}
    </PageShell>
  );
}

/** R29: bookings without a cottage, above everything else; nothing at all when there are none. */
function NoCottageAlert({ bookings }: { bookings: readonly BookingWithoutCottage[] }) {
  if (bookings.length === 0) return null;
  const title =
    bookings.length === 1
      ? '1 booking has no cottage'
      : `${String(bookings.length)} bookings have no cottage`;
  return (
    <Alert kind="danger" title={title} large>
      <ul>
        {bookings.map((b) => (
          <li key={b.externalRef}>
            {b.externalRef}: {dayLabel(b.arrivalDate)} – {dayLabel(b.departureDate)}
            {b.roomType !== '' && `, ${b.roomType}`}
          </li>
        ))}
      </ul>
      <p>
        Their cleaning is not in this schedule, and a cottage one of these guests will arrive in may
        be cleaned too late. Allocate a cottage in RezLynx and import again.
      </p>
    </Alert>
  );
}

/** The import messages of one level, without those in the alert; nothing at all when there are none. */
function Messages({
  title,
  level,
  kind,
  from,
}: {
  title: string;
  level: ImportWarning['level'];
  kind: 'warning' | 'info';
  from: readonly ImportWarning[];
}) {
  const messages = from
    .filter((w) => w.level === level && w.booking === undefined)
    .map((w) => w.message);
  if (messages.length === 0) return null;
  return (
    <Alert kind={kind} title={title}>
      <ul aria-label={title}>
        {messages.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    </Alert>
  );
}

/** Names the week once there is a schedule. */
function pageTitle(schedule: ScheduleResponse | undefined): string {
  const first = schedule?.days.at(0);
  const last = schedule?.days.at(-1);
  if (first === undefined || last === undefined) return 'Weekly cleaning schedule';
  return `Week of ${rangeLabel(first.date, last.date)}`;
}
