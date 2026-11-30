# Proof log: Salah times in polar regions

- **Feature:** what the app shows when a Salah time does not occur at the user's place: detection of the day (normal / no true night / midnight sun / polar night), four estimation methods, the "estimated" label on every surface, the "Polar regions" setting and the guide screen.
- **Code:** `apps/app/src/lib/polar-times.ts` (detection), `apps/app/src/lib/prayer-times.ts` (`PolarMethodKey`, `computePrayerTimes`, `estimatedSlotsOf`), `apps/app/src/lib/polar-hadith.ts`, `apps/app/src/components/polar/*`, `apps/app/src/app/polar-times.tsx`, `apps/app/src/lib/settings/defs/prayer-times.ts` (`prayer-times.polarMethod`, `prayer-times.polarGuide`), `packages/shared/src/fiqh/differences.ts` (`isha.noTime`). Copy: `polar.*` and `fiqh.diff.isha.noTime.*` in `apps/app/src/i18n/*.json`.
- **Review:** AI proof-backed review (D11), 2026-11-30.
- **Scope of the claims:** the app issues no fatwa. It shows the hadith from the dataset, what each classical passage and each council decision says, and the times its chosen method gives. It recommends the local masjid's timetable first (`polar.guide.masjid.*`) and keeps the disclaimer "For your own situation, consult a qualified scholar." (`fiqh.disclaimer`).

## 0. How the sources were checked

Every passage below was read on a fetched page on 2026-11-30 and the load-bearing Arabic is quoted (vowel marks removed, except the hadith, which is quoted as the dataset has it). "Verified" means the text was seen on the page named. Where only a secondary copy was reachable this is said.

| Kind                          | Where it was read                                                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hadith                        | `fawazahmed0/hadith-api@1` on jsDelivr — the corpus `apps/app/src/api/hadith-remote.ts` loads                                                      |
| Classical books               | shamela.ws book pages (volume / page as Shamela shows them); for some pages the wording was read from the OpenITI copy of the same Shamela edition |
| Muslim World League decisions | reproduced in _Fatawa wa-Istisharat al-Islam al-Yawm_ on shamela.ws (book 894); decision 6 also quoted in full by the ECFR                         |
| Saudi decision 61             | binbaz.org.sa (fatwa 12038), which gives its own print source: _Majmu' Fatawa Ibn Baz_ 15/292                                                      |
| Permanent Committee           | _Fatawa al-Lajnah al-Da'imah_, first collection, on shamela.ws (book 8381)                                                                         |
| ECFR decisions                | Wayback Machine snapshots of e-cfr.org (the live site sits behind a bot challenge)                                                                 |

**Page-number caveat.** Volume / page numbers are those of the Shamela editions. For al-Majmu' 3/41, Sharh Sahih Muslim 18/66, Matalib Uli al-Nuha 1/315–316 and Nihayat al-Muhtaj 1/362 the page comes from OpenITI page markers and could be off by one page. None of those four is cited in the app's copy; they are supporting only.

## 1. The hadith: the long days of the Dajjal

| Ref                                                                               | Corpus id in the app | Checked                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sahih Muslim 2937 (Abd al-Baqi), Kitab al-Fitan, narrated by al-Nawwas ibn Sam'an | `muslim:7373`        | Verified against `editions/ara-muslim/7373.json` and `eng-muslim/7373.json`: `hadithnumber` 7373, `arabicnumber` "2937.01", book 54 ("The Book of Tribulations and Portents of the Last Hour"), in-book number 134. The Arabic contains «قُلْنَا يَا رَسُولَ اللَّهِ فَذَلِكَ الْيَوْمُ الَّذِي كَسَنَةٍ أَتَكْفِينَا فِيهِ صَلاَةُ يَوْمٍ قَالَ " لاَ اقْدُرُوا لَهُ قَدْرَهُ "». The dataset's `grades` list is empty; the hadith is in Sahih Muslim, so it is sahih. |

