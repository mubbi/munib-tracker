/**
 * Colour helpers for the app. The maths lives once, in `@munib-tracker/theme/color`
 * (the theme resolver uses the same functions), and is re-exported here so app
 * code keeps importing from `@/lib/color`.
 */
export {
  contrastRatio,
  hexToRgb,
  isValidHex,
  normalizeHex,
  normalizeHexForPicker,
  relativeLuminance,
} from "@munib-tracker/theme/color";
