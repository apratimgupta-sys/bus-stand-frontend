import { t } from 'i18next';

/** The empty state that replaces a chart: words, no axes, no empty frame. */
export function ChartEmpty({ text }: { text?: string }) {
  return (
    <p className="ds-chartcard__empty" role="status">
      {text ?? t('chart.empty')}
    </p>
  );
}