**Numbering pitfall** (as in `proofs/madhhab.md`): Sahih Muslim's corpus numbering is sequential. The link must use `muslim:7373`; the print number 2937 is shown to the reader as the citation.

**How the app shows it.** Nothing is typed in. `PolarHadithCard` loads the row through the existing cache-first loader (`ensureHadithItem("muslim:7373")` → `fetchRemoteCollection("muslim")`) and cuts the passage out of the dataset text at render time (`arabicEstimatePassage`, `englishEstimatePassage`). The constants in `polar-hadith.ts` are locators (a few words used to find the place in the corpus text) and are never rendered. If the locators are not found, no excerpt is shown, only the reference and "Read the full hadith". The English meaning is the dataset's English edition, labelled as English in other UI languages (D45); the reader's own translation is in the hadith reader.

**What the hadith does not say.** It speaks of the Dajjal's days. It names no latitude, no "nearest land" and no method; the bracketed words in the English edition are the translator's. The guide says so: "It speaks of those days, not of latitudes; applying it to polar regions is an analogy made by the scholars and councils below." That the analogy is the councils' own is verified: MWL decision 6 ends «وذلك قياسا على التقدير الوارد في حديث الدجال» (§4.1), and al-Ramli extends the Dajjal estimate with «ويجري ذلك فيما لو مكثت الشمس عند قوم مدة» (_Nihayat al-Muhtaj_ 1/362, OpenITI page).

## 2. The four schools: a land where the time of Isha never enters (`isha.noTime`)

The classical discussion is about a land where twilight does not disappear before dawn. No passage quoted here rules on a sun that stays up for weeks; the guide says this in `polar.guide.schools.intro`. Each school's cell cites only the work that holds the passage (the row is built by hand in `differences.ts`, not with `row()`, so the school's general manuals are not attached to a claim they do not make).

### Hanafi — two positions, both authenticated

- **Source:** Ibn 'Abidin, _Radd al-Muhtar 'ala al-Durr al-Mukhtar_, Kitab al-Salah, «مطلب في فاقد وقت العشاء كأهل بلغار», 1/362–366 (shamela.ws/book/21613/357–361; Shamela labels the edition "ط الحلبي"). Verified.
- **Obligation with an estimated time:** the Durr's text «(وفاقد وقتهما) كبلغار ... (مكلف بهما فيقدر لهما) ولا ينوي القضاء لفقد وقت الأداء به أفتى البرهان الكبير واختاره الكمال».
- **No obligation, the cause being absent:** «(وقيل لا) يكلف بهما لعدم سببهما ... وبه أفتى البقالي، ووافقه الحلواني والمرغيناني». Ibn 'Abidin on al-Halwani: «وكان الحلواني يفتي بوجوب القضاء ثم وافق البقالي ... ورجع إلى قول البقالي بعدم الوجوب».
- **Ibn 'Abidin's conclusion (1/365):** «والحاصل أنهما قولان مصححان، ويتأيد القول بالوجوب بأنه قال به إمام مجتهد وهو الإمام الشافعي».
- **Copy:** `fiqh.diff.isha.noTime.hanafi` states both positions with their holders and "which Ibn 'Abidin calls both authenticated". It does not pick one.
- **Not claimed:** the dispute is about Isha and Witr only («وفاقد وقتهما»). Ibn 'Abidin does not adopt the "nearest land" method for the school — he calls it the Shafi'i reading and «فلا يقضي على مذهبنا» (1/363). The Durr adds that the Dajjal hadith does not settle this case (1/365). The app's copy attributes no estimation method to the Hanafi school.

### Shafi'i — by the nearest land

