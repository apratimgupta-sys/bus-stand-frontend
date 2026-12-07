import { act, fireEvent, render, screen } from '@testing-library/react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

type Options = { onNeedRefresh?: () => void };
const registered: { options: Options; updateSW: ReturnType<typeof vi.fn> }[] = [];

vi.mock('virtual:pwa-register', () => ({
  registerSW: (options: Options) => {
    const updateSW = vi.fn().mockResolvedValue(undefined);
    registered.push({ options, updateSW });
    return updateSW;
  },
}));

import { UpdateBanner } from '@/components/UpdateBanner';
import { registerServiceWorker } from '@/pwa/register';
import { useUpdateStore } from '@/pwa/updateStore';

describe('update banner', () => {
  beforeEach(() => {
    registered.length = 0;
    useUpdateStore.setState({ needRefresh: false, updateSW: null });
  });

  it('shows nothing until a new version is waiting', () => {
    registerServiceWorker();
    render(<UpdateBanner />);
    expect(screen.queryByText('A new version is ready.')).toBeNull();
  });

  it('waits for the user: updateSW is not called until Update is clicked, then called with true', async () => {
    registerServiceWorker();
    render(<UpdateBanner />);
    const entry = registered[0]!;

    act(() => entry.options.onNeedRefresh?.());

    expect(await screen.findByText('A new version is ready.')).toBeInTheDocument();
    expect(entry.updateSW).not.toHaveBeenCalled();

    const button = screen.getByRole('button', { name: 'Update' });
    expect(button).toHaveClass('ds-btn', 'ds-btn--primary', 'ds-btn--sm');
    expect(button.closest('.ds-banner')).toHaveClass('ds-banner--info');
    fireEvent.click(button);

    expect(entry.updateSW).toHaveBeenCalledTimes(1);
    expect(entry.updateSW).toHaveBeenCalledWith(true);
  });
});
