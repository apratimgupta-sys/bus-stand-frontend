import { createContext } from 'react';

/** The words of the offline notice: the admin screens' unless a screen gives its own. */
export const OfflineText = createContext<'admin.needsInternet' | 'settings.needsInternet'>('admin.needsInternet');
