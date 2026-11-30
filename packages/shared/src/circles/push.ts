/**
 * Circle event notifications (D33): the in-app inbox row plus a native (Expo)
 * and Web Push notification for the same event. Shared by `apps/api` (fan-out,
 * gating, server-side localization) and `apps/app` (settings toggles, inbox
 * re-localization, tap routing).
 *
 * Copy is fixed and content-free on purpose: no child names, no salah status,
 * no circle / member names, no intentions or counts — it is shown on the lock
 * screen. Keep the app catalog keys `circlePush.events.<type>.title|body` equal
 * to the English row (`circles.inbox.*` in the app). Translations beyond English
 * were authored before the 2026-11-24 "English only" hold; the dedicated
 * translation pass should review them.
 *
 * Imported by the API as `@munib-tracker/shared/circles/push`, so this file is
 * self-contained (no relative imports — the API resolves with `nodenext`).
 * `push.test.ts` checks the locale list and pref keys against the shared types.
 */

/** Same codes as `APP_LOCALE_CODES` (`../i18n/app-locale`; checked in `push.test.ts`). */
export const CIRCLE_PUSH_LOCALES = [
  "en",
  "ar",
  "ur",
  "id",
  "tr",
  "bn",
  "ms",
  "fa",
  "fr",
  "ha",
  "sw",
  "ru",
  "az",
  "ps",
  "so",
  "uz",
  "kk",
  "ku",
  "bs",
  "sq",
  "ky",
  "tg",
  "tk",
  "hi",
] as const;
export type CirclePushLocale = (typeof CIRCLE_PUSH_LOCALES)[number];

/** The `NotificationPreferences` fields read here (structural, to stay import-free). */
export type CirclePushPrefs = {
  masterEnabled?: boolean;
  circleKhatmProgress?: boolean;
  circleKhatmCompleted?: boolean;
  circleDuaReceived?: boolean;
  /** D40 weekly family digest (parents of a family circle). */
  circleFamilyDigest?: boolean;
};

export const CIRCLE_EVENT_TYPES = ["khatm_part_done", "khatm_completed", "dua_received"] as const;
export type CircleEventType = (typeof CIRCLE_EVENT_TYPES)[number];

/** The routing facts of an event — ids only, never user-written content. */
export type CircleEventRef = {
  type: CircleEventType;
  circleId: string;
  khatmId?: string;
};

/** `notificationPrefs` toggle gating each event's OS push (unset ⇒ on). */
export const CIRCLE_PUSH_PREF_KEYS = {
  khatm_part_done: "circleKhatmProgress",
  khatm_completed: "circleKhatmCompleted",
  dua_received: "circleDuaReceived",
} as const satisfies Record<CircleEventType, keyof CirclePushPrefs>;

/** At most one "part completed" push per recipient per khatm in this window. */
export const CIRCLE_PART_PUSH_COLLAPSE_MS = 60 * 60_000;

/** Provider TTL for circle pushes: stale progress isn't worth showing a day later. */
export const CIRCLE_PUSH_TTL_SECONDS = 12 * 60 * 60;

/**
 * Where a tap on the inbox row or the OS notification goes (the same route for
 * both; matches `apps/app/src/lib/circles/inbox.ts`). Khatm events open
 * `/khatm-groups?circleId=…&khatmId=…`, which forwards to the group screen; a
 * dua opens the partner screen for that circle.
 */
export function circleEventHref(event: CircleEventRef): string {
  const circleId = encodeURIComponent(event.circleId);
  if (event.type === "dua_received") return `/partner?circleId=${circleId}`;
  const khatm = event.khatmId ? `&khatmId=${encodeURIComponent(event.khatmId)}` : "";
  return `/khatm-groups?circleId=${circleId}${khatm}`;
}

/**
 * Whether the recipient's synced `notificationPrefs` allow this event's push.
 * `undefined` (no synced preferences on the server) ⇒ allowed: registering a
 * push token already required OS permission. Otherwise the master switch and
 * the per-kind toggle must not be `false`.
 */
export function isCirclePushEnabled(
  prefs: CirclePushPrefs | null | undefined,
  type: CircleEventType,
): boolean {
  if (!prefs || typeof prefs !== "object") return true;
  if (prefs.masterEnabled === false) return false;
  return prefs[CIRCLE_PUSH_PREF_KEYS[type]] !== false;
}

export type CirclePushCopy = { title: string; body: string };