- **al-Nawawi, _Rawdat al-Talibin_ 1/182** (shamela.ws/book/499/180), verified: «أما الساكنون بناحية تقصر لياليهم، ولا يغيب عنهم الشفق، فيصلون العشاء إذا مضى من الزمان قدر ما يغيب فيه الشفق في أقرب البلاد إليهم».
- **al-Khatib al-Shirbini, _Mughni al-Muhtaj_ 1/302** (shamela.ws/book/11444/218), verified: «يقدرون قدر ما يغيب فيه الشفق بأقرب البلاد إليهم ... فإن كان شفقهم يغيب عند ربع ليلهم مثلا اعتبر من ليل هؤلاء بالنسبة».
- **Ibn Hajar al-Haytami, _Tuhfat al-Muhtaj_ 1/424** (shamela.ws/book/9059/425), verified: «ومر أن من لا شفق لهم يعتبر بأقرب بلد إليهم ... وإنما الذي ينبغي أن ينسب وقت المغرب عند أولئك إلى ليلهم».
- **Supporting:** al-Ramli, _Nihayat al-Muhtaj_ 1/369 (shamela.ws/book/3565/367), same line; al-Nawawi, _al-Majmu'_ 3/41 (OpenITI page).
- **Copy:** `fiqh.diff.isha.noTime.shafii` — the Rawdah's rule, then "later commentaries apply this in proportion to the length of the night".
- **Not claimed:** "nearest land" is not defined by a latitude; the "quarter" and "sixth" in the commentaries are examples («مثلا») and are not repeated.

### Maliki — no separate relied-upon ruling found

- **al-Hattab, _Mawahib al-Jalil_ 1/388** (shamela.ws/book/569/387), Bab mawaqit al-salah, tanbih 5, verified: he cites the Dajjal hadith and Qadi 'Iyad's comment, then «(قلت:) ومثله ما ذكره القرافي في كتاب اليواقيت عن الشافعية في قطر يطلع فيه الفجر قبل غروب الشفق ... فذكر عن إمام الحرمين أنه قال لا تصلى العشاء حتى يغيب الشفق، ولا تكون قضاء لبقاء وقتها ويتحرى بصلاة الصبح فجر من يليهم من البلاد ... وكأنه ارتضاه».
- **Copy:** `fiqh.diff.isha.noTime.maliki` opens with "We found no separate ruling in the school's relied-upon books", then reports what al-Hattab says, naming the view as a Shafi'i one quoted through al-Qarafi.
- **Not claimed:** this is not presented as the Maliki mu'tamad. Al-Qarafi's _al-Yawaqit_ itself was not opened (unverified, §9).

### Hanbali — the Dajjal's days only

- **al-Buhuti, _Kashshaf al-Qina'_ 1/256–257** (shamela.ws/book/21642/249), Bab shurut al-salah, verified: «فيقدر للصلاة في تلك الأيام بقدر ما كان في الأيام المعتادة ... بل يقدر الوقت بزمن يساوي الزمن الذي كان في الأيام المعتادة ... والليلة في ذلك كاليوم، فإذا كان الطول يحصل في الليل كان للصلاة في الليل ما يكون لها في النهار».
- **Copy:** `fiqh.diff.isha.noTime.hanbali` opens with "We found no explicit text for this case", then reports al-Buhuti on the Dajjal's days.
- **Not claimed:** no Hanbali ruling for a land where twilight does not disappear. _Al-Insaf_ and _al-Mughni_ were not found to address it (the second was not searched; §9).

## 3. Reading "estimate" by the ordinary days of the same place

This is the basis of the **nearest day** method (§6).

- al-Buhuti, _Kashshaf al-Qina'_ 1/256–257: the times are estimated «بقدر ما كان في الأيام المعتادة» (verified, §2).
- Saudi decision 61 reads the hadith the same way: «وأمرهم أن يوزعوها على أوقاتها اعتبارا بالأبعاد الزمنية التي بين أوقاتها في اليوم العادي في بلادهم» (verified, §4.3).
- Ibn 'Abidin quoting _al-Hilya_, 1/363: «ظاهر حديث الدجال يفيد التقدير في خصوص ذلك البلد» (verified).
- al-Nawawi, _Sharh Sahih Muslim_ 18/66 (OpenITI page): «أنه إذا مضى بعد طلوع الفجر قدر ما يكون بينه وبين الظهر كل يوم فصلوا الظهر ...».
- MWL decision 3, for the twilight case: «بحسب آخر فترة يتمايز فيها الشفقان» (verified, §4.2); the ECFR describes communities that keep praying Isha «في الوقت المقدر للصلاة قبل رمضان» when the sign vanishes (decision 2/22, Wayback snapshot).

