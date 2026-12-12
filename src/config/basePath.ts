/**
 * The build's base path from VITE_BASE_PATH: `/` when unset, otherwise with a slash at each end
 * (`bus-mis` and `/bus-mis` both give `/bus-mis/`). Read by vite.config.ts.
 */
export function basePath(value: string | undefined): string {
  const trimmed = (value ?? '').trim().replace(/^\/+|\/+$/g, '');
  return trimmed === '' ? '/' : `/${trimmed}/`;
}