export const CIRCLE_PUSH_COPY: Record<CirclePushLocale, Record<CircleEventType, CirclePushCopy>> = {
  en: {
    khatm_part_done: {
      title: "Group khatm",
      body: "A part of your group khatm was completed.",
    },
    khatm_completed: {
      title: "Group khatm complete",
      body: "Your group khatm is complete. Alhamdulillah — take a moment for dua.",
    },
    dua_received: {
      title: "Someone made dua for you",
      body: "A member of your circle made dua for you.",
    },
  },
  ar: {
    khatm_part_done: { title: "ختمة جماعية", body: "تمّ إكمال جزء من ختمتكم الجماعية." },
    khatm_completed: {
      title: "اكتملت الختمة الجماعية",
      body: "اكتملت ختمتكم الجماعية. الحمد لله — خذ لحظة للدعاء.",
    },
    dua_received: { title: "أحدهم دعا لك", body: "دعا لك أحد أعضاء دائرتك." },
  },
  ur: {
    khatm_part_done: { title: "اجتماعی ختم", body: "آپ کے اجتماعی ختم کا ایک حصہ مکمل ہو گیا۔" },
    khatm_completed: {
      title: "اجتماعی ختم مکمل",
      body: "آپ کا اجتماعی ختم مکمل ہو گیا۔ الحمدللہ — دعا کے لیے ایک لمحہ نکالیں۔",
    },
    dua_received: {
      title: "کسی نے آپ کے لیے دعا کی",
      body: "آپ کے حلقے کے ایک رکن نے آپ کے لیے دعا کی۔",
    },
  },
  id: {
    khatm_part_done: {
      title: "Khatam bersama",
      body: "Satu bagian dari khatam bersama Anda telah selesai.",
    },
    khatm_completed: {
      title: "Khatam bersama selesai",
      body: "Khatam bersama Anda telah selesai. Alhamdulillah — luangkan waktu untuk berdoa.",
    },
    dua_received: {
      title: "Seseorang mendoakan Anda",
      body: "Seorang anggota lingkaran Anda telah mendoakan Anda.",
    },
  },
  tr: {
    khatm_part_done: { title: "Toplu hatim", body: "Toplu hatminizin bir bölümü tamamlandı." },
    khatm_completed: {
      title: "Toplu hatim tamamlandı",
      body: "Toplu hatminiz tamamlandı. Elhamdülillah — dua için bir an ayırın.",
    },
    dua_received: {
      title: "Biri sizin için dua etti",
      body: "Çevrenizden biri sizin için dua etti.",
    },
  },
  bn: {
    khatm_part_done: {
      title: "সম্মিলিত খতম",
      body: "আপনার সম্মিলিত খতমের একটি অংশ সম্পন্ন হয়েছে।",
    },
    khatm_completed: {
      title: "সম্মিলিত খতম সম্পন্ন",
      body: "আপনার সম্মিলিত খতম সম্পন্ন হয়েছে। আলহামদুলিল্লাহ — দোয়ার জন্য একটু সময় নিন।",
    },
    dua_received: {
      title: "কেউ আপনার জন্য দোয়া করেছেন",
      body: "আপনার সার্কেলের একজন সদস্য আপনার জন্য দোয়া করেছেন।",
    },
  },
  ms: {
    khatm_part_done: {
      title: "Khatam berkumpulan",
      body: "Satu bahagian khatam berkumpulan anda telah selesai.",
    },
    khatm_completed: {
      title: "Khatam berkumpulan selesai",
      body: "Khatam berkumpulan anda telah selesai. Alhamdulillah — luangkan masa untuk berdoa.",
    },
    dua_received: {
      title: "Seseorang telah mendoakan anda",
      body: "Seorang ahli bulatan anda telah mendoakan anda.",
    },
  },
  fa: {
    khatm_part_done: { title: "ختم گروهی", body: "بخشی از ختم گروهی شما به پایان رسید." },
    khatm_completed: {
      title: "ختم گروهی کامل شد",
      body: "ختم گروهی شما کامل شد. الحمدلله — لحظه‌ای را به دعا اختصاص دهید.",
    },
    dua_received: { title: "کسی برایتان دعا کرد", body: "یکی از اعضای حلقه‌تان برایتان دعا کرد." },
  },
  fr: {
    khatm_part_done: {
      title: "Khatm de groupe",
      body: "Une partie de votre khatm de groupe a été achevée.",
    },
    khatm_completed: {
      title: "Khatm de groupe terminé",
      body: "Votre khatm de groupe est terminé. Alhamdulillah — prenez un moment pour faire une dua.",
    },
    dua_received: {
      title: "Quelqu'un a fait une dua pour vous",
      body: "Un membre de votre cercle a fait une dua pour vous.",
    },
  },
  ha: {
    khatm_part_done: {
      title: "Saukar rukuni",
      body: "An kammala wani ɓangare na saukar rukuninku.",
    },
    khatm_completed: {
      title: "An kammala saukar rukuni",
      body: "An kammala saukar rukuninku. Alhamdulillah — ku ɗauki ɗan lokaci don addu'a.",
    },
    dua_received: {
      title: "Wani ya yi muku addu'a",
      body: "Wani memba na da'irarku ya yi muku addu'a.",
    },
  },
  sw: {
    khatm_part_done: {
      title: "Khitma ya kikundi",
      body: "Sehemu moja ya khitma ya kikundi chenu imekamilika.",
    },
    khatm_completed: {
      title: "Khitma ya kikundi imekamilika",
      body: "Khitma ya kikundi chenu imekamilika. Alhamdulillah — chukua muda kuomba dua.",
    },
    dua_received: {
      title: "Mtu amekuombea dua",
      body: "Mwanachama wa mduara wako amekuombea dua.",
    },
  },
  ru: {
    khatm_part_done: {
      title: "Групповой хатм",
      body: "Одна из частей вашего группового хатма завершена.",
    },
    khatm_completed: {
      title: "Групповой хатм завершён",
      body: "Ваш групповой хатм завершён. Альхамдулиллях — найдите минуту для дуа.",
    },
    dua_received: {
      title: "Кто-то сделал дуа за вас",
      body: "Участник вашего круга сделал дуа за вас.",
    },
  },
  az: {
    khatm_part_done: { title: "Qrup xətmi", body: "Qrup xətminizin bir hissəsi tamamlandı." },
    khatm_completed: {
      title: "Qrup xətmi tamamlandı",
      body: "Qrup xətminiz tamamlandı. Əlhəmdulillah — dua üçün bir an ayırın.",
    },
    dua_received: {
      title: "Kimsə sizin üçün dua etdi",
      body: "Dairənizin bir üzvü sizin üçün dua etdi.",
    },
  },
  ps: {
    khatm_part_done: { title: "ډله ییز ختم", body: "ستاسو د ډله ییز ختم یوه برخه بشپړه شوه." },
    khatm_completed: {
      title: "ډله ییز ختم بشپړ شو",
      body: "ستاسو ډله ییز ختم بشپړ شو. الحمدلله — د دعا لپاره یوه شیبه ونیسئ.",
    },
    dua_received: {
      title: "چا ستاسو لپاره دعا وکړه",
      body: "ستاسو د حلقې یوه غړي ستاسو لپاره دعا وکړه.",
    },
  },
  so: {
    khatm_part_done: {
      title: "Khatmi kooxeed",
      body: "Qayb ka mid ah khatmiga kooxdiinna waa la dhammeeyay.",
    },
    khatm_completed: {
      title: "Khatmiga kooxeed waa dhammaaday",
      body: "Khatmiga kooxdiinna waa dhammaaday. Alxamdulillaah — qaado daqiiqad aad ku duceyso.",
    },
    dua_received: {
      title: "Qof ayaa kuu duceeyay",
      body: "Xubin ka mid ah gooladaada ayaa kuu duceysay.",
    },
  },
  uz: {
    khatm_part_done: { title: "Guruh xatmi", body: "Guruh xatmingizning bir qismi tugallandi." },
    khatm_completed: {
      title: "Guruh xatmi tugallandi",
      body: "Guruh xatmingiz tugallandi. Alhamdulilloh — duo uchun bir lahza ajrating.",
    },
    dua_received: {
      title: "Kimdir siz uchun duo qildi",
      body: "Doirangizdagi bir a'zo siz uchun duo qildi.",
    },
  },
  kk: {
    khatm_part_done: {
      title: "Топтық хатым",
      body: "Топтық хатымыңыздың бір бөлігі аяқталды.",
    },
    khatm_completed: {
      title: "Топтық хатым аяқталды",
      body: "Топтық хатымыңыз аяқталды. Әлхамдулиллаһ — дұғаға бір сәт бөліңіз.",
    },
    dua_received: {
      title: "Біреу сіз үшін дұға жасады",
      body: "Шеңберіңіздің бір мүшесі сіз үшін дұға жасады.",
    },
  },
  ku: {
    khatm_part_done: {
      title: "خەتمی بەکۆمەڵ",
      body: "بەشێک لە خەتمی بەکۆمەڵەکەتان تەواو بوو.",
    },
    khatm_completed: {
      title: "خەتمی بەکۆمەڵ تەواو بوو",
      body: "خەتمی بەکۆمەڵەکەتان تەواو بوو. الحمدللە — کەمێک کات بۆ دوعا دابنێ.",
    },
    dua_received: { title: "کەسێک دوعای بۆ کردیت", body: "ئەندامێکی بازنەکەت دوعای بۆ کردیت." },
  },
  bs: {
    khatm_part_done: { title: "Grupna hatma", body: "Jedan dio vaše grupne hatme je završen." },
    khatm_completed: {
      title: "Grupna hatma završena",
      body: "Vaša grupna hatma je završena. Elhamdulillah — odvojite trenutak za dovu.",
    },
    dua_received: {
      title: "Neko je proučio dovu za vas",
      body: "Član vašeg kruga proučio je dovu za vas.",
    },
  },
  sq: {
    khatm_part_done: {
      title: "Hatme në grup",
      body: "Një pjesë e hatmes suaj në grup u përfundua.",
    },
    khatm_completed: {
      title: "Hatmja në grup u përfundua",
      body: "Hatmja juaj në grup u përfundua. Elhamdulilah — ndani një çast për dua.",
    },
    dua_received: {
      title: "Dikush bëri dua për ju",
      body: "Një anëtar i rrethit tuaj bëri dua për ju.",
    },
  },
  ky: {
    khatm_part_done: { title: "Топтук хатм", body: "Топтук хатмыңыздын бир бөлүгү аяктады." },
    khatm_completed: {
      title: "Топтук хатм аяктады",
      body: "Топтук хатмыңыз аяктады. Алхамдулиллах — дуба үчүн бир саамга убакыт бөлүңүз.",
    },
    dua_received: {
      title: "Кимдир бирөө сиз үчүн дуба кылды",
      body: "Чөйрөңүздүн бир мүчөсү сиз үчүн дуба кылды.",
    },
  },
  tg: {
    khatm_part_done: { title: "Хатми гурӯҳӣ", body: "Як қисми хатми гурӯҳии шумо анҷом ёфт." },
    khatm_completed: {
      title: "Хатми гурӯҳӣ анҷом ёфт",
      body: "Хатми гурӯҳии шумо анҷом ёфт. Алҳамдулиллоҳ — лаҳзае барои дуо ҷудо кунед.",
    },
    dua_received: {
      title: "Касе барои шумо дуо кард",
      body: "Яке аз аъзои ҳалқаи шумо барои шумо дуо кард.",
    },
  },
  tk: {
    khatm_part_done: { title: "Topar hatmy", body: "Topar hatmyňyzyň bir bölegi tamamlandy." },
    khatm_completed: {
      title: "Topar hatmy tamamlandy",
      body: "Topar hatmyňyz tamamlandy. Elhamdulillah — doga üçin birsalym wagt bölüň.",
    },
    dua_received: {
      title: "Kimdir biri siziň üçin doga etdi",
      body: "Toparyňyzyň bir agzasy siziň üçin doga etdi.",
    },
  },
  hi: {
    khatm_part_done: {
      title: "सामूहिक ख़त्म",
      body: "आपके सामूहिक ख़त्म का एक हिस्सा पूरा हो गया।",
    },
    khatm_completed: {
      title: "सामूहिक ख़त्म पूरा हुआ",
      body: "आपका सामूहिक ख़त्म पूरा हो गया। अल्हम्दुलिल्लाह — दुआ के लिए एक पल निकालें।",
    },
    dua_received: {
      title: "किसी ने आपके लिए दुआ की",
      body: "आपके सर्कल के एक सदस्य ने आपके लिए दुआ की।",
    },
  },
};

