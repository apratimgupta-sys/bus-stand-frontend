import { t } from 'i18next';
import type { AdminFailure } from '@/repos/adminRepo';

/** Message for a failed admin change. `conflict` and `validation` are worded by the caller. */
export function failureText(failure: AdminFailure, words: { conflict: string; validation: string }): string {
  switch (failure) {
    case 'offline':
      return t('admin.needsInternet');
    case 'conflict':
      return words.conflict;
    case 'validation':
      return words.validation;
    default:
      return t('admin.saveFailed');
  }
}
