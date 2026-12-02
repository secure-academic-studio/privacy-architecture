'use strict';

// ============================================================================
// Word-Timing Service — What It Reads, What It Keeps, What It Logs
// ============================================================================
// Substantiates: https://secureacademic.com/gdpr-architectural-background/#sec-3-1-3
//                https://secureacademic.com/gdpr-architectural-background/#sec-2-6
// Last verified against production: 2026-12-02
// See CHANGELOG.md (2026-12-02). The worker's side of the call is in
// `word-timer-client.js`; the identity this service runs under is in
// `../infrastructure/iam-identity-map.md`.
//
// WHAT THIS DOES
// For one recording in the bucket, the service returns the start time of
// every word, computed by a speech model that is part of its container image.
// It makes no call to an external speech API. The transcript worker aligns
// the times to Gemini's text; the words themselves are used only for that.
//
// WHAT IT READS
// Only objects named like `pending/<timestamp>_<random>.<mp3|m4a|ogg|webm>`
// (OBJECT_NAME_PATTERN). The check is in the handler; the permission behind
// it is the real limit: the service account holds Storage Object Viewer,
// restricted by an IAM Condition to the `pending/` prefix. The service never
// writes to the bucket and never deletes anything: the worker deletes the
// audio, after the job.
//
// WHAT IT KEEPS: NOTHING
// The audio is decoded in a temporary directory of the container instance,
// which Cloud Run holds in memory, not on a persistent disk. `measure` removes
// that directory in a `finally` block, however the request ends: success,
// error, or the caller hanging up. The recognised words go back to the
// caller and are neither stored nor logged.
//
// WHAT IT LOGS
// The job ID, durations, and counts of words and chunks. Never a word, never
// the object name, never a message of the decoder or the model (they can
// quote content). Failures are logged as a fixed category only.
//
// WHO CAN CALL IT
// The service is deployed with Cloud Run's "require authentication", and only
// the Transcriber worker's identity holds `roles/run.invoker` on it. This
// process has no application-level authentication code of its own, the same
// as the worker and the media validator.
//
// WHAT'S DELIBERATELY DIFFERENT FROM PRODUCTION
// The Express wiring, the one-request-at-a-time queue, the audio decoding
// (`decode`) and the model itself (`recognizeAll`: it cuts the audio into
// pieces and recognises them in parallel) are omitted. They are engineering,
// not a privacy mechanism. What is shown is the surrounding control flow, which
// is what the claims above depend on. The patterns and the error categories
// are the production ones. The log lines are production's, cut down to the
// fields that exist in this excerpt: production also logs the number of
// chunks and the duration of each stage, all of them numbers.
// ============================================================================

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pipeline } = require('stream/promises');

const JOB_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const OBJECT_NAME_PATTERN = /^pending\/\d+_[a-f0-9]{10}\.(mp3|m4a|ogg|webm)$/;

const MAX_AUDIO_SEC = 4 * 3600;          // the page accepts 3 hours; anything beyond 4 is refused
const SAMPLE_RATE = 16000;               // decoded as 16-bit mono PCM

function categorised(category) {
    const e = new Error(category);
    e.category = category;
    return e;
}

const STATUS_FOR = Object.freeze({
    not_found: 404,
    decode_failed: 422,
    decode_timeout: 422,
    too_long: 422,
    cancelled: 499
});

/**
 * Placeholder for the real recognition (cutting the audio into pieces, running
 * the model, putting the answer together in order). Throwing is intentional:
 * this stub exists so the file has no dangling reference, not so it can be
 * run as-is.
 */
async function recognizeAll(pcmPath, totalSamples, signal) {
    throw new Error('recognizeAll is illustrative only — not implemented in this reference file.');
}

/**
 * @param {object} deps
 * @param {object} deps.bucket     Cloud Storage bucket (only file().createReadStream() is used: read-only)
 * @param {function} deps.decode   audio decoder, ({ inputPath, outputPath, ext, signal }) => Promise
 */
function createWordTimer({ bucket, decode, tmpRoot = os.tmpdir(), log = console }) {

    async function download(objectName, destination, signal) {
        try {
            await pipeline(bucket.file(objectName).createReadStream(), fs.createWriteStream(destination), { signal });
        } catch (e) {
            if (signal.aborted) throw categorised('cancelled');
            if (e && e.code === 404) throw categorised('not_found');
            throw categorised('storage_error');
        }
    }

    // -> { words, audioSec, ... }. Throws errors with a .category.
    async function measure({ objectName, ext, signal }) {
        const dir = await fs.promises.mkdtemp(path.join(tmpRoot, 'word-timer-'));
        const input = path.join(dir, `input.${ext}`);
        const pcm = path.join(dir, 'audio.pcm');
        try {
            await download(objectName, input, signal);
            await decode({ inputPath: input, outputPath: pcm, ext, signal });
            await fs.promises.rm(input, { force: true });          // the source is not needed any more

            const totalSamples = (await fs.promises.stat(pcm)).size >> 1;
            const audioSec = totalSamples / SAMPLE_RATE;
            if (audioSec > MAX_AUDIO_SEC) throw categorised('too_long');

            const words = await recognizeAll(pcm, totalSamples, signal);
            return { words, audioSec };
        } finally {
            // Runs on every outcome. Nothing of the audio outlives the request.
            await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
        }
    }

    // ---- POST /v1/words -----------------------------------------------------------
    return async function handleWords(req, res) {
        const body = req.body;
        const objectName = body && typeof body === 'object' ? body.objectName : undefined;
        const rawJobId = body && typeof body === 'object' ? body.jobId : undefined;
        if (typeof objectName !== 'string' || !OBJECT_NAME_PATTERN.test(objectName)) {
            return res.status(400).json({ error: 'invalid_object_name' });
        }
        if (rawJobId !== undefined && !(typeof rawJobId === 'string' && JOB_ID_PATTERN.test(rawJobId))) {
            return res.status(400).json({ error: 'invalid_job_id' });
        }
        const job = rawJobId || '-';
        const ext = objectName.split('.').pop();

        // The caller hung up (the worker stops waiting when Gemini failed or its time ran out).
        const controller = new AbortController();
        res.on('close', () => { if (!res.writableFinished) controller.abort(); });

        const startedAt = Date.now();
        try {
            log.log(`[Timer] job=${job} start`);
            const outcome = await measure({ objectName, ext, signal: controller.signal });
            log.log(
                `[Timer] job=${job} done audioSec=${outcome.audioSec.toFixed(1)} words=${outcome.words.length}` +
                ` totalSec=${((Date.now() - startedAt) / 1000).toFixed(1)}`
            );
            return res.status(200).json({ words: outcome.words, audioSec: outcome.audioSec });
        } catch (e) {
            const category = e && e.category ? e.category : 'internal_error';
            if (category === 'cancelled') {
                log.log(`[Timer] job=${job} cancelled`);
                return res.status(499).end();
            }
            log.error(`[Timer] job=${job} failed category=${category}`);
            return res.status(STATUS_FOR[category] || 500).json({ error: category });
        }
    };
}

module.exports = Object.freeze({ createWordTimer, OBJECT_NAME_PATTERN, JOB_ID_PATTERN });