/** Resolve a stored locale tag (`ur`, `ur-PK`, `pt_BR`, …) to a shipped locale, else `en`. */
export function resolveCirclePushLocale(raw: string | null | undefined): CirclePushLocale {
  if (!raw) return "en";
  const base = raw.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return (CIRCLE_PUSH_LOCALES as readonly string[]).includes(base)
    ? (base as CirclePushLocale)
    : "en";
}

/** Localized, content-free copy for one event (English when the locale is unknown). */
export function circlePushCopy(
  locale: string | null | undefined,
  type: CircleEventType,
): CirclePushCopy {
  return CIRCLE_PUSH_COPY[resolveCirclePushLocale(locale)][type];
}

// ---------------------------------------------------------------------------
// D40 — weekly family digest push (parents of a family circle)
// ---------------------------------------------------------------------------
//
// Counts only: "N of M Salah logged this week", aggregated over the family's
// children — no child names, no per-prayer or per-child detail (it is shown on
// the lock screen). Rest days are excluded from the possible total, exactly like
// the on-screen digest (`weeklyDigest` in `apps/app/src/lib/circles/family.ts`).
// English only for now (2026-11-24 owner rule); other locales fall back to it.

/** Inbox `routeData.event` / push `data.event` of the digest. */
export const FAMILY_DIGEST_EVENT = "family_digest" as const;

