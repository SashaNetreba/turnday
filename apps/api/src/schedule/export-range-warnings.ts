import {
  checkExportRange,
  type CheckExportRangeInput,
  type LocalDate,
  type PlanningWeek,
} from '@turnday/domain';

/** What the manager should know about the dates the export was made with (R17). Always something to act on. */
export interface ExportRangeWarning {
  readonly level: 'WARNING';
  readonly code:
    | 'EXPORT_STARTS_TOO_LATE'
    | 'EXPORT_ENDS_TOO_EARLY'
    | 'EXPORT_FROM_CONTRADICTED'
    | 'EXPORT_TO_CONTRADICTED';
  readonly message: string;
}

/**
 * The domain's findings (R17) in the manager's words, each naming the date to use. Here and not in the CSV importer: an
 * import from the RezLynx API will need the same warnings.
 */
export function exportRangeWarnings(input: CheckExportRangeInput): ExportRangeWarning[] {
  const { range, week } = input;
  const { needed, startsTooLate, endsTooEarly, contradictsFrom, contradictsTo } =
    checkExportRange(input);
  const from = shown(range.from);
  const to = shown(range.to);
  const checkReport = 'and that the report is Residents, Predicted';

  return [
    ...(startsTooLate
      ? [
          warning(
            'EXPORT_STARTS_TOO_LATE',
            `The export starts on ${from}, so guests leaving ${missingDepartures(week, range.from)} are not in it and ` +
              `their cleanings are missing: export again from ${shown(needed.from)} or earlier`,
          ),
        ]
      : []),
    ...(endsTooEarly
      ? [
          warning(
            'EXPORT_ENDS_TOO_EARLY',
            `The export ends on ${to}, so arrivals from ${to} on are not in it and cleanings may be planned too late: ` +
              `export again to ${shown(needed.to)} or later`,
          ),
        ]
      : []),
    ...(contradictsFrom === undefined
      ? []
      : [
          warning(
            'EXPORT_FROM_CONTRADICTED',
            `${contradictsFrom.externalRef} leaves on ${shown(contradictsFrom.departureDate)}, but an export from ` +
              `${from} can't list it: check the "from" date, ${checkReport}`,
          ),
        ]),
    ...(contradictsTo === undefined
      ? []
      : [
          warning(
            'EXPORT_TO_CONTRADICTED',
            `${contradictsTo.externalRef} arrives on ${shown(contradictsTo.arrivalDate)}, but an export to ` +
              `${to} can't list it: check the "to" date, ${checkReport}`,
          ),
        ]),
  ];
}

const warning = (code: ExportRangeWarning['code'], message: string): ExportRangeWarning => ({
  level: 'WARNING',
  code,
  message,
});

/** R17: every departure from the week's start up to and including `from` is missing. */
const missingDepartures = ({ start }: PlanningWeek, from: LocalDate): string =>
  from === start ? `on ${shown(from)}` : `from ${shown(start)} to ${shown(from)}`;

/** `2026-12-06` → `06/12/2026`, as RezLynx shows dates. */
const shown = (date: LocalDate): string => date.split('-').reverse().join('/');
