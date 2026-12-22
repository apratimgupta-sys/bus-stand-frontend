import { t } from 'i18next';
import { describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n/language';
import { vehicleTypeLabel } from '@/i18n/vehicleType';

const SIX = [
  ['Bus (intrastate)', 'बस (झारखंड के अंदर)'],
  ['Bus (interstate)', 'बस (दूसरे राज्य)'],
  ['Car', 'कार'],
  ['Goods vehicle', 'माल वाहन'],
  ['Tempo', 'टेम्पो'],
  ['Bike', 'बाइक'],
] as const;

describe('vehicleTypeLabel', () => {
  it.each(SIX)('shows "%s" as stored in English and as "%s" in Hindi', async (name, hindi) => {
    expect(vehicleTypeLabel(name)).toBe(name);
    await setLanguage('hi');
    expect(vehicleTypeLabel(name)).toBe(hindi);
  });

  it.each(['E-rickshaw', '', 'car', 'Car ', 'constructor'])('returns "%s" unchanged in both languages', async (name) => {
    expect(vehicleTypeLabel(name)).toBe(name);
    await setLanguage('hi');
    expect(vehicleTypeLabel(name)).toBe(name);
  });
});

describe('labels that name one record', () => {
  const KEYS = [
    ['admin.table.correctLabel', { reg: 'JH01' }, 'Correct JH01', 'JH01 ठीक करें'],
    ['admin.pass.correctLabel', { reg: 'JH01' }, 'Correct JH01', 'JH01 ठीक करें'],
    ['admin.manage.editLabel', { reg: 'JH01' }, 'Edit JH01', 'JH01 ठीक करें'],
    ['admin.manage.renameLabel', { name: 'Asha' }, 'Rename Asha', 'Asha का नाम बदलें'],
    ['admin.manage.deactivateLabel', { name: 'Asha' }, 'Deactivate Asha', 'Asha का नाम बंद करें'],
    ['admin.manage.restoreLabel', { name: 'Asha' }, 'Restore Asha', 'Asha का नाम फिर चालू करें'],
    ['settings.deactivateLabel', { name: 'कार' }, 'Deactivate कार', 'कार को बंद करें'],
    ['settings.restoreLabel', { name: 'कार' }, 'Restore कार', 'कार को फिर चालू करें'],
  ] as const;

  it.each(KEYS)('%s is one sentence in each language', async (key, values, english, hindi) => {
    expect(t(key, values)).toBe(english);
    await setLanguage('hi');
    expect(t(key, values)).toBe(hindi);
  });
});
