import {
  compassAccuracyLevel,
  getWebCompassSupport,
  headingFromOrientationEvent,
  requestWebCompassPermission,
  watchWebCompass,
} from "./web-compass";

type FakeEvent = Partial<DeviceOrientationEvent> & {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
};

const ev = (fields: FakeEvent) => fields as DeviceOrientationEvent;

describe("headingFromOrientationEvent", () => {
  it("uses iOS webkitCompassHeading as-is in portrait", () => {
    expect(
      headingFromOrientationEvent(
        ev({ webkitCompassHeading: 123, webkitCompassAccuracy: 5, alpha: 10 }),
        false,
        0,
      ),
    ).toEqual({ heading: 123, accuracy: 3 });
  });

  it("converts absolute alpha (counter-clockwise) to a clockwise heading", () => {
    expect(headingFromOrientationEvent(ev({ alpha: 90 }), true, 0)?.heading).toBe(270);
    expect(headingFromOrientationEvent(ev({ alpha: 0 }), true, 0)?.heading).toBe(0);
  });

  it("accepts plain deviceorientation only when it is marked absolute", () => {
    expect(headingFromOrientationEvent(ev({ alpha: 90, absolute: false }), false, 0)).toBeNull();
    expect(headingFromOrientationEvent(ev({ alpha: 90, absolute: true }), false, 0)?.heading).toBe(
      270,
    );
  });

  it("adds the screen rotation in landscape and wraps to 0–360", () => {
    expect(headingFromOrientationEvent(ev({ webkitCompassHeading: 300 }), false, 90)?.heading).toBe(
      30,
    );
    expect(headingFromOrientationEvent(ev({ alpha: 0 }), true, 270)?.heading).toBe(270);
  });

  it("returns null when there is no usable reading", () => {
    expect(headingFromOrientationEvent(ev({ alpha: null }), true, 0)).toBeNull();
    expect(headingFromOrientationEvent(ev({ webkitCompassHeading: -1 }), false, 0)).toBeNull();
  });
});

describe("compassAccuracyLevel", () => {
  it("maps ± degrees onto the 0–3 scale", () => {
    expect(compassAccuracyLevel(undefined)).toBeNull();
    expect(compassAccuracyLevel(-1)).toBe(0);
    expect(compassAccuracyLevel(8)).toBe(3);
    expect(compassAccuracyLevel(20)).toBe(2);
    expect(compassAccuracyLevel(40)).toBe(1);
  });
});

describe("support, permission and subscription", () => {
  const win = globalThis as unknown as {
    window?: Record<string, unknown>;
  };
  const setWindow = (key: string, value: unknown) => {
    (win.window as Record<string, unknown>)[key] = value;
  };
  let original: Record<string, unknown> | undefined;
  let listeners: Record<string, (e: Event) => void>;

  beforeEach(() => {
    original = win.window;
    listeners = {};
    win.window = {
      isSecureContext: true,
      addEventListener: (type: string, fn: (e: Event) => void) => {
        listeners[type] = fn;
      },
      removeEventListener: (type: string) => {
        delete listeners[type];
      },
      screen: { orientation: { angle: 0 } },
    };
  });

  afterEach(() => {
    win.window = original;
  });

  it("is unsupported without DeviceOrientationEvent or outside a secure context", () => {
    expect(getWebCompassSupport()).toBe("unsupported");
    setWindow("DeviceOrientationEvent", {});
    setWindow("isSecureContext", false);
    expect(getWebCompassSupport()).toBe("unsupported");
  });

  it("needs a permission tap on iOS and is available elsewhere", async () => {
    setWindow("DeviceOrientationEvent", {});
    expect(getWebCompassSupport()).toBe("available");
    await expect(requestWebCompassPermission()).resolves.toBe(true);

    const requestPermission = jest.fn(async () => "denied");
    setWindow("DeviceOrientationEvent", { requestPermission });
    expect(getWebCompassSupport()).toBe("needs-permission");
    await expect(requestWebCompassPermission()).resolves.toBe(false);
    requestPermission.mockResolvedValueOnce("granted");
    await expect(requestWebCompassPermission()).resolves.toBe(true);
  });

  it("prefers the absolute stream once it delivers and unsubscribes cleanly", () => {
    const readings: number[] = [];
    const stop = watchWebCompass((r) => readings.push(r.heading));

    listeners.deviceorientation?.({ alpha: 10, absolute: false } as unknown as Event);
    expect(readings).toEqual([]);

    listeners.deviceorientationabsolute?.({ alpha: 90 } as unknown as Event);
    listeners.deviceorientation?.({ alpha: 45, absolute: true } as unknown as Event);
    expect(readings).toEqual([270]);

    stop();
    expect(Object.keys(listeners)).toEqual([]);
  });
});
