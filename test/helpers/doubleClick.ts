import { act } from '@testing-library/react';

/** Two clicks in the same tick, before React re-renders (fireEvent.click cannot overlap itself). */
export async function doubleClick(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
    el.click();
  });
}
