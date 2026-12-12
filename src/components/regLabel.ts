import { t } from 'i18next';

/** A pass's registration as shown on screen: "No number" for a pass saved without one. */
export function regLabel(reg: string | null): string {
  return reg ?? t('pass.noNumber');
}
