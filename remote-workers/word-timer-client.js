'use strict';

// ============================================================================
// Transcriber Worker — the Client of the Word-Timing Service (EU-pinned)
// ============================================================================
// Substantiates: https://secureacademic.com/gdpr-architectural-background/#sec-3-1-3
//                https://secureacademic.com/gdpr-architectural-background/#sec-2-1
// Last verified against production: 2026-12-02
// See CHANGELOG.md (2026-12-02). The service's side of the call is in
// `word-timer-handler.js`; the identities involved are in
// `../infrastructure/iam-identity-map.md`.
//
// WHAT THIS DOES
// Gemini writes the transcript text. The word start times used to align that
// text come from a second, single-purpose Cloud Run service (europe-west3)
// that runs an open speech model inside its own container. This file is the
// worker's side of that call. The worker sends an object name and the job ID,
// never bytes, and gets back the recognised words with their start times.
//
// THE EU PIN
// The worker accepts the service's address only if it is a Cloud Run URL in
// a listed EU region. Anything else makes `createParakeetTranscriber` throw
// at start-up, so a wrong address stops the worker instead of being called.
// "europe-*" would not be enough: London (europe-west2) and Zurich
// (europe-west6) are European regions but not EU regions, so they are
// deliberately absent from the list.
// This check and the organisation policy cover different things. The policy
// (`../infrastructure/gcp-organization-policy.md`) limits where resources can
// be created. This check limits what the worker is willing to call.
//
// FAILING SAFE
// `result` never rejects. A timing failure becomes `{ ok: false, category }`
// and never carries a message of the service or of the network stack (it
// could quote content). The worker then finishes the job with Gemini's text
// alone, without word times. A timing failure never blocks a transcript.
//
// WHAT'S DELIBERATELY DIFFERENT FROM PRODUCTION
// `createHttpsPost` (the HTTPS call, which carries an ID token of the worker's
// own service account, audience = the service URL) is omitted; `post` is
// injected here. The region list, the retry constants and the response
// checks are the production ones.
// ============================================================================

const NAME = 'parakeet';

// Cloud Run regions inside the EU.
const EU_REGIONS = ['europe-central2', 'europe-north1', 'europe-north2', 'europe-southwest1', 'europe-west1',
    'europe-west3', 'europe-west4', 'europe-west8', 'europe-west9', 'europe-west10', 'europe-west12'];
// Matches only https://<name>.<EU region>.run.app
const EU_URL_RE = new RegExp(`^https://[a-z0-9-]+\\.(${EU_REGIONS.join('|')})\\.run\\.app/?$`);

const MAX_WORDS = 2_000_000;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const RETRY_NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'EPIPE']);

// Validates the answer of the service. -> { ok, words, audioSec } | null when it is unusable.
function parseAnswer(json) {
    if (!json || typeof json !== 'object' || !Array.isArray(json.words) || json.words.length > MAX_WORDS) return null;
    const words = [];
    for (const w of json.words) {
        if (!w || typeof w.word !== 'string' || !Number.isFinite(w.start) || w.start < 0) return null;
        words.push({ word: w.word, start: w.start });
    }
    const audioSec = Number.isFinite(json.audioSec) && json.audioSec >= 0 ? json.audioSec : undefined;
    return { ok: true, words, audioSec };
}

function createParakeetTranscriber({ url, post, retryDelayMs = 5000, maxAttempts = 2, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
    if (typeof url !== 'string' || !EU_URL_RE.test(url)) {
        throw new Error('parakeet: the word timer URL must be a Cloud Run URL in an EU region.');
    }
    if (typeof post !== 'function') throw new Error('parakeet: a post function is required.');

    function start({ objectName, jobId }) {
        const controller = new AbortController();
        let cancelled = false;

        async function run() {
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    // The request body: an object name and the job ID. No audio, no text.
                    const answer = await post({ url, body: { objectName, ...(jobId ? { jobId } : {}) }, signal: controller.signal });
                    if (cancelled) return { ok: false, category: 'parakeet_cancelled' };
                    if (answer.status === 200) {
                        const parsed = parseAnswer(answer.json);
                        return parsed || { ok: false, category: 'parakeet_error', code: 200 };
                    }
                    if (RETRY_STATUS.has(answer.status) && attempt < maxAttempts) {
                        await sleep(retryDelayMs);
                        if (cancelled) return { ok: false, category: 'parakeet_cancelled' };
                        continue;
                    }
                    return { ok: false, category: 'parakeet_error', code: answer.status };
                } catch (e) {
                    if (cancelled) return { ok: false, category: 'parakeet_cancelled' };
                    const retryable = e && RETRY_NETWORK_CODES.has(e.code);
                    if (retryable && attempt < maxAttempts) {
                        await sleep(retryDelayMs);
                        if (cancelled) return { ok: false, category: 'parakeet_cancelled' };
                        continue;
                    }
                    return { ok: false, category: 'parakeet_error' };
                }
            }
            return { ok: false, category: 'parakeet_error' };
        }

        return {
            result: run(),
            async cancel() { cancelled = true; controller.abort(); }
        };
    }

    return Object.freeze({ name: NAME, requiresLanguage: false, start });
}

module.exports = Object.freeze({ createParakeetTranscriber, parseAnswer, EU_URL_RE, EU_REGIONS, NAME });
