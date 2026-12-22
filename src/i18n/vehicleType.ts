import { t } from 'i18next';

/** The six seeded types by their stored English name. */
const KEYS = new Map([
  ['Bus (intrastate)', 'types.busIntrastate'],
  ['Bus (interstate)', 'types.busInterstate'],
  ['Car', 'types.car'],
  ['Goods vehicle', 'types.goodsVehicle'],
  ['Tempo', 'types.tempo'],
  ['Bike', 'types.bike'],
]);

/**
 * A vehicle type's name as shown on screen: a seeded type in the chosen language, any other (added by the
 * admin) as typed. For display only; stored and sent values stay the name itself.
 */
export function vehicleTypeLabel(name: string): string {
  const key = KEYS.get(name);
  return key ? t(key) : name;
}
