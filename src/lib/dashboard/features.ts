import flags from "../../../config/features.json";

/** Switch a feature back on in config/features.json, then rebuild. Its code, routes and tests stay in place. */
export const FEATURES: Record<keyof typeof flags, boolean> = flags;
export type Feature = keyof typeof FEATURES;

export const LANDING = "/traffic/search-metrics";

const ROUTES: [prefix: string, feature: Feature][] = [
  ["/reports", "reports"],
  ["/settings", "settings"],
  ["/visibility/chatgpt", "chatgpt"],
];

/** True for any address that belongs to a switched-off feature. */
export function isDisabledRoute(path: string, features = FEATURES): boolean {
  return ROUTES.some(([prefix, feature]) => !features[feature] && (path === prefix || path.startsWith(`${prefix}/`)));
}
