# Changelog

## 8.1.7 — 17 December 2026

- Correct exact-title search priority and duplicate search catalogue declarations (#31).
- Include season zero specials (#29).
- Offer Portuguese (Portugal) metadata locale (#28); full UI translation is not included.
- Retain the catalog-only stream capability fix from 8.1.6 (#30).
- Reduce repeated failed OMDb, Gemini, Trakt and TMDB requests with credential-scoped cooldowns, bounded timeouts and refresh coalescing.
- 187 regression tests passed in hosted and portable Docker environments before version bump.

Known limitation: cold catalogue generation can still take 17–25 seconds or longer; warm requests were typically below 120 ms. Cooldowns reset on restart. No account migration required.
