// ART VERSION — bump this constant EVERY time any file under public/cms/img
// (or any other art asset) is replaced or added. The View layer appends it as
// ?v=<ART_VERSION> to every /img/ URL, and the service worker's exact-version
// check forces a network fetch for the new URL, so changed art can never be
// masked by a same-path cache entry.
//
// 2026-12-15: two user-visible stale-art incidents (narrator.jpg twice) came
// from imageVersion (Store) fingerprinting only characters/places/tags JSON —
// replacing image BYTES under an unchanged path never bumped anything, and
// hardcoded references (narrator, containers) bypassed stamping entirely.
// This constant is the manual, build-time half of that fix; the Store's
// contentFingerprint is the automatic half for table-stamped pictures.
export const ART_VERSION = '2026-12-24-b2v18';