/** `notificationPrefs` toggle gating the digest push (unset ⇒ on). */
export const FAMILY_DIGEST_PREF_KEY = "circleFamilyDigest" as const satisfies keyof CirclePushPrefs;

/**
 * Fixed weekly moment, in UTC (the server stores no timezone): Friday 18:00.
 * The digest stays due until the end of that ISO week (Sunday 24:00 UTC); a
 * week whose moment was missed entirely is skipped, never sent late.
 */
export const FAMILY_DIGEST_SEND_UTC = { isoWeekday: 5, hour: 18 } as const;

/** The digest is stale by the next week; the provider may drop it after a day. */
export const FAMILY_DIGEST_PUSH_TTL_SECONDS = 24 * 60 * 60;

/** Days the digest covers (the seven complete days before the send day). */
export const FAMILY_DIGEST_DAYS = 7;

/** Same order as `FARD_PRAYERS` in `./index` (checked in `push.test.ts`). */
const DIGEST_FARD = ["fajr", "dhuhr", "asr", "maghrib", "isha"] as const;

const DAY_MS = 86_400_000;

function utcDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export type FamilyDigestWeek = {
  /** ISO week of the send day, e.g. `2026-W48` (the dedupe key's period). */
  weekKey: string;
  /** First and last covered date (inclusive): the Friday before → Thursday. */
  from: string;
  to: string;
  sendAt: Date;
};

/** The digest week (ISO, Monday-based, UTC) that contains `now`. */
export function familyDigestWeek(now: Date): FamilyDigestWeek {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const isoWeekday = ((now.getUTCDay() + 6) % 7) + 1; // Mon 1 … Sun 7
  const monday = dayStart - (isoWeekday - 1) * DAY_MS;
  const sendDay = monday + (FAMILY_DIGEST_SEND_UTC.isoWeekday - 1) * DAY_MS;
  const thursday = monday + 3 * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return {
    weekKey: `${year}-W${String(week).padStart(2, "0")}`,
    from: utcDate(sendDay - FAMILY_DIGEST_DAYS * DAY_MS),
    to: utcDate(sendDay - DAY_MS),
    sendAt: new Date(sendDay + FAMILY_DIGEST_SEND_UTC.hour * 3_600_000),
  };
}

/** The week whose digest is due at `now` (Friday 18:00 → Sunday end, UTC), else `null`. */
export function dueFamilyDigestWeek(now: Date): FamilyDigestWeek | null {
  const week = familyDigestWeek(now);
  return now.getTime() >= week.sendAt.getTime() ? week : null;
}

/** One digest per parent per family circle per ISO week (`in_app_notifications` dedupe). */
export function familyDigestDedupeKey(circleId: string, weekKey: string): string {
  return `circle:digest:${circleId}:${weekKey}`;
}

/** Where the inbox row and the push tap open: the parent view of that family. */
export function familyDigestHref(circleId: string): string {
  return `/family?circleId=${encodeURIComponent(circleId)}`;
}

/** Master switch plus the digest toggle (unset / no synced prefs ⇒ on). */
export function isFamilyDigestPushEnabled(prefs: CirclePushPrefs | null | undefined): boolean {
  if (!prefs || typeof prefs !== "object") return true;
  if (prefs.masterEnabled === false) return false;
  return prefs[FAMILY_DIGEST_PREF_KEY] !== false;
}

/** A `daily_signals` row as the digest reads it (structural). */
export type FamilyDigestSignal = { memberId: string; date: string; kind: string; value: unknown };

export type FamilyDigestCounts = { prayed: number; possible: number };

/**
 * Aggregate counts for the eligible children over the digest window. Per child
 * per day: a rest day is excluded; otherwise five are possible and each `true`
 * in that day's `fard_status` counts as logged. Other members' signals and
 * dates outside the window are ignored.
 */
