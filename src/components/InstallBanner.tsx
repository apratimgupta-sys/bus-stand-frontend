import { t } from 'i18next';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { useInstallStore, promptInstall } from '@/pwa/install';
import { Icon } from './Icon';
import { isFormRoute } from './UpdateBanner';

export const INSTALL_DISMISSED_KEY = 'busstand.installDismissedAt';
const HIDE_MS = 7 * 24 * 60 * 60 * 1000;

function recentlyDismissed(): boolean {
  try {
    const at = Number(localStorage.getItem(INSTALL_DISMISSED_KEY));
    return Number.isFinite(at) && at > 0 && Date.now() - at < HIDE_MS;
  } catch {
    return false;
  }
}

/**
 * Offers installation: a button where the browser allows a prompt (Chromium), the manual steps on
 * iPhone/iPad Safari. Hidden once installed, for 7 days after "Not now", and over entry forms.
 */
export function InstallBanner() {
  const { pathname } = useLocation();
  const { canPrompt, installed, platform } = useInstallStore();
  const [dismissed, setDismissed] = useState(recentlyDismissed);

  const offer = platform === 'ios' || (platform === 'chromium' && canPrompt);
  if (installed || dismissed || !offer || isFormRoute(pathname)) return null;

  const notNow = () => {
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
    } catch {
      /* storage blocked: hidden for this visit only */
    }
    setDismissed(true);
  };

  return (
    <div className="ds-banner ds-banner--info ds-banner--actions" role="status">
      <Icon name="bus" />
      <p className="app-banner-text">{platform === 'ios' ? t('install.ios') : t('install.text')}</p>
      <div className="ds-banner__actions">
        {platform === 'chromium' && (
          <button type="button" className="ds-btn ds-btn--primary ds-btn--sm" onClick={() => void promptInstall()}>
            {t('install.action')}
          </button>
        )}
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={notNow}>
          {t('install.later')}
        </button>
      </div>
    </div>
  );
}
