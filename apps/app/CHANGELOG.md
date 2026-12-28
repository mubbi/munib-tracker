# Changelog

## [1.10.2](https://github.com/mubbi/munib-tracker/compare/app-v1.10.1...app-v1.10.2) (2026-12-28)


### Bug Fixes

* **app:** harden Qur'an downloads and web platform fallbacks ([148f1ea](https://github.com/mubbi/munib-tracker/commit/148f1ea8b30adfc9fe551778e85c5af151c76932))

## [1.10.1](https://github.com/mubbi/munib-tracker/compare/app-v1.10.0...app-v1.10.1) (2026-12-22)


### Bug Fixes

* **app:** stop hadith excerpts from downloading whole collections ([4105483](https://github.com/mubbi/munib-tracker/commit/4105483d6482009da6e3b5dd2ef6ee1cb67e1afd))

## [1.10.0](https://github.com/mubbi/munib-tracker/compare/app-v1.9.0...app-v1.10.0) (2026-12-22)


### Features

* **app:** add Indo-Pak and Imla'i scripts and more Mushaf prints ([e0b509d](https://github.com/mubbi/munib-tracker/commit/e0b509d387484288dc5ca1f0068a914e79f44ff1))
* **app:** build Mushaf line layouts and Imla'i search text, make adhkar data builds stable ([9dd4d19](https://github.com/mubbi/munib-tracker/commit/9dd4d19005cbeb9fc9c5676d2f1dd34257a26881))
* **app:** honour remote kill switches, stamp the app version and show report replies ([1ec0e1e](https://github.com/mubbi/munib-tracker/commit/1ec0e1eb8344c18aa7b1206a48cf1640e438f757))
* **app:** link personal adhkar across lists and track own lists everywhere ([34a07be](https://github.com/mubbi/munib-tracker/commit/34a07be070f4751579913dcc0a51cf3f78e3cac2))
* **app:** show the remote config service banner first on Home ([c4468ef](https://github.com/mubbi/munib-tracker/commit/c4468ef9ec2c507c87246895748fa1a0ce125cab))
* move the practice listener to @tilawa/core 2.5.1 with managed sources (D91, D92) ([bca2339](https://github.com/mubbi/munib-tracker/commit/bca23395e08095a2afaf3d59445fd060af1c41e1))
* public group khatms with browse, join modes and join requests (D90) ([dfc6960](https://github.com/mubbi/munib-tracker/commit/dfc6960c717c0388336957a9ccab17a6648b13a5))


### Bug Fixes

* **app:** make adhkar list edits undo exactly and fail loudly ([9cab9d1](https://github.com/mubbi/munib-tracker/commit/9cab9d115652dabc643643e0b9cd37ebe3c034d3))
* **app:** make Indo-Pak packs self-healing and Urdu search match ([76f127a](https://github.com/mubbi/munib-tracker/commit/76f127a8f59c0aca00c189862c7bf9f3607c21fd))
* **app:** pin Nitro 0.36.5 and probe it before loading quick-crypto ([ab11210](https://github.com/mubbi/munib-tracker/commit/ab11210d4f754829ab562f9274443bdcb3c141e3))
* **app:** reach kill switches sooner and fix Profile sync and photo removal ([cf38d1c](https://github.com/mubbi/munib-tracker/commit/cf38d1c6449f288832202abb4b355dc011470e12))
* **app:** use static OAuth discovery documents for Google and Apple ([0b5e9af](https://github.com/mubbi/munib-tracker/commit/0b5e9af8bf3395a897c517bcb0b53ea9f368bfe1))

## [1.9.0](https://github.com/mubbi/munib-tracker/compare/app-v1.8.4...app-v1.9.0) (2026-12-21)


### Features

* **app:** show nearby join verification codes ([52808b3](https://github.com/mubbi/munib-tracker/commit/52808b328754f694b297f4a90c6ad50cc9ae5fb7))


### Bug Fixes

* **app:** keep reminders, snoozes and update prompt reliable ([982352b](https://github.com/mubbi/munib-tracker/commit/982352b1192e97a3c878676660fefc0c5cfb7856))
* **app:** prevent sync data loss and shard history storage ([71d7021](https://github.com/mubbi/munib-tracker/commit/71d70219d2dd2ff6c09ac07d4cae8d5b9fbc6da0))
* **app:** serve a single flat sitemap.xml ([d21b142](https://github.com/mubbi/munib-tracker/commit/d21b142aedb922ab33e2168415863f2a6694c20a))

## [1.8.4](https://github.com/mubbi/munib-tracker/compare/app-v1.8.3...app-v1.8.4) (2026-12-20)


### Bug Fixes

* **app:** preserve Expo platform transforms with Jest preset 0.89 ([8132931](https://github.com/mubbi/munib-tracker/commit/8132931b15181d06d2e37453a43214ff7b0eb551))
* **app:** resolve Expo 58 imports with the new Jest preset and React Native Web ([01140a8](https://github.com/mubbi/munib-tracker/commit/01140a8bb374bc9e18430088d711ad01fd56d4aa))
* **app:** restore Expo SystemUI color normalization on web ([efc2dd7](https://github.com/mubbi/munib-tracker/commit/efc2dd78bd57d97dbc31de9a962b239e30d972c5))

## [1.8.3](https://github.com/mubbi/munib-tracker/compare/app-v1.8.2...app-v1.8.3) (2026-12-17)


### Bug Fixes

* play 15kb policy ([21bfe67](https://github.com/mubbi/munib-tracker/commit/21bfe67f14a66aededdff893aa122ef60f5514fb))
* play store build issues ([7f47307](https://github.com/mubbi/munib-tracker/commit/7f47307a69d8028d60aa396d99845a9d8aaaeb55))

## [1.8.2](https://github.com/mubbi/munib-tracker/compare/app-v1.8.1...app-v1.8.2) (2026-12-15)


### Bug Fixes

* **app:** vendor onnxruntime-c from NuGet while its pod host is broken ([bb8d822](https://github.com/mubbi/munib-tracker/commit/bb8d82276cc898ba0336256c69dd172160bd6916))
* **app:** vendor onnxruntime-c from NuGet while its pod host is broken ([f872bc5](https://github.com/mubbi/munib-tracker/commit/f872bc5a1c02dd9228a0aa3ead5232f8f3c6e961))

## [1.8.1](https://github.com/mubbi/munib-tracker/compare/app-v1.8.0...app-v1.8.1) (2026-12-15)


### Bug Fixes

* **app:** limit precise location to BLE scans on Android 11 and older ([59bd130](https://github.com/mubbi/munib-tracker/commit/59bd13025359ddf0508affd8fbb4e27aff721e52))

## [1.8.0](https://github.com/mubbi/munib-tracker/compare/app-v1.7.0...app-v1.8.0) (2026-12-01)


### Features

* **app:** follow the recitation word by word in the readers ([a46aac9](https://github.com/mubbi/munib-tracker/commit/a46aac95c7556c3caa8c587df3c64b9001ee6881))
* **app:** read Qur'anic adhkar as a mushaf passage in zikr sessions ([138488e](https://github.com/mubbi/munib-tracker/commit/138488e588c3200693c6d7311c2938713d812b45))


### Bug Fixes

* **app:** give a streamed first clip the connection until it can play ([eae3c13](https://github.com/mubbi/munib-tracker/commit/eae3c13e28f91c6766b089a34e8b0de4e7e43977))
* **app:** make Qur'an practice hear, judge and summarise every take ([ee94221](https://github.com/mubbi/munib-tracker/commit/ee942212e8a82169641e066e9ffb97e7ecdad0d9))

## [1.7.0](https://github.com/mubbi/munib-tracker/compare/app-v1.6.0...app-v1.7.0) (2026-11-30)


### Features

* **app:** add quizzes for more Learn sections ([63c44b6](https://github.com/mubbi/munib-tracker/commit/63c44b68c76e9efbb9e4dabae30ff4581fa7a84e))
* **app:** estimate Salah times in polar regions with a cited guide ([da8de6c](https://github.com/mubbi/munib-tracker/commit/da8de6c83334c6710dc21ff2113fb351ee1ad90d))
* **app:** live word-by-word Qur'an pronunciation check ([d2ee9f6](https://github.com/mubbi/munib-tracker/commit/d2ee9f653afd1c7f7d7d30261a774ed021e6e71b))
* **app:** mark estimated Salah times on widgets, watch and Live Activity ([d3a22a5](https://github.com/mubbi/munib-tracker/commit/d3a22a5f0d24396dc34ffa0720de2ceed9e6ef9e))
* **app:** show a surah queue's full timeline on the lock screen ([3273752](https://github.com/mubbi/munib-tracker/commit/32737524a1923dc20c5d877c8356cdddaabe41b4))
* **app:** web app lock, encrypted private data and compiler pass ([554305a](https://github.com/mubbi/munib-tracker/commit/554305af8537a3c61e0b4fe46a400d323c67b5fe))
* circle management and ownership transfer ([177d73c](https://github.com/mubbi/munib-tracker/commit/177d73cae9aacf334568bf9061eeb33b336e9a66))


### Bug Fixes

* **app:** audit remediation across tracker, security and rendering ([77ed52d](https://github.com/mubbi/munib-tracker/commit/77ed52d2a9b249f44b4f5142b82f2e81f6261072))
* **app:** gate native mark paths behind App Lock and stamp queued commands ([7e30583](https://github.com/mubbi/munib-tracker/commit/7e30583d45fa593b83ba6fb5a8633c59ecf3e49c))
* **app:** page sync, merge list items with tombstones, rebase store writes ([965f917](https://github.com/mubbi/munib-tracker/commit/965f9178ffaec6a1502bdda695b60c4ad3bf40aa))
* resolve CodeQL alerts on the develop → main PR ([2e7422b](https://github.com/mubbi/munib-tracker/commit/2e7422b2bf0e8cfe56c4e039ee83a0a5350f1fa0))

## [1.6.0](https://github.com/mubbi/munib-tracker/compare/app-v1.5.0...app-v1.6.0) (2026-11-28)


### Features

* **app:** explain request failures and make failed loads retryable ([2ecfbce](https://github.com/mubbi/munib-tracker/commit/2ecfbcec224898b6b6f9f55afab1061abd22e371))
* **app:** open shared links in the app first and defer onboarding ([e061b4f](https://github.com/mubbi/munib-tracker/commit/e061b4f59d18b16a6dba6c71ef7f7ac64ed6a819))


### Bug Fixes

* **app:** cap exact hadith-number matches by the search limit ([949c290](https://github.com/mubbi/munib-tracker/commit/949c290ce0b463faaa0e37d450922f8a94c911cb))
* **app:** give zikr list titles the full row width ([d0d14cd](https://github.com/mubbi/munib-tracker/commit/d0d14cd5df3a0a3765fd44928cddb0e8c1038006))
* **app:** show the after-salah "why" text and hadith for the current salah ([bd8b188](https://github.com/mubbi/munib-tracker/commit/bd8b188ca3c203b5778678fc24053382625d9523))

## [1.5.0](https://github.com/mubbi/munib-tracker/compare/app-v1.4.0...app-v1.5.0) (2026-11-27)


### Features

* **app:** add browse tile, search field and category hue UI primitives ([367e4a5](https://github.com/mubbi/munib-tracker/commit/367e4a5324efda218f3016ba92576d34b01e611f))
* **app:** add kids recite mode and recitation stats and achievements ([9bbb652](https://github.com/mubbi/munib-tracker/commit/9bbb652fa55df658cd70077c334fd7109a94159f))
* **app:** add recite-along, recite-to-find and practice reading credit ([db7501a](https://github.com/mubbi/munib-tracker/commit/db7501a5dcc9b7ce5bfc9e1882e46ec731bb6f39))
* **app:** add seasonal alternate app icons ([9caafb0](https://github.com/mubbi/munib-tracker/commit/9caafb0167518fab0cc77fd1cc403ba8f61385ef))
* **app:** add the guided after-salah tasbeeh sequence and voice steps ([5e06ef9](https://github.com/mubbi/munib-tracker/commit/5e06ef91504a53bcf6bfeb0f94c2816792da3124))
* **app:** calligraphic surah names, surah cards and layout polish ([02c5fd8](https://github.com/mubbi/munib-tracker/commit/02c5fd8358b82b047604fd0bd588abe30950d6e0))
* **app:** consolidate theme tokens and ui primitives ([d2055b3](https://github.com/mubbi/munib-tracker/commit/d2055b3944dbb0e20c4c7c72050a0ca8391a9c38))
* **app:** design-system primitives, theme and navigation shell ([352525a](https://github.com/mubbi/munib-tracker/commit/352525ad89e837e9590626c4b320f611bc82cae6))
* **app:** device QA fixes and UX redesigns across Qur'an, adhkar, tracker and settings ([8c4e1c3](https://github.com/mubbi/munib-tracker/commit/8c4e1c3a470c4194ce72dd26c548fd42d0c88bd5))
* **app:** guided adhkar sessions with per-salah tracking ([f5beaf8](https://github.com/mubbi/munib-tracker/commit/f5beaf8fc6a73a8d61ea0de7caa50f271539e740))
* **app:** lead the zikr hub with adhkar sets due now ([7d3107c](https://github.com/mubbi/munib-tracker/commit/7d3107c58f56b6256cf2593bd11b2da86a7a28e9))
* **app:** make the web app indexable — sitemap index, index policy, crawlable links, llms.txt ([db6d9d6](https://github.com/mubbi/munib-tracker/commit/db6d9d6398f6f24f856b1dd2eed552e9eb2cc808))
* **app:** make widgets, live activity, watch and wear time-aware ([9828477](https://github.com/mubbi/munib-tracker/commit/9828477996c59170f1ac310215d696bf4ca5de5d))
* **app:** migrate the pronunciation drill to Quran Lab SDK 4 ([15a651a](https://github.com/mubbi/munib-tracker/commit/15a651aac8a9fd5920b420011d763a26c466a5a1))
* **app:** module-by-module ux pass, teach-a-zikr and nearby join ([c340336](https://github.com/mubbi/munib-tracker/commit/c3403361b2967bf809ee1170435639a85d65166a))
* **app:** per-salah adhkar history in statistics ([3462c12](https://github.com/mubbi/munib-tracker/commit/3462c12163fbd760bdf963dcccdbffac95205649))
* **app:** push zikr tracking to the cloud right after it is recorded ([55aac31](https://github.com/mubbi/munib-tracker/commit/55aac3190306b1611ebc31bca492e2e9b5bd6da2))
* **app:** rebuild the wear os tasbeeh counter in compose and make marks reliable ([9955ae9](https://github.com/mubbi/munib-tracker/commit/9955ae94b6c234ee379f1d07b83301368bc52c9e))
* **app:** redesign duas hub with spotlight, recents and grouped browsing ([ce66d49](https://github.com/mubbi/munib-tracker/commit/ce66d49234cb1d76a0140e342863496388edb731))
* **app:** redesign every screen on the shared design system ([478aa4a](https://github.com/mubbi/munib-tracker/commit/478aa4a6aae777c999f87764fc1ff71ee53779c0))
* **app:** redesign statistics and achievements screens ([ab8b0ba](https://github.com/mubbi/munib-tracker/commit/ab8b0ba81527eea0b0e911473469889c0a3ac33c))
* **app:** safer watch marking, persistent watch tasbeeh and truthful widget previews ([44d1b62](https://github.com/mubbi/munib-tracker/commit/44d1b62a614d949714b2b882d90f71432120923d))
* **app:** ship the NF-3.x features ([6e711e4](https://github.com/mubbi/munib-tracker/commit/6e711e49f50f983882c505a445f9fb495330c649))
* **app:** verify adhkar counts and bundle source hadith for every zikr ([ba2302f](https://github.com/mubbi/munib-tracker/commit/ba2302f2856d2f034c137d18c35490666484da59))
* gold brand mark, PWA store screenshots, salah-guide optional rakahs and UX fixes ([50856f6](https://github.com/mubbi/munib-tracker/commit/50856f60d7deb930925cbda726fc2ce8ace1587b))
* **i18n:** add adhkar session strings for all 24 locales ([0f1f533](https://github.com/mubbi/munib-tracker/commit/0f1f53377a2aa4e0e45e0d763c33a4c352c50e7c))
* **i18n:** add statistics, achievements and duas/zikr hub strings for 24 locales ([97466e4](https://github.com/mubbi/munib-tracker/commit/97466e491075cdadb85bd5b904d57f16edb2cf59))
* **i18n:** add strings for the new features in all 24 locales ([7e36561](https://github.com/mubbi/munib-tracker/commit/7e36561ce2029bf1aed5ec9f7597d20a562e5c55))
* **i18n:** complete the redesign copy and fix broken locale catalogs ([9e27247](https://github.com/mubbi/munib-tracker/commit/9e27247eae697bbb9b17fd90378ec2b45eac6391))
* **i18n:** full ai catalog passes for bn, hi, id, ky, ms, ru, sq and tr ([dafee47](https://github.com/mubbi/munib-tracker/commit/dafee47a02289c77f044632ed0be28a4499d0053))
* **i18n:** repair and extend the 24 locale catalogs ([ad7f8ed](https://github.com/mubbi/munib-tracker/commit/ad7f8ed41d96ac4bd2211f696b08cc839313ce6e))
* **i18n:** translate NF-3.x strings into all 23 locales ([eb231cc](https://github.com/mubbi/munib-tracker/commit/eb231cc80dae365e7e72fb1939b6b088a4573513))
* native review sheet only at value moments, private app feedback (D76) ([14f2814](https://github.com/mubbi/munib-tracker/commit/14f28147f9f1084de19794c6dbc3bf6f15890800))
* **release:** one-shot Android and Apple release scripts and skills ([e10eb2e](https://github.com/mubbi/munib-tracker/commit/e10eb2e5d7eda56f86bf9abea899ff2327947ab4))
* **screenshots:** capture native Android tablet screenshots ([9356636](https://github.com/mubbi/munib-tracker/commit/9356636f4c2f31fb5219cc6c1a359a3a46c2a71d))
* **screenshots:** capture native iPad Pro 13-inch screenshots ([116610b](https://github.com/mubbi/munib-tracker/commit/116610b4c1c6701f8c62667925822d7c7c50676d))
* search masjids via geoapify with overpass fallback and better timetable import ([7ed15c6](https://github.com/mubbi/munib-tracker/commit/7ed15c6418f1c67dce8540074c1139945fbe17ed))
* **shared:** restore full Qur'an recitations abbreviated in Hisnul Muslim ([1cf0e9e](https://github.com/mubbi/munib-tracker/commit/1cf0e9ee96cd9bad0b003d43869b739f30c69365))
* **theme:** generate native design tokens for widgets, watch and wear ([54db390](https://github.com/mubbi/munib-tracker/commit/54db3904852a314ddede2996068e0bed93092679))
* **tv:** add home-screen rows, top shelf and voice search ([d8dd4a7](https://github.com/mubbi/munib-tracker/commit/d8dd4a70edd7408df71e7b5fa013915595728963))


### Bug Fixes

* **app:** align widget and watch accent colors with the app theme ([31e836e](https://github.com/mubbi/munib-tracker/commit/31e836eece1ada7db2bc8ab91409329b26c25d25))
* **app:** announce each achievement once and settle the Salah ring ([e8146cb](https://github.com/mubbi/munib-tracker/commit/e8146cb81ddbf9da98401ed561a1b788da816e8c))
* **app:** avoid double-unescaping in the web SEO scripts ([5fe4f9a](https://github.com/mubbi/munib-tracker/commit/5fe4f9aea90b1055a3cbf1292357d890689fd26a))
* **app:** catch a broken prayer name before the strip is measured ([43815b7](https://github.com/mubbi/munib-tracker/commit/43815b78030ea9b8c3eb067a1c07e5d3a2d02faf))
* **app:** fill the Wear Tasbeeh ring as the count grows ([da3ad51](https://github.com/mubbi/munib-tracker/commit/da3ad51a48d58c0d27d2ee0fa3a2938c220880c3))
* **app:** harden tv pairing, pdf viewer, oauth resume and route handling ([9da44b9](https://github.com/mubbi/munib-tracker/commit/9da44b924a4b2aea0f1f7f967e18c7a21412f69d))
* **app:** hide the madhhab sheet while its screen is covered ([edb018d](https://github.com/mubbi/munib-tracker/commit/edb018da2bb3ec9be98a0f5c2b351098900d75c8))
* **app:** keep by-name Android resources from the release shrinker ([cb3a14b](https://github.com/mubbi/munib-tracker/commit/cb3a14bcbb8e93576ded605ab9a80a69f29ce44c))
* **app:** keep reader display prefs and lf fixtures stable in tests ([1a9f138](https://github.com/mubbi/munib-tracker/commit/1a9f1384a06c30495b353149ddbfef7b35b319d8))
* **app:** keep the quick-action shortcut icons in release builds ([d4e6210](https://github.com/mubbi/munib-tracker/commit/d4e621042ed7f08ac732587f471f5e5e1c414f17))
* **app:** label the Wear Next Salah tile ring when the phone is unpaired ([8b633d1](https://github.com/mubbi/munib-tracker/commit/8b633d1fb3e08805c880b4ecd2b9718bca3a8161))
* **app:** lay out the wrapped prayer strip as explicit rows of three ([dd8db49](https://github.com/mubbi/munib-tracker/commit/dd8db49e291940d61265d62c71d173f132e5a46e))
* **app:** let the wrapped prayer strip actually wrap three per row ([98e63c9](https://github.com/mubbi/munib-tracker/commit/98e63c91938c8c327248fd0293afb73102e0d7ee))
* **app:** log adhkar under the night they belong to (Fajr to Fajr) ([0b81f3d](https://github.com/mubbi/munib-tracker/commit/0b81f3d65979131848d16f7beb1a8ea025226229))
* **app:** make iOS release archives build and launch ([b7ad9ba](https://github.com/mubbi/munib-tracker/commit/b7ad9baecc2992f3ead1132a0155e91cc25f332c))
* **app:** open the Qaza calculator without validation errors ([d06bdb0](https://github.com/mubbi/munib-tracker/commit/d06bdb023a1a60f567893b422e87487be2d5b2b9))
* **app:** open watch Tasbeeh options in a sheet ([aef6fee](https://github.com/mubbi/munib-tracker/commit/aef6fee3e4bc2496603305222f90c4242e9df5bd))
* **app:** render the Wear Next Salah tile without a paired phone ([37fc63a](https://github.com/mubbi/munib-tracker/commit/37fc63a045fd01092d950954e88aca7ec7f6df9f))
* **app:** retry iOS export with the Xcode Apple ID when the API key fails ([05e202b](https://github.com/mubbi/munib-tracker/commit/05e202b1fa07a1fc50506aba3f9f6be5fc0a1a5d))
* **app:** send baseline security headers from the web deploy ([7b515f4](https://github.com/mubbi/munib-tracker/commit/7b515f48bfdb4c7391c8a67f097fc3a65bafd9ce))
* **app:** still flag a typed 0 age in the Qaza calculator ([a73f9b2](https://github.com/mubbi/munib-tracker/commit/a73f9b2c9a18ff2534e5af21e3a4c0e1d94136ea))
* **app:** stop labels breaking mid-word on phones and iPad ([e5a6218](https://github.com/mubbi/munib-tracker/commit/e5a6218ec1b6de6552779cba2c78ba906c469826))
* **app:** stop the fasting Today buttons stretching to full height ([db4f7ff](https://github.com/mubbi/munib-tracker/commit/db4f7ffb8ac1799cab9c2aececc0b27de654f5c8))
* **app:** use the dark-mode palette on the watch app and watch widgets ([912b576](https://github.com/mubbi/munib-tracker/commit/912b576b1ef15b832a76f7f1dff26398140d959b))
* **app:** use the display type token for the intro bismillah ([f2ffaed](https://github.com/mubbi/munib-tracker/commit/f2ffaed516829f4c1f573e9f114e8bd27248466f))
* **app:** wrap the dashboard card's prayer strip on narrow columns ([b7373a7](https://github.com/mubbi/munib-tracker/commit/b7373a77d6726beb319aeecbf36b7c153097ae61))
* **app:** wrap the home prayer strip instead of breaking names ([70dbac5](https://github.com/mubbi/munib-tracker/commit/70dbac5abf1b9c562e5239da2f116f48f778bda3))
* **app:** wrap the prayer strip when a name actually breaks ([c13671a](https://github.com/mubbi/munib-tracker/commit/c13671a821b7ca4272445fa863a7877cfb1efca6))
* **i18n:** localize compact duration units in countdowns ([b1beb2e](https://github.com/mubbi/munib-tracker/commit/b1beb2ed5be0376eba378f54000916960322cd6b))
* **release:** reuse an existing phone tree with :wear for the Wear OS release ([4293ef1](https://github.com/mubbi/munib-tracker/commit/4293ef10cf525ac9573cccfe0eb22d80e4e0d967))
* **release:** use ASC API key auth for the iOS archive and export ([885c23a](https://github.com/mubbi/munib-tracker/commit/885c23a89df0631855ad9ee5395357e56fd9b362))
* resolve CodeQL alerts on the develop to main PR ([fe138e0](https://github.com/mubbi/munib-tracker/commit/fe138e03ff669caba4d60118537b2442eab9d43c))
* **screenshots:** capture watch scenes that never hold still ([fb91d2b](https://github.com/mubbi/munib-tracker/commit/fb91d2bd55fb93a458492a1dd095eb03d8054fd7))
* **screenshots:** make tvOS, watch and Maestro captures reliable ([1ef4b6b](https://github.com/mubbi/munib-tracker/commit/1ef4b6bdd0044bfe9902cb19bd8302245978cedb))
* **screenshots:** wait for a still watch screen instead of a fixed delay ([64c464b](https://github.com/mubbi/munib-tracker/commit/64c464b5e1764d66268c6494d4fb740963bfb68b))
* **shared:** correct hadith citations and trim the Istikhara dua ([618c301](https://github.com/mubbi/munib-tracker/commit/618c301d5920a8a9f272612443347bfe7534770a))
* **shared:** scope the apifetch bearer token and cookies to the api origin ([cd33692](https://github.com/mubbi/munib-tracker/commit/cd33692cc42c14bc9b0fad8a8aed99e4b39258b9))
* **tv:** show Duroods, 99 Names, Hifz and Pages lists on Android TV ([0e4708b](https://github.com/mubbi/munib-tracker/commit/0e4708b75614fac1027880a3db67649abcaf1353))


### Performance Improvements

* cut test and CI time and per-frame app work ([71bd8ed](https://github.com/mubbi/munib-tracker/commit/71bd8ed4916c0dd67cda78c5e99670426df757a2))

## [1.4.0](https://github.com/mubbi/munib-tracker/compare/app-v1.3.1...app-v1.4.0) (2026-11-19)


### Features

* **screenshots:** capture native iPhone Duo store screenshots ([d936cee](https://github.com/mubbi/munib-tracker/commit/d936ceea8aa720cdae2f58eaf857c8e88f968fc0))
* **screenshots:** clean Android status bar and AsyncStorage v3 seeding ([a2b7349](https://github.com/mubbi/munib-tracker/commit/a2b73494f0ef3839c6768076a08fa80ac149883c))
* **screenshots:** design and export the new store slots in screenshot studio ([c2e1135](https://github.com/mubbi/munib-tracker/commit/c2e1135b523636c662c322d2dac20ca8fd313d7b))


### Bug Fixes

* **app:** keep the RTL header clear of the iOS 27 side rail ([a3d4852](https://github.com/mubbi/munib-tracker/commit/a3d4852c894afffb9b8c13765692e539f608bc71))
* **app:** make Wear OS tile text readable on black background ([ec6c849](https://github.com/mubbi/munib-tracker/commit/ec6c84927a4866b2b5ad7287b44ccde8193d9326))
* **app:** run the deferred RTL reload after preferences hydrate ([376fd8c](https://github.com/mubbi/munib-tracker/commit/376fd8c0e474fd82ca6ec3a1b58110e39737e14f))
* gradle build time ([82284e8](https://github.com/mubbi/munib-tracker/commit/82284e851305d1c99c96aaf2f7af84c5305f85bb))
* play console warning for optional features ([b70c2e5](https://github.com/mubbi/munib-tracker/commit/b70c2e5f5fb50e3270ae09e7e08854b9ff7fa7d9))

## [1.3.1](https://github.com/mubbi/munib-tracker/compare/app-v1.3.0...app-v1.3.1) (2026-11-18)


### Bug Fixes

* android tv config ([99aa0a5](https://github.com/mubbi/munib-tracker/commit/99aa0a5c0f7e26eeb5b404f5bd349ba58af812b6))
* **app:** self-host tajweedformer web sdk so its wasm resolves ([ee0a26b](https://github.com/mubbi/munib-tracker/commit/ee0a26bc0043564e4974fac21349cb7b76d993a3))

## [1.3.0](https://github.com/mubbi/munib-tracker/compare/app-v1.2.1...app-v1.3.0) (2026-11-18)


### Features

* **app:** add a session summary to Qur'an recitation practice ([dfbd67d](https://github.com/mubbi/munib-tracker/commit/dfbd67d82ce994ccb74493df6081fee302967e38))
* **app:** add Precise Adhan timing and make push registrations reliable ([6e521ea](https://github.com/mubbi/munib-tracker/commit/6e521ead2f37e7b5b1bc06a8792964cc58830bab))
* **app:** add Qur'an practice companion, TV and large-screen web UX ([ce5787d](https://github.com/mubbi/munib-tracker/commit/ce5787dac3ab397423181cc27d207f6f150c55d4))
* **app:** condense flash card options to a glanceable length ([358d538](https://github.com/mubbi/munib-tracker/commit/358d538e921dd930ed787c4becf81c0abe6aa68c))
* **app:** declutter the Qur'an index and show facing mushaf pages ([8ee4bf1](https://github.com/mubbi/munib-tracker/commit/8ee4bf1d98bb67a5a3425829b5f1437e598cef44))
* **app:** enable web speech-to-text with language fallbacks ([f33e7ae](https://github.com/mubbi/munib-tracker/commit/f33e7ae80862a8388655b9ef9b3171c229d3c4ec))
* **app:** place the sun and moon in the home hero sky ([3231ba9](https://github.com/mubbi/munib-tracker/commit/3231ba942793f2c41a93aa8cd760ab601e10e20c))
* **app:** render static web metadata for every route ([18d0a50](https://github.com/mubbi/munib-tracker/commit/18d0a503d2b7a0d32afd72541837e7b4f256026c))
* **app:** tabletop tasbeeh layout on foldables ([acf6d83](https://github.com/mubbi/munib-tracker/commit/acf6d83ff6775095cba528da29c48193ba7f5c40))
* **i18n:** translate Qur'an practice, Qur'an search and Precise Adhan strings ([16796f2](https://github.com/mubbi/munib-tracker/commit/16796f2425248e0519cfba5b03c2dbe3159ef99a))
* **theme:** rebalance surface ladder and add card/input tokens ([902e97d](https://github.com/mubbi/munib-tracker/commit/902e97da7b0f80b5fa7630e3bdd2654da404990a))


### Bug Fixes

* **app:** advance the queue when the next track was not preloaded ([5d1640a](https://github.com/mubbi/munib-tracker/commit/5d1640a2a06d637d9fd79c20b65350809ab96165))
* **app:** call gradlew by absolute path in Android scripts ([3b22b68](https://github.com/mubbi/munib-tracker/commit/3b22b680ad528e80525c6ba006efb78446f61f11))
* **app:** fall back from jsDelivr to GitHub raw and quiet network noise in Sentry ([1803b70](https://github.com/mubbi/munib-tracker/commit/1803b702906860b114dacc1d2b2478d3382f7f64))
* **app:** isolate onnxruntime symbol from TajweedFormer shim on iOS ([78861ee](https://github.com/mubbi/munib-tracker/commit/78861eef94f2938a20c2291f75e52c2544d18106))
* **app:** keep recitation focus and lock-screen controls in sync with expo-audio 58 ([02f2ede](https://github.com/mubbi/munib-tracker/commit/02f2eded3162b1477b24dd40dadfb9faecc5615c))
* **app:** keep the review sheet open when feedback fails to send ([3057ab6](https://github.com/mubbi/munib-tracker/commit/3057ab64b388fc4a869dd9890dfa5fc828696384))
* **app:** keep whole-number zeros when reformatting number inputs ([b39e4c1](https://github.com/mubbi/munib-tracker/commit/b39e4c1de53347b83b8982968d3b48d3f04a90c2))
* **app:** load the Hindi SEO overlay at runtime ([412a140](https://github.com/mubbi/munib-tracker/commit/412a1405bff287edeee5edde68100b3ac7ccc820))
* **app:** make practice-session teardown best-effort ([12e15f3](https://github.com/mubbi/munib-tracker/commit/12e15f3067b6255d13fc2bf48f6796e55cedfdc9))
* **app:** queue watch marks via transferUserInfo and tweak widget background ([24accb2](https://github.com/mubbi/munib-tracker/commit/24accb213ec33c2c5d7409e252ae1c5b76992e04))
* **app:** report OSS download failures to Sentry again ([47721a8](https://github.com/mubbi/munib-tracker/commit/47721a8e9dc352624e4884fb08e306171d2a65fa))
* **app:** resolve clock-time notification triggers against nowMs ([0a70f27](https://github.com/mubbi/munib-tracker/commit/0a70f27e179924da367935ccb2163a8fc5e42eff))
* **app:** stop one failing external command from dropping the batch ([3a194e1](https://github.com/mubbi/munib-tracker/commit/3a194e145c8042545fda6e84746f62928ce3b901))
* **app:** stop settings row titles breaking mid-word ([1e857a1](https://github.com/mubbi/munib-tracker/commit/1e857a1b61e8e97f87da497b579c90c032f62957))
* **app:** tvOS codegen, storage patch and TV layout fixes ([6f5adcd](https://github.com/mubbi/munib-tracker/commit/6f5adcd27b93efa92ded1dc2dcb68f9ff8f61b60))
* sentry bugs ([d562cfa](https://github.com/mubbi/munib-tracker/commit/d562cfaa699b2a2a7a96eb30ec2d62a6b81839e7))

## [1.2.1](https://github.com/mubbi/munib-tracker/compare/app-v1.2.0...app-v1.2.1) (2026-09-11)


### Bug Fixes

* **app:** cap Quran page layout work to avoid iOS TextKit hangs ([eba53ed](https://github.com/mubbi/munib-tracker/commit/eba53edf99f2aa24be69f397a1ac890238c56d36))
* **app:** copy tab icons as drawables to avoid Fresco ANR ([0318ba4](https://github.com/mubbi/munib-tracker/commit/0318ba4cc4c664726bb2af92ee33067a15cff16d))
* **app:** defer first-run work that trips the iOS watchdog ([c6c99e3](https://github.com/mubbi/munib-tracker/commit/c6c99e3ca947d29d684e64d5b81db7605409a44b))
* **app:** prevent ExpoQuickActions NPE on Android shortcut sync ([028b11a](https://github.com/mubbi/munib-tracker/commit/028b11a3bab5223ab00622e801cd6cf2f36022ab))
* **app:** recover when the OS refuses to schedule notifications ([83c36a4](https://github.com/mubbi/munib-tracker/commit/83c36a4220dc3b47e3f5709f95228d1b84e09c0b))
* **app:** shard AsyncStorage caches under the SQLite size limit ([7d143e7](https://github.com/mubbi/munib-tracker/commit/7d143e70d05e804b6a5e78e37e04a05c77b88393))
* **app:** stop FluidSpring animations that hang iOS UI ([4537b08](https://github.com/mubbi/munib-tracker/commit/4537b08bad8eaee24a8928588f2edef0154c66d5))
* keep lock-screen Live Activity moving past 00:00 ([241c92e](https://github.com/mubbi/munib-tracker/commit/241c92ede2f4b9b033140dc0495bc82de6674e90))

## [1.2.0](https://github.com/mubbi/munib-tracker/compare/app-v1.1.2...app-v1.2.0) (2026-09-11)


### Features

* add Hindi locale and excused-period carry-forward ([3482ecd](https://github.com/mubbi/munib-tracker/commit/3482ecdf42210bd36e968a3289413afdda37a780))


### Bug Fixes

* android warnings, errors and optimizations ([367409a](https://github.com/mubbi/munib-tracker/commit/367409a38b7d894c5ee8a1f361db72f8ce8a52ea))
* apple icon ([c62e390](https://github.com/mubbi/munib-tracker/commit/c62e3907db75f47083456afbf8912b79a6055be2))
* apple watch icon ([dad543f](https://github.com/mubbi/munib-tracker/commit/dad543faf071ad7211558ff033452f345ec55a6e))
* apple watch icons ([485cdd1](https://github.com/mubbi/munib-tracker/commit/485cdd1d5c4e20353f87617ecd71b73658193353))
* splash logo visibility ([d590a06](https://github.com/mubbi/munib-tracker/commit/d590a062a2bdbd9b35972bf3da32e7491402af8b))

## [1.1.2](https://github.com/mubbi/munib-tracker/compare/app-v1.1.1...app-v1.1.2) (2026-08-08)


### Bug Fixes

* **ci:** biome-format app.json after Release Please expo rewrite ([358868c](https://github.com/mubbi/munib-tracker/commit/358868c20affaefd2f49f37f16c40e5b78f8dadb))
* github ai reported issues ([4cd2aa5](https://github.com/mubbi/munib-tracker/commit/4cd2aa57572882c55fdd7441b5b2c38f349af449))
* optimizations issues in surah player ([ba3f0d7](https://github.com/mubbi/munib-tracker/commit/ba3f0d765afeb03c032836d0d3d3158075995151))

## [1.1.1](https://github.com/mubbi/munib-tracker/compare/app-v1.1.0...app-v1.1.1) (2026-08-04)


### Bug Fixes

* dua and zikr ([2be5620](https://github.com/mubbi/munib-tracker/commit/2be56200f4fa6932b18363d35046e4773dad6b6b))
* store issues ([5d49181](https://github.com/mubbi/munib-tracker/commit/5d491814f61a1b762dc54340aa364b04996816ef))

## [1.1.0](https://github.com/mubbi/munib-tracker/compare/app-v1.0.0...app-v1.1.0) (2026-08-02)


### Features

* article and fixes ([ea4df40](https://github.com/mubbi/munib-tracker/commit/ea4df40ffbf7ed7f442af72f7612f47c73caf059))
* content for character and deeds weight ([115dd72](https://github.com/mubbi/munib-tracker/commit/115dd72972eaa1ff98af32ef5f44e46d857fe7b1))
* initial setup ([cb4b123](https://github.com/mubbi/munib-tracker/commit/cb4b1231bea5d0673e3969ca9b51b25d63fc273a))


### Bug Fixes

* android bugs ([1e72304](https://github.com/mubbi/munib-tracker/commit/1e72304ecfd52a057cdb4412d8693a6b43db8be0))
* codeql issues ([2ebb674](https://github.com/mubbi/munib-tracker/commit/2ebb6749029459519a91f5913b5f4cf372cc0cd8))
* ui of scale ([d2c00d5](https://github.com/mubbi/munib-tracker/commit/d2c00d55bd8c1a819f41d8527d557cbb83a54fb5))

## Changelog

All notable changes to the Munib Tracker product app (`apps/app`) are documented here.

Releases are managed by [Release Please](https://github.com/googleapis/release-please-action).
See [`docs/RELEASES.md`](../../docs/RELEASES.md).
