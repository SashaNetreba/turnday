import type { Assignment, CleaningTask, Shortfall, WeekSchedule } from '@turnday/domain';
import { useState, type CSSProperties, type SubmitEvent } from 'react';

import { PageShell } from './components/PageShell';

/** What `POST /api/schedule` returns: the schedule and what the manager should know about the import. */
type ScheduleResponse = WeekSchedule & { readonly importWarnings: readonly ImportWarning[] };
/** The part of an import warning this page shows. */
interface ImportWarning {
  readonly level: 'WARNING' | 'NOTE';
  readonly message: string;
  /** Only on a warning about a booking without a cottage (R29). */
  readonly booking?: BookingWithoutCottage;
}
interface BookingWithoutCottage {
  readonly externalRef: string;
  readonly arrivalDate: string;
  readonly departureDate: string;
  readonly roomType: string;
}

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
      <h1>Weekly cleaning schedule</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          RezLynx Guest List CSV <input type="file" name="file" accept=".csv,text/csv" required />
        </label>
        <label>
          Export from{' '}
          <input type="date" name="exportFrom" aria-describedby="export-hint" required />
        </label>
        <label>
          Export to <input type="date" name="exportTo" aria-describedby="export-hint" required />
        </label>
        <p id="export-hint">The dates you chose in RezLynx (Residents, Predicted)</p>
        <label>
          Week starting (Monday) <input type="date" name="weekStart" required />
        </label>
        <button type="submit" disabled={busy}>
          Show schedule
        </button>
      </form>
      {error !== undefined && <p role="alert">{error}</p>}
      {schedule !== undefined && (
        <>
          <NoCottageAlert
            bookings={schedule.importWarnings.flatMap((w) => (w.booking ? [w.booking] : []))}
          />
          <Messages title="Import warnings" level="WARNING" from={schedule.importWarnings} />
          <Messages title="Import notes" level="NOTE" from={schedule.importWarnings} />
          <Schedule schedule={schedule} />
        </>
      )}
    </PageShell>
  );
}

/** Dark red on pale red. The heading says what is wrong in words, so nothing depends on the colour. */
const ALERT_STYLE: CSSProperties = {
  border: '4px solid #b00020',
  background: '#fdecea',
  color: '#7a0012',
  fontSize: '1.25rem',
  padding: '0 1rem',
  margin: '1rem 0',
};

/** R29: bookings without a cottage, above everything else; nothing at all when there are none. */
function NoCottageAlert({ bookings }: { bookings: readonly BookingWithoutCottage[] }) {
  if (bookings.length === 0) return null;
  return (
    <section role="alert" style={ALERT_STYLE}>
      <h2>
        {bookings.length === 1
          ? '1 booking has no cottage'
          : `${String(bookings.length)} bookings have no cottage`}
      </h2>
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
    </section>
  );
}

/** The import messages of one level, without those in the alert; nothing at all when there are none. */
function Messages({
  title,
  level,
  from,
}: {
  title: string;
  level: ImportWarning['level'];
  from: readonly ImportWarning[];
}) {
  const messages = from
    .filter((w) => w.level === level && w.booking === undefined)
    .map((w) => w.message);
  if (messages.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <ul aria-label={title}>
        {messages.map((message) => (
          <li key={message}>{message}</li>
        ))}
      </ul>
    </section>
  );
}

function Schedule({ schedule }: { schedule: WeekSchedule }) {
  return (
    <>
      <table>
        <caption>Assignments</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Cottage</th>
            <th scope="col">Type</th>
            <th scope="col">Housekeeper</th>
            <th scope="col">Notes</th>
          </tr>
        </thead>
        <tbody>
          {schedule.assignments.map((a) => (
            <tr key={taskKey(a.task)}>
              <td>{dayLabel(a.task.plannedDate)}</td>
              <td>{a.task.cottageNumber}</td>
              <td>{a.task.cottageType}</td>
              <td>{a.housekeeperIds.join(', ')}</td>
              <td>{notes(a)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table>
        <caption>Carried over to next week</caption>
        <thead>
          <tr>
            <th scope="col">Cottage</th>
            <th scope="col">Planned for</th>
          </tr>
        </thead>
        <tbody>
          {schedule.carriedOver.map((t) => (
            <tr key={taskKey(t)}>
              <td>{t.cottageNumber}</td>
              <td>{dayLabel(t.plannedDate)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <table>
        <caption>Shortfall</caption>
        <thead>
          <tr>
            <th scope="col">Cottage</th>
            <th scope="col">Departure</th>
            <th scope="col">Reason</th>
          </tr>
        </thead>
        <tbody>
          {schedule.shortfall.map((s: Shortfall) => (
            <tr key={taskKey(s.task)}>
              <td>{s.task.cottageNumber}</td>
              <td>{dayLabel(s.task.departureDate)}</td>
              <td>{s.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

const taskKey = (t: CleaningTask): string => `${String(t.cottageNumber)}@${t.departureDate}`;

/** The task's flags as the API returns them — display only, nothing is computed here. */
function notes(a: Assignment): string {
  return [
    a.task.deferred && 'deferred',
    a.task.tight && 'tight',
    a.task.atRisk && 'at risk',
    a.needsReserveCall && 'reserve call',
  ]
    .filter((n) => n !== false)
    .join(', ');
}

/** `2026-11-13` → `Fri 13 Nov`. A calendar date: formatted in UTC so the browser's zone can't shift the day. */
function dayLabel(date: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
    .format(new Date(`${date}T00:00:00Z`))
    .replace(',', '');
}