**Limit, stated in the app:** no council decision we found prescribes "the nearest day" for a sun that does not set; for that case the councils name the nearest land. `polar.methodDesc.nearestDay` ends "no council decision we found names it for a sun that does not set."

## 4. Contemporary councils

### 4.1 Islamic Fiqh Council, Muslim World League — decision 6, 9th session (Makkah, 12–19 Rajab 1406 AH)

Read at shamela.ws/book/894/8349–8350 and in the ECFR's full quotation (the Shamela copy drops a few words of one sentence; the ECFR copy is complete). Verified.

- Three zones: «المنطقة الأولى ... ما بين خطي العرض (45) درجة و(48) درجة»; «المنطقة الثانية ... ما بين خطي عرض (48) درجة و(66) درجة ... وتنعدم فيها بعض العلامات الفلكية للأوقات في عدد من أيام السنة»; «المنطقة الثالثة ... فوق خط عرض (66) درجة ... إلى القطبين».
- Zone 1: the actual times.
- Zone 2: «يعين وقت صلاة العشاء والفجر بالقياس النسبي على نظيريهما، في ليل أقرب مكان تتميز فيه علامات وقتي العشاء والفجر، ويقترح مجلس المجمع خط (45) درجة».
- Zone 3: «أن تقدر جميع الأوقات بالقياس الزمني على نظائرها في خط عرض (45) درجة، وذلك بأن تقسم الأربع والعشرون ساعة في المنطقة من (66) درجة إلى القطبين، كما تقسم الأوقات الموجودة في خط عرض (45) درجة ... وذلك قياسا على التقدير الوارد في حديث الدجال».
- **Copy:** `polar.guide.councils.mwl1406.*`. "Proposes" is kept for zone 2; zone 3 is stated as the decision states it.
- **Not verified:** the Gregorian year. The page gives the Hijri dates only, so the app's title says "1406 AH" without a Gregorian year.

### 4.2 Islamic Fiqh Council, Muslim World League — decision 3, 5th session (10/4/1402 AH = 4/2/1982)

Read at shamela.ws/book/894/8353–8354. Verified.

- «الأولى: تلك التي يستمر فيها الليل أو النهار أربعا وعشرين ساعة فأكثر ... تقدر مواقيت الصلاة والصيام وغيرهما في تلك الجهات، على حسب أقرب الجهات إليها، مما يكون فيها ليل ونهار متمايزان في ظرف أربع وعشرين ساعة.»
- «الثانية: البلاد التي لا يغيب فيها شفق الغروب حتى يطلع الفجر ... يقدر وقت العشاء الآخرة والإمساك في الصوم، ووقت صلاة الفجر، بحسب آخر فترة يتمايز فيها الشفقان.»
- «الثالثة: تلك التي يظهر فيها الليل والنهار خلال أربع وعشرين ساعة، وتتمايز فيها الأوقات» — Salah at its times.
- **Copy:** `polar.guide.councils.mwl1402.*`.
- The 9th-session decision uses a different method and does not say it repeals this one; the app shows both.

### 4.3 Council of Senior Scholars, Saudi Arabia — decision 61 (12/4/1398 AH); Permanent Committee fatwa 2769

