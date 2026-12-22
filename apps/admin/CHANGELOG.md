# Changelog

## [1.5.0](https://github.com/mubbi/munib-tracker/compare/admin-v1.4.1...admin-v1.5.0) (2026-12-22)


### Features

* **admin:** overhaul ops console and add ops modules ([d2bf49c](https://github.com/mubbi/munib-tracker/commit/d2bf49cb785af9cd0c73e92399652d1730d81196))
* move the practice listener to @tilawa/core 2.5.1 with managed sources (D91, D92) ([bca2339](https://github.com/mubbi/munib-tracker/commit/bca23395e08095a2afaf3d59445fd060af1c41e1))


### Bug Fixes

* **admin:** correct ops console times, leaks and navigation ([9627f40](https://github.com/mubbi/munib-tracker/commit/9627f40723022a513ebb7cf61605a2e786c40bbe))
* resolve CodeQL alerts on user-agent detection and platform-ops tests ([bd22efb](https://github.com/mubbi/munib-tracker/commit/bd22efb36c4a6b519507c809e6854afce47ce584))

## [1.4.1](https://github.com/mubbi/munib-tracker/compare/admin-v1.4.0...admin-v1.4.1) (2026-12-21)


### Bug Fixes

* **admin:** validate versions and schedules, fix activity metrics ([0554676](https://github.com/mubbi/munib-tracker/commit/0554676d58fe1f21f8b25e41d4e0b23f11bd687d))

## [1.4.0](https://github.com/mubbi/munib-tracker/compare/admin-v1.3.0...admin-v1.4.0) (2026-11-30)


### Features

* **admin:** all-time user total, server-only markers, hash-only device ids ([9f527d6](https://github.com/mubbi/munib-tracker/commit/9f527d65466514fbd44ff06e9351384c5ed8ce2c))
* **admin:** make broadcasts at-most-once and tighten access ([968bc68](https://github.com/mubbi/munib-tracker/commit/968bc68eae00f40dd3a783ef0dce7e6755db36c1))

## [1.3.0](https://github.com/mubbi/munib-tracker/compare/admin-v1.2.1...admin-v1.3.0) (2026-11-27)


### Features

* native review sheet only at value moments, private app feedback (D76) ([14f2814](https://github.com/mubbi/munib-tracker/commit/14f28147f9f1084de19794c6dbc3bf6f15890800))


### Bug Fixes

* **admin:** harden sessions, oauth, csrf, health probe and headers ([648572e](https://github.com/mubbi/munib-tracker/commit/648572edc7882e3092eb7a25148a6895aa19e187))
* **admin:** stop exposing ctx-trusting helpers as server actions ([6a71fc1](https://github.com/mubbi/munib-tracker/commit/6a71fc1fddbce151b60fc87323ddedef44e66cc0))
* resolve CodeQL alerts on the develop to main PR ([fe138e0](https://github.com/mubbi/munib-tracker/commit/fe138e03ff669caba4d60118537b2442eab9d43c))

## [1.2.1](https://github.com/mubbi/munib-tracker/compare/admin-v1.2.0...admin-v1.2.1) (2026-11-19)


### Bug Fixes

* admin broadcast bug ([db34a6b](https://github.com/mubbi/munib-tracker/commit/db34a6b3fba03be0387c0bbabfae9d54e5a9a0cb))

## [1.2.0](https://github.com/mubbi/munib-tracker/compare/admin-v1.1.0...admin-v1.2.0) (2026-11-18)


### Features

* **admin:** add Qur'an practice module ([a739382](https://github.com/mubbi/munib-tracker/commit/a739382719978cc7792340675e4fbd7e8cbeb83e))
* **admin:** make web push VAPID subject configurable ([f862593](https://github.com/mubbi/munib-tracker/commit/f8625937f03c5a576ba091b1fb6bf47e2ec24998))
* **admin:** record broadcast cron runs ([ece3270](https://github.com/mubbi/munib-tracker/commit/ece327041217bad20297ec0989e7dcbcfb6e72c4))


### Bug Fixes

* **api:** harden push, Live Activity and surface job delivery ([869f710](https://github.com/mubbi/munib-tracker/commit/869f7100a5bb4d750cc172c153ffa2bd70ff40fc))

## [1.1.0](https://github.com/mubbi/munib-tracker/compare/admin-v1.0.0...admin-v1.1.0) (2026-08-02)


### Features

* initial setup ([cb4b123](https://github.com/mubbi/munib-tracker/commit/cb4b1231bea5d0673e3969ca9b51b25d63fc273a))

## Changelog

All notable changes to the Munib Tracker admin console (`apps/admin`) are documented here.

Releases are managed by [Release Please](https://github.com/googleapis/release-please-action).
See [`docs/RELEASES.md`](../../docs/RELEASES.md).
