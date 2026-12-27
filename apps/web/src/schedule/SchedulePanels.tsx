import type { CleaningTask, Shortfall } from '@turnday/domain';

import { Badge } from '../components/Badge';
import { Card } from '../components/Card';
import { COTTAGE_TYPES, dayLabel, momentLabel, shortfallReasons } from './labels';
import { shortfallDay } from './week-days';

const cottage = (t: CleaningTask): string =>
  `Cottage ${String(t.cottageNumber)} · ${COTTAGE_TYPES[t.cottageType]}`;
const key = (t: CleaningTask): string => `${String(t.cottageNumber)}@${t.departureDate}`;

/** Every clean nobody can do, and why. When there is none it says so: an empty panel could mean "not loaded". */
export function ShortfallPanel({
  shortfall,
  maxShifts,
}: {
  shortfall: readonly Shortfall[];
  maxShifts: number;
}) {
  const reasons = shortfallReasons(maxShifts);
  return (
    <Card title="Shortfall">
      {shortfall.length === 0 && <p className="panel-empty">No shortfall this week</p>}
      {shortfall.map((s) => (
        <article key={key(s.task)} className="shortfall">
          <div className="shortfall-head">
            <Badge kind="code">{s.reason}</Badge> <span>{dayLabel(shortfallDay(s))}</span>
          </div>{' '}
          <h3>{cottage(s.task)}</h3>{' '}
          <div className="shortfall-window">
            Guests out {momentLabel(s.task.earliestStart)} →{' '}
            {s.task.deadline === undefined
              ? 'no next arrival known'
              : `next guests ${momentLabel(s.task.deadline)}`}
          </div>{' '}
          <p>{reasons[s.reason]}</p>
        </article>
      ))}
    </Card>
  );
}

/** The cleans that wait for next week (R5g). */
export function CarriedOverPanel({ tasks }: { tasks: readonly CleaningTask[] }) {
  return (
    <Card title="Carried over to next week">
      {tasks.length === 0 && <p className="panel-empty">Nothing carried over to next week</p>}
      {tasks.map((t) => (
        <article key={key(t)} className="carried">
          <h3>{cottage(t)}</h3> → {dayLabel(t.plannedDate)}{' '}
          <div className="carried-next">
            {t.deadline === undefined
              ? 'No next arrival known'
              : `Next guests arrive ${momentLabel(t.deadline)}`}
          </div>
        </article>
      ))}
    </Card>
  );
}