Decision read at binbaz.org.sa/fatwas/12038 (its source note: _Tuhfat al-Ikhwan_ p. 164; _Majmu' Fatawa Ibn Baz_ 15/292). Fatwa 2769 read in _Fatawa al-Lajnah al-Da'imah_ 6/132–138 (shamela.ws/book/8381/4151–4157); it restates the decision's substance without its number. Verified.

- «من كان يقيم في بلاد يتمايز فيها الليل من النهار بطلوع فجر وغروب شمس إلا أن نهارها يطول جدا في الصيف، ويقصر في الشتاء، وجب عليه أن يصلي الصلوات الخمس في أوقاتها المعروفة شرعا».
- «من كان يقيم في بلاد لا تغيب عنها الشمس صيفا ولا تطلع فيها الشمس شتاء ... وجب عليهم أن يصلوا الصلوات الخمس في كل أربع وعشرين ساعة، وأن يقدروا لها أوقاتها، ويحددوها معتمدين في ذلك على أقرب بلاد إليهم تتمايز فيها أوقات الصلوات المفروضة بعضها من بعض».
- Fasting: «... بطلوع فجر كل يوم وغروب شمسه في أقرب البلاد إليهم ... إذ لا فارق بين الصوم والصلاة».
- **Copy:** `polar.guide.councils.saudi61.*`; `polar.guide.methods.fasting`; the two "…Unavailable" notes ("The councils cited in the guide hold that the five daily Salah remain due").
- **Discrepancy recorded:** the MWL decision 3 preamble cites this decision as «رقم (16) في 21/4/1398هـ». The app follows binbaz.org.sa and _Majmu' Fatawa Ibn Baz_ ("61", 12/4/1398). Which print is right was not settled from a primary copy (§9).
- **Not claimed:** the decision names no latitude and no Makkah reference. It has no separate clause for twilight that never ends while the sun still sets.

### 4.4 European Council for Fatwa and Research

Read in Wayback snapshots of e-cfr.org. Verified.

- **Decision 41 (2/12), 12th session, Dublin, 6–10 Dhu al-Qa'da 1424 AH (31 Dec 2003 – 4 Jan 2004):** confirms MWL decision 6 and quotes it; then «ونظرا إلى أن هذه القضية اجتهادية وليست فيها نصوص قطعية فلا يرى المجلس حرجا في الاعتماد على تقديرات أخرى صادرة من هيئات فتوى إسلامية ... وينصح المجلس ... باتباع الطريقة التي ذكرها المجلس والمتفقة مع ما انتهى إليه المجمع الفقهي».
- **Decision 3 (3/3), 3rd session, Cologne, 4–7 Safar 1420 AH (19–22 May 1999):** «جواز الجمع بين هاتين الصلاتين في أوروبا في فترة الصيف حين يتأخر وقت العشاء إلى منتصف الليل أو تنعدم علامته كليا ... وينبه المجلس إلى أن لا يلجأ المسلم إلى الجمع من غير حاجة».
- **Copy:** `polar.guide.councils.ecfr.*` ("seeing no harm in other estimates", "only when there is a need").
- **Not claimed:** the 12° and 90-minute alternatives the decision mentions are not offered as methods. The app does not offer or recommend combining; it only reports that the decision allows it.

## 5. Detection (no religious claim)

`classifyPolarDay` uses `adhan` 4.4.6 only; nothing computes the sun.

| Kind          | Rule                                                                                                                                                                                                                        | Handling                                                                                                                                                                                                                                                         |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| normal        | every time occurs, in order, and each twilight sign appears                                                                                                                                                                 | —                                                                                                                                                                                                                                                                |
| no true night | the sun rises and sets, but under the method's own angle with the "middle of the night" fallback `adhan` returns exactly the middle of the night for Fajr or Isha — which it does only when the sun never reaches the angle | **Already handled** by the existing high-latitude rule (`prayer-times.highLatitudeRule`): all six times are computed, none is flagged as a polar estimate (test: "no true night is already covered by the high-latitude rule"). The guide links to that setting. |
| midnight sun  | a time is missing or out of order, in the summer half of the year                                                                                                                                                           | polar method                                                                                                                                                                                                                                                     |
| polar night   | the same, in the winter half of the year                                                                                                                                                                                    | polar method                                                                                                                                                                                                                                                     |

**Finding recorded:** `adhan`'s shadow-length Asr breaks down while the noon sun is within a few degrees of the horizon: around the polar night it lands at or before Dhuhr (Tromsø, 15–26 November 2026), and in the polar night itself it still returns a value although no sun casts a shadow. Such an Asr is reported as not occurring (`astronomicalTimes`), and those days count as polar-night days. For the same reason the nearest-day and nearest-latitude methods search for the nearest day / latitude where all six times occur **in order**, with plain `adhan` calculations at each candidate; in the midnight sun the result equals `adhan`'s own `AqrabYaum` / `AqrabBalad` exactly (tests), in the polar night `adhan`'s own resolvers return Asr before Dhuhr and are not used.

**Not covered by this feature (unverified, existing behavior):** the three high-latitude rules for the no-true-night season (middle of the night, one-seventh of the night, twilight angle) are `adhan`'s conventions. No primary source prescribing one-seventh or one-half of the night was found (§9). Their labels describe the calculation and make no religious claim; the guide attributes no source to them.

## 6. The methods and what each rests on

| Method (`PolarMethodKey`) | Calculation                                                                                                        | Basis                                                                                                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `latitude45`              | `adhan` at latitude 45° (same hemisphere), same meridian, same date; Dhuhr is the place's own                      | MWL decision 6, zone 3 (§4.1), confirmed by ECFR decision 41 (§4.4). The decision's zone 3 starts at 66°; the app applies the method on any day a time does not occur, which below 66° happens only on the few days a year the sun barely sets or rises. |
| `nearestLatitude`         | the nearest latitude toward the equator (0.5° steps, same meridian) where all six times occur in order             | "the nearest land": Saudi decision 61 (§4.3), MWL decision 3 category 1 (§4.2), the Shafi'i texts for Isha (§2). The step and "same meridian" are the app's (and `adhan`'s) way of making "nearest" computable; no source defines it numerically.        |
| `nearestDay`              | the nearest date (±1, ±2 …) at the same place on which all six times occur in order, its clock times read on today | §3, with its stated limit                                                                                                                                                                                                                                |
| `unavailable`             | none: a missing time shows "—"                                                                                     | the app's previous behavior; for people who follow a local timetable                                                                                                                                                                                     |

**Considered and left out — Makkah times.** Dar al-Ifta al-Misriyya fatwa 231 (31 July 2011, Dr 'Ali Gomaa; dar-alifta.org/ar/fatwa/details/11133) proposes that people in places with 18-hour days or more fast the number of hours Makkah fasts, starting from their local dawn. That is a fasting rule about a number of hours, not a method for the five Salah times, and the section of fatwa 2347 that concerns Salah was not read. No cited basis for "Makkah's Salah times" was verified, so the method is not offered (§9).

## 7. The default: `latitude45`

- The principle with the widest support in the sources is estimation by the nearest land where the times are distinct: Saudi decision 61, Permanent Committee fatwa 2769, MWL decision 3, and the Shafi'i texts (§2, §4).
- Of the two concrete readings the app can compute, latitude 45° is the only one a council decision specifies for places above 66° (MWL decision 6), and a second council confirms and advises it (ECFR decision 41). MWL decision 6 itself presents 45° as «أقرب الأماكن التي تتيسر فيها العبادة أو التمييز».
- The literal nearest latitude sits on the edge of the midnight sun, where the night is minutes long: Maghrib, Isha and Fajr fall within about half an hour of one another (Tromsø, 19 June 2026: 00:25, 00:31, 01:01). It is offered, with that stated in its description, but is not the default.
- No source says not to estimate; the councils say the five Salah remain due in every 24 hours. So the default is not `unavailable`.
- The default is not presented as the correct view. The guide lists all methods with today's times, asks the user to "choose the one your community follows", and puts the local masjid's timetable first.

## 8. What the app does with an estimate

- **Label.** A time that is not the place's own is flagged per marker (`estimatedSlotsOf`). Screens with room show the word "Estimated" (schedule card, guide) and screen readers hear "(estimated)"; compact surfaces prefix "≈" (hero row, tracker times, Ramadan suhoor / iftar, widgets, watch, Live Activity). Salah reminders read "{{prayer}} time (estimated)"; the suhoor alarm reads "Fajr (estimated) is in 45 minutes."
- **Nudges that show no time.** Muhasabah "Isha + 90", takbir after Salah, the preferred-time reminder and the focus-lock window (shield body and soft prompt) add one shared line when the time they hang on is an estimate: "Based on an estimated Salah time." (`polar.basedOnEstimate`, `lib/polar-estimate-note.ts`). A focus window anchored to the masjid's iqamah is not labelled.
- **Native surfaces.** Swift (`Decodable`) and Kotlin (`org.json` `opt*`) decoders ignore unknown keys, so the snapshot's new optional `estimated` fields are safe; native code is unchanged and prints the time strings, which already carry "≈". The word "Estimated" itself is not shown on native widgets (gap noted in `docs/BACKLOG.md`).
- **Sky.** The hero sky and day timeline are drawn from the real sun (`computeLocationAstronomicalTimes`), never from estimated times.
- **Auto-Qaza (owner decision, 2026-11-30).** Conservative: no Salah is marked missed automatically on a day where any time is missing or estimated, nor on a night that ends at a missing or estimated Fajr (`auto-qaza/rules.ts`, tests "auto-Qaza never judges a Salah on an estimated time" and the season-edge cases).
- **Fasting.** Suhoor and iftar follow the same method. Basis: Saudi decision 61 («إذ لا فارق بين الصوم والصلاة») and MWL decision 3 («مواقيت الصلاة والصيام وغيرهما»).

## 9. Not verified, and so not claimed

- Al-Qarafi's _al-Yawaqit_ and _al-Dhakhira_ (only al-Hattab's abridged report was read); Ibn Qudamah's _al-Mughni_ (not searched). The Maliki and Hanbali cells say "we found no …" instead.
- Ibn Taymiyyah, _Mukhtasar al-Fatawa al-Misriyya_ 1/38: seen only as quoted in a Dar al-Ifta fatwa; not cited in the app.
- The MWL originals on themwl.org and the live e-cfr.org pages (reproductions and archive snapshots were used).
- The Gregorian date of the MWL 9th session; the session and date of ECFR decision 2/22; the number and date of a later MWL clarification on combining (quoted in Dar al-Ifta fatwa 2259). None of these appears in the app.
- Whether the Saudi decision is no. 61 of 12/4/1398 or no. 16 of 21/4/1398 (§4.3).
- Any primary source for night-fraction rules (one-half, one-seventh). Seen only as illustrations: «قيل إن ما بين المغرب والعشاء نصف سدس الليل» (_al-Majmu'_ 3/41), "a quarter, for example" (_Mughni al-Muhtaj_), "after a third of the night, for example" (MWL decision 6). The app attributes no source to them.
- Makkah's times as a reference for the five Salah (§6).
- Whether the Dar al-Fikr print of _Radd al-Muhtar_ has the same pagination as the Shamela edition cited.

## 10. Tests

`apps/app/src/lib/polar-times.test.ts` (detection at Tromsø summer / winter / season edges, London, Edinburgh, Stockholm, McMurdo, Makkah; each method against `adhan` called directly; the flag in next Salah, schedule, tracker time map, widget snapshot, Ramadan, reminders; auto-Qaza), `polar-hadith.test.ts`, `components/polar/polar-guide.test.tsx` (guide, note, schedule card), `settings/defs/prayer-times.test.ts` (setting + visibility), `hooks/use-home-hero.test.ts` (hero flag, real sky), plus the existing "missing time" suites (`high-latitude-consumers.test.ts`, `prayer-times.high-latitude.test.ts`), which now pin the `unavailable` method.
