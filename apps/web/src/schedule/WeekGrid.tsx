import type { CleaningTask } from '@turnday/domain';
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';

import { Badge } from '../components/Badge';
import { COTTAGE_TYPES, dayLabel, longDayLabel, windowLabel } from './labels';
import type { ScheduleResponse } from './response';
import { weekDays, type WeekDay } from './week-days';

/**
 * The week as in docs/design/mockups/manager-week-v2: housekeepers in rows, days in columns. A real table, so that a screen
 * reader names the person and the day before each cell. Text parts are separated by spaces for the same reason.
 */
export function WeekGrid({ schedule }: { schedule: ScheduleResponse }) {
  const days = weekDays(schedule);
  const { team, maxShifts } = schedule;
  const people = [...team.filter((m) => !m.reserve), ...team.filter((m) => m.reserve)];
  const notCovered = schedule.shortfall.length;
  return (
    <div className="week">
      <ScrollBox>
        <table className="week-grid">
          <caption className="visually-hidden">Cleaning schedule</caption>
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>
                Housekeeper
              </th>
              {days.map(({ date }) => (
                <th key={date} scope="col" className="week-day">
                  <span aria-hidden="true">{dayLabel(date)}</span>
                  <span className="visually-hidden">{longDayLabel(date)}</span>
                </th>
              ))}
            </tr>
            {/* A row of its own: inside the column header it would be read out before every cell. */}
            <tr>
              {days.map((day) => (
                <DayStrip key={day.date} day={day} />
              ))}
            </tr>
          </thead>
          <tbody>
            {people.map(({ id, reserve }) => {
              const cleans = days.map(({ covered }) =>
                covered.filter((a) => a.housekeeperIds.includes(id)),
              );
              return (
                <tr key={id} className={reserve ? 'week-reserve' : undefined}>
                  <RowHeader
                    name={`${reserve ? 'Reserve' : 'Housekeeper'} ${id}`}
                    note={
                      reserve
                        ? 'Called only when needed'
                        : `${String(cleans.flat().length)} / ${String(maxShifts)} shifts` // one clean a day (R9)
                    }
                  />
                  {days.map(({ date }, i) => (
                    <td key={date}>
                      {cleans[i]?.map(({ task, needsReserveCall }) => (
                        <Clean key={taskKey(task)} task={task} day={date} dashed={reserve}>
                          {needsReserveCall && <Badge kind="reserve">Reserve call</Badge>}
                        </Clean>
                      ))}
                      {cleans[i]?.length === 0 && <span className="week-empty">—</span>}
                    </td>
                  ))}
                </tr>
              );
            })}
            <tr className={notCovered > 0 ? 'week-not-covered' : undefined}>
              <RowHeader name="Not covered" note={`${count(notCovered)} without a person`} />
              {days.map((day) => (
                <td key={day.date}>
                  {day.notCovered.map(({ task, reason }) => (
                    <Clean key={taskKey(task)} task={task} day={day.date} notCovered>
                      <Badge kind="code">{reason}</Badge>
                    </Clean>
                  ))}
                  {day.carriedOver.map((task) => (
                    <div key={taskKey(task)} className="clean clean--carried">
                      <span>
                        <CottageNumber task={task} /> → {dayLabel(task.plannedDate)}
                      </span>{' '}
                    </div>
                  ))}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </ScrollBox>
      <Legend />
    </div>
  );
}

/** The grid's own box: on a page too narrow for the week it scrolls, with a shadow on the right while more days follow. */
function ScrollBox({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const more = useMoreToTheRight(box);
  return (
    <div className="week-frame">
      {/* Focusable, so that the box can be scrolled with the keyboard. */}
      <div
        ref={box}
        className="week-scroll"
        role="region"
        aria-label="Cleaning schedule, scrolls sideways"
        tabIndex={0}
      >
        {children}
      </div>
      {more && <div className="week-more" aria-hidden="true" />}
    </div>
  );
}

/** Whether part of the content is still hidden on the right; follows scrolling and the box's size. */
function useMoreToTheRight(ref: RefObject<HTMLElement | null>): boolean {
  const [more, setMore] = useState(false);
  useEffect(() => {
    const box = ref.current;
    if (box === null) return;
    const update = (): void => {
      setMore(box.scrollWidth - box.clientWidth - box.scrollLeft > 1);
    };
    const size = new ResizeObserver(update); // also calls once at the start
    size.observe(box);
    box.addEventListener('scroll', update, { passive: true });
    return () => {
      size.disconnect();
      box.removeEventListener('scroll', update);
    };
  }, [ref]);
  return more;
}

/** The name alone is the header; the note is its description, so it isn't repeated with every cell. */
function RowHeader({ name, note }: { name: string; note: string }) {
  const id = useId();
  return (
    <th scope="row" aria-labelledby={`${id}-name`} aria-describedby={`${id}-note`}>
      <div id={`${id}-name`} className="week-name">
        {name}
      </div>
      <div id={`${id}-note`} className="week-note">
        {note}
      </div>
    </th>
  );
}

/** The day's cottages at a glance. Carried-over cleans aren't due that day, so they don't count. */
function DayStrip({ day }: { day: WeekDay }) {
  const { covered, notCovered, carriedOver } = day;
  const chips = [
    ...covered.map(({ task }) => ({ task, state: 'covered' })),
    ...notCovered.map(({ task }) => ({ task, state: 'not covered' })),
    ...carriedOver.map((task) => ({ task, state: 'carried over' })),
  ].sort((a, b) => a.task.cottageNumber - b.task.cottageNumber);
  return (
    <td className="week-strip">
      <div className="week-note">{stripNote(day)}</div>{' '}
      <div className="week-chips">
        {chips.map(({ task, state }) => (
          <span
            key={taskKey(task)}
            className={`chip chip--${state.replace(' ', '-')}`}
            title={`Cottage ${String(task.cottageNumber)}: ${state}`}
          >
            {task.cottageNumber}
            <span className="visually-hidden"> {state} </span>
          </span>
        ))}
      </div>
    </td>
  );
}

function Clean({
  task,
  day,
  dashed = false,
  notCovered = false,
  children,
}: {
  task: CleaningTask;
  day: string;
  dashed?: boolean;
  notCovered?: boolean;
  children?: ReactNode;
}) {
  const state = notCovered
    ? ' clean--not-covered'
    : task.atRisk
      ? ' clean--at-risk'
      : task.tight
        ? ' clean--tight'
        : '';
  return (
    <div className={`clean${dashed ? ' clean--reserve' : ''}${state}`}>
      <div className="clean-head">
        <CottageNumber task={task} />{' '}
        <span className="clean-type">{COTTAGE_TYPES[task.cottageType]}</span>
      </div>{' '}
      <div className="clean-window">{windowLabel(task, day)}</div>{' '}
      {/* At risk is always tight as well (R5b): the stronger word is enough. */}
      {task.atRisk ? (
        <Badge kind="at-risk">At risk</Badge>
      ) : (
        task.tight && <Badge kind="tight">Tight</Badge>
      )}{' '}
      {task.deferred && !notCovered && <Badge kind="neutral">Deferred</Badge>} {children}{' '}
    </div>
  );
}

function CottageNumber({ task }: { task: CleaningTask }) {
  return (
    <>
      <span className="visually-hidden">cottage </span>
      <span className="clean-number">{task.cottageNumber}</span>
    </>
  );
}

function Legend() {
  return (
    <div className="week-legend" role="note" aria-label="Legend">
      <span>Window: guests out → next guests in</span>
      <span className="legend-tight">Tight: no spare time</span>
      <span className="legend-at-risk">At risk: window shorter than one person needs</span>
      <span>Deferred: done on a later day than the guests leave</span>
      <span className="legend-reserve">Dashed purple: reserve</span>
      <span className="legend-chip">
        <span className="chip chip--covered chip--sample" /> covered
      </span>
      <span className="legend-chip">
        <span className="chip chip--not-covered chip--sample" /> not covered
      </span>
      <span className="legend-chip">
        <span className="chip chip--carried-over chip--sample" /> carried over to next week
      </span>
    </div>
  );
}

/** `6 of 8 covered`, `No cleans due`, `No cleans due · 1 carried over` */
function stripNote({ covered, notCovered, carriedOver }: WeekDay): string {
  const due = covered.length + notCovered.length;
  if (due > 0) return `${String(covered.length)} of ${String(due)} covered`;
  if (carriedOver.length === 0) return 'No cleans due';
  return `No cleans due · ${String(carriedOver.length)} carried over`;
}

const count = (cleans: number): string => `${String(cleans)} ${cleans === 1 ? 'clean' : 'cleans'}`;

const taskKey = (t: CleaningTask): string => `${String(t.cottageNumber)}@${t.departureDate}`;
