// Stands in for the plugin's virtual module in tests, which mock it with vi.mock.
export const registerSW = (): ((reload?: boolean) => Promise<void>) => async () => {};