export function summarizeFamilyWeek(
  signals: readonly FamilyDigestSignal[],
  childIds: readonly string[],
  week: Pick<FamilyDigestWeek, "from" | "to">,
): FamilyDigestCounts {
  const children = new Set(childIds);
  const days = new Map<string, { prayed: number; rest: boolean }>();
  for (const signal of signals) {
    if (!children.has(signal.memberId) || signal.date < week.from || signal.date > week.to) {
      continue;
    }
    const key = `${signal.memberId}|${signal.date}`;
    const day = days.get(key) ?? { prayed: 0, rest: false };
    if (signal.kind === "rest_day") day.rest = true;
    if (signal.kind === "fard_status" && signal.value && typeof signal.value === "object") {
      const value = signal.value as Record<string, unknown>;
      day.prayed = DIGEST_FARD.reduce((n, prayer) => n + (value[prayer] === true ? 1 : 0), 0);
    }
    days.set(key, day);
  }
  const dates: string[] = [];
  for (let ms = Date.parse(`${week.from}T00:00:00Z`); utcDate(ms) <= week.to; ms += DAY_MS) {
    dates.push(utcDate(ms));
  }
  let prayed = 0;
  let possible = 0;
  for (const childId of children) {
    for (const date of dates) {
      const day = days.get(`${childId}|${date}`);
      if (day?.rest) continue;
      possible += DIGEST_FARD.length;
      prayed += day?.prayed ?? 0;
    }
  }
  return { prayed, possible };
}

/** No digest for a week with nothing logged (or only rest days): gentle, never "0 of 35". */
export function shouldSendFamilyDigest(counts: FamilyDigestCounts): boolean {
  return counts.prayed > 0 && counts.possible > 0;
}

/**
 * Digest copy templates (`{{prayed}}`, `{{possible}}` only — never a name).
 * Keep `en` equal to the app's `circles.inbox.family_digest.*` strings.
 */
export const FAMILY_DIGEST_PUSH_COPY: Partial<Record<CirclePushLocale, CirclePushCopy>> & {
  en: CirclePushCopy;
} = {
  en: {
    title: "Your family's week",
    body: "{{prayed}} of {{possible}} Salah logged this week — mashaAllah.",
  },
};

/** Localized digest copy with the counts filled in (English when untranslated). */
export function familyDigestPushCopy(
  locale: string | null | undefined,
  counts: FamilyDigestCounts,
): CirclePushCopy {
  const template =
    FAMILY_DIGEST_PUSH_COPY[resolveCirclePushLocale(locale)] ?? FAMILY_DIGEST_PUSH_COPY.en;
  const fill = (text: string) =>
    text
      .replace(/\{\{prayed\}\}/g, String(Math.max(0, Math.trunc(counts.prayed))))
      .replace(/\{\{possible\}\}/g, String(Math.max(0, Math.trunc(counts.possible))));
  return { title: fill(template.title), body: fill(template.body) };
}

// ---------------------------------------------------------------------------
// Membership events (2026-11-30): removal, role change, ownership transfer
// ---------------------------------------------------------------------------

/**
 * Events about the recipient's own membership, sent to the affected member only
 * (never fanned out to the circle). Inbox rows use `kind: "circle"` with
 * `routeData.event` set to one of these, like the D33 events.
 */
export const CIRCLE_MEMBERSHIP_EVENT_TYPES = [
  "circle_removed",
  "circle_role_changed",
  "circle_ownership_offer",
  "circle_ownership_changed",
] as const;
export type CircleMembershipEventType = (typeof CIRCLE_MEMBERSHIP_EVENT_TYPES)[number];

export function isCircleMembershipEvent(value: unknown): value is CircleMembershipEventType {
  return (
    typeof value === "string" &&
    (CIRCLE_MEMBERSHIP_EVENT_TYPES as readonly string[]).includes(value)
  );
}

/** Provider TTL for membership pushes (the inbox row stays regardless). */
export const CIRCLE_MEMBERSHIP_PUSH_TTL_SECONDS = 24 * 60 * 60;

/**
 * Where a membership event opens: a removed member goes to their circles list
 * (they can no longer open that circle); every other event opens the circle's
 * own screen.
 */
export function circleMembershipEventHref(
  type: CircleMembershipEventType,
  circleId: string,
  circleType: "family" | "partner" | "khatm_group",
): string {
  if (type === "circle_removed") return "/circles";
  const id = encodeURIComponent(circleId);
  if (circleType === "family") return `/family?circleId=${id}`;
  if (circleType === "partner") return `/partner?circleId=${id}`;
  return `/khatm-groups?circleId=${id}`;
}

/**
 * Membership pushes have no per-kind toggle: they are about the recipient's
 * own account, so only the master switch (unset ⇒ on) can silence them.
 */
export function isCircleMembershipPushEnabled(prefs: CirclePushPrefs | null | undefined): boolean {
  if (!prefs || typeof prefs !== "object") return true;
  return prefs.masterEnabled !== false;
}

/**
 * Fixed, content-free copy (no circle or member names — shown on the lock
 * screen), in every app locale. Taken verbatim from the app catalog keys
 * `circles.inbox.<event>.title|body` (the neutral, content-free keys) so the
 * push and the inbox row read the same; `push.test.ts` checks the keys and that
 * no locale carries a placeholder.
 */
export const CIRCLE_MEMBERSHIP_PUSH_COPY: Record<
  CirclePushLocale,
  Record<CircleMembershipEventType, CirclePushCopy>
