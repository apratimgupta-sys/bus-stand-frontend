import { useState } from 'react';
import { RouterProvider } from 'react-router';
import { AppProviders } from '@/app/AppProviders';
import { createAppRouter } from '@/app/router';
import { useLanguageStore } from '@/i18n/language';

export default function App() {
  const [router] = useState(createAppRouter);
  const language = useLanguageStore((s) => s.language);
  return (
    <AppProviders>
      {/* The key remounts the screens on a language change, so every t() is read again. Syncing lives above it. */}
      <RouterProvider key={language} router={router} />
    </AppProviders>
  );
}
