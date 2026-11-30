/**
 * Phone compass in the browser (Qibla on web) via the DeviceOrientation API.
 *
 * - iOS Safari: `deviceorientation` carries `webkitCompassHeading` (degrees clockwise from
 *   magnetic north) + `webkitCompassAccuracy`, but only after
 *   `DeviceOrientationEvent.requestPermission()` is called from a user gesture.
 * - Chrome / Edge / Samsung Internet on Android: `deviceorientationabsolute` gives an
 *   earth-referenced `alpha` (counter-clockwise), so heading = 360 − alpha.
 * - Firefox: plain `deviceorientation` with `absolute === true`.
 *
 * Relative (non-absolute) readings — desktop browsers, some laptops — are ignored: their alpha
 * starts at an arbitrary zero and would point the arrow the wrong way. Every path needs a secure
 * context (HTTPS or localhost).
 */

export type WebCompassSupport = "unsupported" | "needs-permission" | "available";

export type WebCompassReading = {
  /** Degrees clockwise from magnetic north for the top of the screen (0–360). */
  heading: number;
  /** 0 unreliable … 3 high (iOS only); null when the browser reports none. */
  accuracy: number | null;
};

type OrientationEventWithCompass = DeviceOrientationEvent & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};

type OrientationEventCtor = {
  requestPermission?: () => Promise<"granted" | "denied" | "default">;
};

function orientationCtor(): OrientationEventCtor | null {
  if (typeof window === "undefined") return null;
  const ctor = (window as unknown as { DeviceOrientationEvent?: OrientationEventCtor })
    .DeviceOrientationEvent;
  return ctor ?? null;
}

export function getWebCompassSupport(): WebCompassSupport {
  const ctor = orientationCtor();
  if (!ctor) return "unsupported";
  if (window.isSecureContext === false) return "unsupported";
  return typeof ctor.requestPermission === "function" ? "needs-permission" : "available";
}

/**
 * Ask for motion & orientation access (iOS 13+). Must run synchronously inside a tap handler —
 * do not `await` anything before calling it. Resolves true where no prompt is needed.
 */
export async function requestWebCompassPermission(): Promise<boolean> {
  const ctor = orientationCtor();
  if (!ctor) return false;
  if (typeof ctor.requestPermission !== "function") return true;
  try {
    return (await ctor.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

/** Screen rotation in degrees (0 portrait, 90 / 270 landscape). */
function screenAngle(): number {
  if (typeof window === "undefined") return 0;
  const angle =
    window.screen?.orientation?.angle ??
    (window as unknown as { orientation?: number }).orientation ??
    0;
  return Number.isFinite(angle) ? angle : 0;
}

/** iOS reports accuracy as ± degrees (negative = uncalibrated); map onto the 0–3 scale. */
export function compassAccuracyLevel(accuracyDeg: number | undefined): number | null {
  if (accuracyDeg == null || !Number.isFinite(accuracyDeg)) return null;
  if (accuracyDeg < 0) return 0;
  if (accuracyDeg <= 10) return 3;
  if (accuracyDeg <= 25) return 2;
  return 1;
}

/**
 * Heading for the top of the screen from one orientation event, or null when the event is not
 * earth-referenced. Exported for tests.
 */
export function headingFromOrientationEvent(
  event: OrientationEventWithCompass,
  absoluteEvent: boolean,
  angle: number,
): WebCompassReading | null {
  let deviceHeading: number | null = null;
  let accuracy: number | null = null;

  const webkit = event.webkitCompassHeading;
  if (typeof webkit === "number" && Number.isFinite(webkit) && webkit >= 0) {
    deviceHeading = webkit;
    accuracy = compassAccuracyLevel(event.webkitCompassAccuracy);
  } else if ((absoluteEvent || event.absolute) && typeof event.alpha === "number") {
    if (!Number.isFinite(event.alpha)) return null;
    deviceHeading = 360 - event.alpha;
  }

  if (deviceHeading == null) return null;
  // Rotating the phone to landscape turns the screen's "up" by the orientation angle.
  const heading = (((deviceHeading + angle) % 360) + 360) % 360;
  return { heading, accuracy };
}

/**
 * Subscribe to compass headings. Returns an unsubscribe function. The callback only fires for
 * earth-referenced readings, so a browser without a compass simply never calls it.
 */
export function watchWebCompass(onReading: (reading: WebCompassReading) => void): () => void {
  if (typeof window === "undefined") return () => {};

  // Once the absolute stream delivers, ignore plain `deviceorientation` (Chrome fires both).
  let absoluteSeen = false;

  const onAbsolute = (event: Event) => {
    const reading = headingFromOrientationEvent(
      event as OrientationEventWithCompass,
      true,
      screenAngle(),
    );
    if (!reading) return;
    absoluteSeen = true;
    onReading(reading);
  };

  const onRelative = (event: Event) => {
    if (absoluteSeen) return;
    const reading = headingFromOrientationEvent(
      event as OrientationEventWithCompass,
      false,
      screenAngle(),
    );
    if (reading) onReading(reading);
  };

  window.addEventListener("deviceorientationabsolute", onAbsolute);
  window.addEventListener("deviceorientation", onRelative);
  return () => {
    window.removeEventListener("deviceorientationabsolute", onAbsolute);
    window.removeEventListener("deviceorientation", onRelative);
  };
}