> = {
  en: {
    circle_removed: { title: "Circle membership", body: "You were removed from a circle." },
    circle_role_changed: {
      title: "Your circle role changed",
      body: "Your role in one of your circles was changed.",
    },
    circle_ownership_offer: {
      title: "Become a circle owner?",
      body: "You were asked to become the owner of one of your circles. Open it to accept or decline.",
    },
    circle_ownership_changed: {
      title: "Circle owner changed",
      body: "The owner of one of your circles has changed.",
    },
  },
  ar: {
    circle_removed: { title: "أُزلت من حلقة", body: "لم تعد عضوًا في إحدى حلقاتك." },
    circle_role_changed: { title: "تغيّر دورك", body: "تغيّر دورك في إحدى حلقاتك." },
    circle_ownership_offer: {
      title: "عرض ملكية حلقة",
      body: "عُرضت عليك ملكية إحدى حلقاتك. افتحها لتقبل أو ترفض.",
    },
    circle_ownership_changed: { title: "تغيّر مالك حلقة", body: "صار لإحدى حلقاتك مالك جديد." },
  },
  ur: {
    circle_removed: {
      title: "ایک حلقے سے ہٹا دیا گیا",
      body: "آپ اب اپنے ایک حلقے کے رکن نہیں رہے۔",
    },
    circle_role_changed: {
      title: "آپ کا کردار بدل گیا",
      body: "آپ کے ایک حلقے میں آپ کا کردار بدل گیا ہے۔",
    },
    circle_ownership_offer: {
      title: "حلقے کی ملکیت کی پیشکش",
      body: "آپ کو اپنے ایک حلقے کی ملکیت کی پیشکش کی گئی ہے۔ قبول یا رد کرنے کے لیے اسے کھولیں۔",
    },
    circle_ownership_changed: {
      title: "حلقے کا مالک بدل گیا",
      body: "آپ کے ایک حلقے کا نیا مالک ہے۔",
    },
  },
  id: {
    circle_removed: {
      title: "Dikeluarkan dari lingkaran",
      body: "Anda bukan lagi anggota salah satu lingkaran Anda.",
    },
    circle_role_changed: {
      title: "Peran Anda berubah",
      body: "Peran Anda di salah satu lingkaran Anda telah berubah.",
    },
    circle_ownership_offer: {
      title: "Kepemilikan lingkaran ditawarkan",
      body: "Anda ditawari kepemilikan salah satu lingkaran Anda. Buka untuk menerima atau menolak.",
    },
    circle_ownership_changed: {
      title: "Pemilik lingkaran berganti",
      body: "Salah satu lingkaran Anda punya pemilik baru.",
    },
  },
  tr: {
    circle_removed: {
      title: "Bir halkadan çıkarıldınız",
      body: "Artık halkalarınızdan birinin üyesi değilsiniz.",
    },
    circle_role_changed: {
      title: "Rolünüz değişti",
      body: "Halkalarınızdan birindeki rolünüz değişti.",
    },
    circle_ownership_offer: {
      title: "Halka sahipliği teklif edildi",
      body: "Halkalarınızdan birinin sahipliği size teklif edildi. Kabul etmek veya reddetmek için açın.",
    },
    circle_ownership_changed: {
      title: "Halkanın sahibi değişti",
      body: "Halkalarınızdan birinin yeni bir sahibi var.",
    },
  },
  bn: {
    circle_removed: {
      title: "একটি সার্কেল থেকে সরানো হয়েছে",
      body: "আপনি আর আপনার একটি সার্কেলের সদস্য নন।",
    },
    circle_role_changed: { title: "আপনার ভূমিকা বদলেছে", body: "আপনার একটি সার্কেলে আপনার ভূমিকা বদলেছে।" },
    circle_ownership_offer: {
      title: "সার্কেলের মালিকানার প্রস্তাব",
      body: "আপনাকে আপনার একটি সার্কেলের মালিকানার প্রস্তাব দেওয়া হয়েছে। গ্রহণ বা প্রত্যাখ্যান করতে এটি খুলুন।",
    },
    circle_ownership_changed: {
      title: "সার্কেলের মালিক বদলেছে",
      body: "আপনার একটি সার্কেলের নতুন মালিক হয়েছে।",
    },
  },
  ms: {
    circle_removed: {
      title: "Dikeluarkan daripada kumpulan",
      body: "Anda bukan lagi ahli salah satu kumpulan anda.",
    },
    circle_role_changed: {
      title: "Peranan anda berubah",
      body: "Peranan anda dalam salah satu kumpulan anda telah berubah.",
    },
    circle_ownership_offer: {
      title: "Pemilikan kumpulan ditawarkan",
      body: "Anda ditawarkan pemilikan salah satu kumpulan anda. Bukanya untuk terima atau tolak.",
    },
    circle_ownership_changed: {
      title: "Pemilik kumpulan bertukar",
      body: "Salah satu kumpulan anda ada pemilik baharu.",
    },
  },
  fa: {
    circle_removed: { title: "از یک حلقه حذف شدید", body: "دیگر عضو یکی از حلقه‌هایتان نیستید." },
    circle_role_changed: {
      title: "نقش شما تغییر کرد",
      body: "نقش شما در یکی از حلقه‌هایتان تغییر کرد.",
    },
    circle_ownership_offer: {
      title: "پیشنهاد مالکیت حلقه",
      body: "مالکیت یکی از حلقه‌هایتان به شما پیشنهاد شده است. برای پذیرفتن یا رد کردن آن را باز کنید.",
    },
    circle_ownership_changed: {
      title: "مالک حلقه تغییر کرد",
      body: "یکی از حلقه‌هایتان مالک تازه‌ای دارد.",
    },
  },
  fr: {
    circle_removed: {
      title: "Retiré d'un cercle",
      body: "Vous n'êtes plus membre de l'un de vos cercles.",
    },
    circle_role_changed: {
      title: "Votre rôle a changé",
      body: "Votre rôle a changé dans l'un de vos cercles.",
    },
    circle_ownership_offer: {
      title: "Propriété d'un cercle proposée",
      body: "On vous propose la propriété de l'un de vos cercles. Ouvrez-le pour accepter ou refuser.",
    },
    circle_ownership_changed: {
      title: "Nouveau propriétaire de cercle",
      body: "L'un de vos cercles a un nouveau propriétaire.",
    },
  },
  ha: {
    circle_removed: {
      title: "An cire ka daga da'ira",
      body: "Ba ka cikin mambobin ɗaya daga cikin da'irorinka yanzu.",
    },
    circle_role_changed: {
      title: "Matsayinka ya canza",
      body: "Matsayinka a ɗaya daga cikin da'irorinka ya canza.",
    },
    circle_ownership_offer: {
      title: "An ba ka tayin mallakar da'ira",
      body: "An ba ka tayin mallakar ɗaya daga cikin da'irorinka. Buɗe ta don karɓa ko ƙi.",
    },
    circle_ownership_changed: {
      title: "Mai da'ira ya canza",
      body: "Ɗaya daga cikin da'irorinka tana da sabon mai shi.",
    },
  },
  sw: {
    circle_removed: {
      title: "Umeondolewa kwenye duara",
      body: "Wewe si mwanachama tena wa mojawapo ya duara zako.",
    },
    circle_role_changed: {
      title: "Jukumu lako limebadilika",
      body: "Jukumu lako katika mojawapo ya duara zako limebadilika.",
    },
    circle_ownership_offer: {
      title: "Umiliki wa duara umependekezwa",
      body: "Umependekezewa umiliki wa mojawapo ya duara zako. Lifungue ili ukubali au ukatae.",
    },
    circle_ownership_changed: {
      title: "Mmiliki wa duara amebadilika",
      body: "Mojawapo ya duara zako lina mmiliki mpya.",
    },
  },
  ru: {
    circle_removed: {
      title: "Вас удалили из круга",
      body: "Вы больше не участник одного из ваших кругов.",
    },
    circle_role_changed: {
      title: "Ваша роль изменилась",
      body: "Ваша роль в одном из ваших кругов изменилась.",
    },
    circle_ownership_offer: {
      title: "Вам предлагают владение кругом",
      body: "Вам предложили стать владельцем одного из ваших кругов. Откройте его, чтобы принять или отклонить.",
    },
    circle_ownership_changed: {
      title: "У круга новый владелец",
      body: "У одного из ваших кругов новый владелец.",
    },
  },
  az: {
    circle_removed: {
      title: "Halqadan çıxarıldınız",
      body: "Artıq halqalarınızdan birinin üzvü deyilsiniz.",
    },
    circle_role_changed: {
      title: "Rolunuz dəyişdi",
      body: "Halqalarınızdan birində rolunuz dəyişdi.",
    },
    circle_ownership_offer: {
      title: "Halqanın sahibliyi təklif edildi",
      body: "Halqalarınızdan birinin sahibliyi sizə təklif edildi. Qəbul etmək və ya rədd etmək üçün açın.",
    },
    circle_ownership_changed: {
      title: "Halqanın sahibi dəyişdi",
      body: "Halqalarınızdan birinin yeni sahibi var.",
    },
  },
  ps: {
    circle_removed: {
      title: "له یوې حلقې لرې شوئ",
      body: "تاسو نور د خپلو حلقو د یوې غړی نه یاست.",
    },
    circle_role_changed: {
      title: "ستاسو رول بدل شو",
      body: "ستاسو په یوه حلقه کې ستاسو رول بدل شو.",
    },
    circle_ownership_offer: {
      title: "د حلقې د خاوندۍ وړاندیز",
      body: "تاسو ته د خپلو حلقو د یوې خاوندي وړاندې شوې. د منلو یا ردولو لپاره یې پرانیزئ.",
    },
    circle_ownership_changed: {
      title: "د حلقې خاوند بدل شو",
      body: "ستاسو د یوې حلقې نوی خاوند دی.",
    },
  },
  so: {
    circle_removed: {
      title: "Waa lagaa saaray goobaabin",
      body: "Hadda xubin kama tihid mid ka mid ah goobaabinnadaada.",
    },
    circle_role_changed: {
      title: "Doorkaaga wuu isbeddelay",
      body: "Doorkaaga mid ka mid ah goobaabinnadaada wuu isbeddelay.",
    },
    circle_ownership_offer: {
      title: "Lahaanshaha goobaabin ayaa laguu soo bandhigay",
      body: "Waxaa laguu soo bandhigay lahaanshaha mid ka mid ah goobaabinnadaada. Fur si aad u aqbasho ama u diiddo.",
    },
    circle_ownership_changed: {
      title: "Milkiilaha goobaabinta wuu isbeddelay",
      body: "Mid ka mid ah goobaabinnadaada wuxuu leeyahay milkiile cusub.",
    },
  },
  uz: {
    circle_removed: {
      title: "Halqadan chiqarildingiz",
      body: "Siz endi halqalaringizdan birining a'zosi emassiz.",
    },
    circle_role_changed: {
      title: "Rolingiz o'zgardi",
      body: "Halqalaringizdan birida rolingiz o'zgardi.",
    },
    circle_ownership_offer: {
      title: "Halqa egaligi taklif qilindi",
      body: "Sizga halqalaringizdan birining egaligi taklif qilindi. Qabul qilish yoki rad etish uchun oching.",
    },
    circle_ownership_changed: {
      title: "Halqa egasi o'zgardi",
      body: "Halqalaringizdan birining yangi egasi bor.",
    },
  },
  kk: {
    circle_removed: {
      title: "Шеңберден шығарылдыңыз",
      body: "Сіз енді шеңберлеріңіздің бірінің мүшесі емессіз.",
    },
    circle_role_changed: {
      title: "Рөліңіз өзгерді",
      body: "Шеңберлеріңіздің бірінде рөліңіз өзгерді.",
    },
    circle_ownership_offer: {
      title: "Шеңбер иелігі ұсынылды",
      body: "Сізге шеңберлеріңіздің бірінің иелігі ұсынылды. Қабылдау немесе бас тарту үшін ашыңыз.",
    },
    circle_ownership_changed: {
      title: "Шеңбер иесі өзгерді",
      body: "Шеңберлеріңіздің бірінің жаңа иесі бар.",
    },
  },
  ku: {
    circle_removed: { title: "لە بازنەیەک لابرایت", body: "ئیتر ئەندامی یەکێک لە بازنەکانت نیت." },
    circle_role_changed: { title: "ڕۆڵەکەت گۆڕا", body: "ڕۆڵەکەت لە یەکێک لە بازنەکانتدا گۆڕا." },
    circle_ownership_offer: {
      title: "پێشنیاری خاوەندارێتی بازنە",
      body: "خاوەندارێتی یەکێک لە بازنەکانت پێشنیار کرا بۆت. بیکەرەوە بۆ وەرگرتن یان ڕەتکردنەوە.",
    },
    circle_ownership_changed: {
      title: "خاوەنی بازنە گۆڕا",
      body: "یەکێک لە بازنەکانت خاوەنێکی نوێی هەیە.",
    },
  },
  bs: {
    circle_removed: {
      title: "Uklonjeni ste iz kruga",
      body: "Više niste član jednog od svojih krugova.",
    },
    circle_role_changed: {
      title: "Vaša uloga se promijenila",
      body: "Vaša uloga u jednom od vaših krugova se promijenila.",
    },
    circle_ownership_offer: {
      title: "Ponuđeno vam je vlasništvo kruga",
      body: "Ponuđeno vam je vlasništvo jednog od vaših krugova. Otvorite ga da prihvatite ili odbijete.",
    },
    circle_ownership_changed: {
      title: "Krug ima novog vlasnika",
      body: "Jedan od vaših krugova ima novog vlasnika.",
    },
  },
  sq: {
    circle_removed: {
      title: "U hoqët nga një rreth",
      body: "Nuk jeni më anëtar i njërit prej rretheve tuaja.",
    },
    circle_role_changed: {
      title: "Roli juaj ndryshoi",
      body: "Roli juaj në njërin prej rretheve tuaja ndryshoi.",
    },
    circle_ownership_offer: {
      title: "U ofrua pronësia e rrethit",
      body: "Ju është ofruar pronësia e njërit prej rretheve tuaja. Hapeni për ta pranuar ose refuzuar.",
    },
    circle_ownership_changed: {
      title: "Pronari i rrethit ndryshoi",
      body: "Njëri prej rretheve tuaja ka pronar të ri.",
    },
  },
  ky: {
    circle_removed: {
      title: "Топтон чыгарылдыңыз",
      body: "Сиз мындан ары топторуңуздун биринин мүчөсү эмессиз.",
    },
    circle_role_changed: {
      title: "Ролуңуз өзгөрдү",
      body: "Топторуңуздун биринде ролуңуз өзгөрдү.",
    },
    circle_ownership_offer: {
      title: "Топко ээлик сунушталды",
      body: "Сизге топторуңуздун биринин ээлиги сунушталды. Кабыл алуу же баш тартуу үчүн ачыңыз.",
    },
    circle_ownership_changed: {
      title: "Топтун ээси өзгөрдү",
      body: "Топторуңуздун биринин жаңы ээси бар.",
    },
  },
  tg: {
    circle_removed: {
      title: "Аз ҳалқа хориҷ шудед",
      body: "Шумо дигар аъзои яке аз ҳалқаҳоятон нестед.",
    },
    circle_role_changed: {
      title: "Нақши шумо иваз шуд",
      body: "Нақши шумо дар яке аз ҳалқаҳоятон иваз шуд.",
    },
    circle_ownership_offer: {
      title: "Соҳибии ҳалқа пешниҳод шуд",
      body: "Ба шумо соҳибии яке аз ҳалқаҳоятон пешниҳод шуд. Барои қабул ё рад кардан онро кушоед.",
    },
    circle_ownership_changed: {
      title: "Соҳиби ҳалқа иваз шуд",
      body: "Яке аз ҳалқаҳоятон соҳиби нав дорад.",
    },
  },
  tk: {
    circle_removed: {
      title: "Topardan aýryldyňyz",
      body: "Siz indi toparlaryňyzyň biriniň agzasy däl.",
    },
    circle_role_changed: {
      title: "Rolyňyz üýtgedi",
      body: "Toparlaryňyzyň birinde rolyňyz üýtgedi.",
    },
    circle_ownership_offer: {
      title: "Topar eýeçiligi teklip edildi",
      body: "Size toparlaryňyzyň biriniň eýeçiligi teklip edildi. Kabul etmek ýa-da ret etmek üçin açyň.",
    },
    circle_ownership_changed: {
      title: "Toparyň eýesi üýtgedi",
      body: "Toparlaryňyzyň biriniň täze eýesi bar.",
    },
  },
  hi: {
    circle_removed: { title: "एक सर्कल से हटाया गया", body: "आप अब अपने एक सर्कल के सदस्य नहीं हैं।" },
    circle_role_changed: { title: "आपकी भूमिका बदल गई", body: "आपके एक सर्कल में आपकी भूमिका बदल गई है।" },
    circle_ownership_offer: {
      title: "सर्कल के स्वामित्व का प्रस्ताव",
      body: "आपको अपने एक सर्कल के स्वामित्व का प्रस्ताव मिला है। स्वीकार या अस्वीकार करने के लिए इसे खोलें।",
    },
    circle_ownership_changed: {
      title: "सर्कल का मालिक बदल गया",
      body: "आपके एक सर्कल का नया मालिक है।",
    },
  },
};

export function circleMembershipPushCopy(
  locale: string | null | undefined,
  type: CircleMembershipEventType,
): CirclePushCopy {
  const table =
    CIRCLE_MEMBERSHIP_PUSH_COPY[resolveCirclePushLocale(locale)] ?? CIRCLE_MEMBERSHIP_PUSH_COPY.en;
  return table[type];
}
