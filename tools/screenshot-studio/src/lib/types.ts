import type { SlideDesign } from "./design";

export type Device =
  // App Store
  | "iphone"
  | "iphone-duo" // foldable — portrait + landscape
  | "ipad"
  | "apple-watch"
  | "apple-tv"
  // App Store creative assets (iOS 27+) — see CREATIVE_SAFE_AREA in constants.ts
  | "ios-universal" // universal asset 16:9 — header + search results from one image
  | "ios-header-wide" // product page header 21:9
  | "ios-search-3x2" // search results 3:2
  // Google Play
  | "android"
  | "android-7"
  | "android-10"
  | "wear-os"
  | "android-tv"
  | "tv-banner"
  | "feature-graphic"
  // Amazon Appstore (Fire tablet + Fire TV) — see AMAZON_NOTES in constants.ts
  | "amazon-promo" // promotional image 1024×500
  | "firetv-icon" // Fire TV app icon 1280×720
  | "firetv-background" // Fire TV background image 1920×1080
  | "firetv-featured-bg" // Fire TV featured content background 1920×720
  | "firetv-featured-logo"; // Fire TV featured content logo 640×260 (transparent)

export type Orientation = "portrait" | "landscape";

export type Platform = "ios" | "android";

// Layouts the editor can render. Vary across slides for visual rhythm.
export type SlideLayout =
  | "hero" // centered device, headline above
  | "device-bottom" // headline top, device bottom-center
  | "device-top" // device top, headline bottom (contrast)
  | "two-devices" // back + front phones, headline above
  | "no-device" // big headline + decorative blob, no device
  | "split-landscape" // landscape tablets only: caption left + device right
  | "full-bleed" // raw screenshot fills the canvas (watch / Wear OS / TV store shots)
  | "feature-graphic" // brand banner: icon + name + tagline (feature graphic, TV banner)
  | "creative-asset" // App Store header / search art: message in Apple's safe area, phones in the auxiliary area
  // Template layouts (lib/layout-geometry.ts)
  | "bleed-bottom" // headline band, device docked to the bottom edge and bleeding off it
  | "tilted" // headline band, bold 7° tilt bleeding off the corner
  | "feature-list"; // headline, glass feature chips, docked device

// Per-element rect in canvas pixel space. Optional rotation in degrees and zIndex.
export type ElementTransform = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
};

export type BuiltInElementId = "caption" | "device" | "deviceSecondary" | "lens" | "features";
export type TextElementId = `text:${string}`;
export type ElementId = BuiltInElementId | TextElementId;

export type SelectedElement = {
  slideId: string;
  elementId: ElementId;
};

// Per-locale text keyed by locale code (e.g. "en", "de"). A locale is absent
// if the user hasn't typed anything for it; renderers fall back to en (see
// lib/locale.ts). The set of locales a project targets lives on
// ProjectState.locales.
export type LocalizedText = Partial<Record<string, string>>;

export type TextElement = {
  id: string;
  text: LocalizedText;
  transform: ElementTransform;
  fontSize?: number;
  fontWeight?: number;
  color?: string;
  align?: "left" | "center" | "right";
};

export type Slide = {
  id: string;
  layout: SlideLayout;
  label: LocalizedText; // tiny uppercase caption above headline, per locale
  headline: LocalizedText; // multi-line; newlines are intentional, per locale
  screenshot: string; // path under /screenshots/ — may contain {locale}
  screenshotSecondary?: string; // two-devices back phone / creative-asset right phone — may contain {locale}
  // Landscape-orientation overrides (Android tablets: native 16:10 tablet captures
  // instead of a phone screen cropped into the landscape frame). Fall back to the
  // portrait fields when absent.
  screenshotLandscape?: string;
  screenshotSecondaryLandscape?: string;
  inverted?: boolean; // dark background variant
  // Per-element overrides; when present, replaces layout default placement.
  transforms?: Partial<Record<BuiltInElementId, ElementTransform>>;
  textElements?: TextElement[];
  // Template look: background, emphasis style, device finish, lens, chips (lib/design.ts).
  design?: SlideDesign;
};

export type ThemeId =
  | "munib-tracker"
  | "munib-night"
  | "munib-light"
  | "clean-light"
  | "dark-bold"
  | "warm-editorial"
  | "ocean-fresh"
  | "bloom-roast";

export type Theme = {
  id: string;
  name: string;
  bg: string; // primary background
  bgAlt: string; // inverted background
  fg: string; // text on bg
  fgAlt: string; // text on bgAlt
  accent: string;
  muted: string;
};

export type ProjectState = {
  schemaVersion?: number;
  appName: string;
  themeId: string;
  // v1 projects render as isolated screens until the user opts into connected crops.
  connectedCanvas: boolean;
  // Locales this project targets. Drives the toolbar dropdown and bulk export.
  // Single-locale projects ship as ["en"] and hide the locale UI.
  locales: string[];
  locale: string;
  device: Device;
  orientation: Orientation;
  // Per-device slide decks so platform switching preserves work
  slidesByDevice: Record<Device, Slide[]>;
  appIcon?: string; // path under /public (e.g. /app-icon.png)
};
