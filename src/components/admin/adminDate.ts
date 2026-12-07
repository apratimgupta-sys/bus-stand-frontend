import { useSearchParams } from 'react-router';
import { istDate } from '@/core/businessDate';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The day in `?date=`: a real YYYY-MM-DD date no later than today (IST), else today. */
export function useAdminDate(): { date: string; today: string } {
  const [params] = useSearchParams();
  const today = istDate(new Date());
  const raw = params.get('date') ?? '';
  const valid = DATE.test(raw) && !Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) && new Date(`${raw}T00:00:00Z`).toISOString().startsWith(raw);
  return { date: valid && raw <= today ? raw : today, today };
}
