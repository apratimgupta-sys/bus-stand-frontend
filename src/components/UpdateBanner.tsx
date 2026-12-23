import { t } from 'i18next';
import { useUpdateStore } from '@/pwa/updateStore';

/** Screens where a half-typed form would be lost to a reload: the banner stays away from them. */
const FORM_ROUTES: readonly RegExp[] = [
  /^\/entry\/new\/?$/,
  /^\/entry\/[^/]+\/edit\/?$/,
  /^\/bus\/new\/?$/,
  /^\/pass\/new\/?$/,
  /^\/admin\/entry\/[^/]+\/?$/,
];

export const isFormRoute = (pathname: string): boolean => FORM_ROUTES.some((r) => r.test(pathname));

/**
 * Offers the waiting version. Never updates on its own, and is not shown over an entry form
 * (it appears again on the next screen), so a tap can never reload a half-typed form.
 */
export function UpdateBanner({ pathname = '' }: { pathname?: string }) {
  const needRefresh = useUpdateStore((s) => s.needRefresh);
  const updateSW = useUpdateStore((s) => s.updateSW);
  if (!needRefresh || isFormRoute(pathname)) return null;
  return (
    <div className="ds-banner ds-banner--info app-notice" role="status">
      <span className="app-grow">{t('update.ready')}</span>
      <button type="button" className="ds-btn ds-btn--primary ds-btn--sm" onClick={() => void updateSW?.()}>
        {t('update.action')}
      </button>
    </div>
  );
}
