# Changelog

Notable updates to this repository — corrections, re-verifications against production, and additions. See [Keeping this in sync](./README.md#keeping-this-in-sync) for why this file exists.

## 2026-12-02

### Changed — word times come from our own word-timing service, not from the Chirp pass

**What changed in production.** The Transcriber used to obtain word-level start times through an optional timestamp pass that called Google Cloud's Chirp speech model. That pass has been replaced by a separate, single-purpose Cloud Run service in europe-west3, the word-timing service. It runs an open speech-recognition model (NVIDIA Parakeet TDT 0.6B v3, int8 export) that is part of its own container image, and it makes no call to any external speech API. The Transcriber worker sends it an object name and the job ID, never bytes, and gets back the recognised words with their start times, which it aligns to Gemini's text. The service reads the audio itself, under its own identity: Storage Object Viewer, limited by an IAM Condition to `pending/`, with no permission to write or delete. Only the Transcriber worker's identity can call it. The audio is decoded in the instance's temporary storage (held in memory by Cloud Run), the directory is removed at the end of every request, and the logs hold the job ID, durations and counts only. If the timing fails, the worker finishes the job with Gemini's text alone.

**What did not change.** Gemini still produces the transcript text and the speaker labels, the processing still runs in the Transcriber worker (europe-west3), and the worker still deletes the audio itself after the job. The deletion layers, the signed upload URLs, the isolated media validator, the Proofreader and the permissions of the backend are as before. No data is sent to NVIDIA or to any other party.

**What this does and does not claim.** The word-timing service has to read the audio to time the words, so it does see it, in memory, for the duration of a request. The claim is narrower: the audio goes to no further recipient, the service holds no write or delete permission on the bucket, and it keeps nothing.

**What this supersedes.** The 2026-10-12 entry below describes the Transcriber worker as letting Gemini (and the optional Chirp timestamp pass) read the audio. That was accurate when written and is left as it stands; it no longer describes production. [`infrastructure/iam-identity-map.md`](./infrastructure/iam-identity-map.md) and version 1.4 of the architecture document ([§2.1](https://secureacademic.com/gdpr-architectural-background/#sec-2-1), [§2.6](https://secureacademic.com/gdpr-architectural-background/#sec-2-6), [§3.1.2](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-2), [§3.1.3](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-3)) now state the current position.

**How this was checked.** The IAM bindings of the bucket and the invoker policy of the word-timing service were read in the Google Cloud console on 2026-12-02, and the architecture document was brought in line with them.

### Added

- `remote-workers/word-timer-client.js` — the worker's side of the call to the word-timing service: the EU-region check on its address, the request (an object name and a job ID), and the rule that a timing failure never blocks the transcript.
- `remote-workers/word-timer-handler.js` — the service's side: the objects it accepts, the removal of its temporary directory on every outcome, and its content-free log lines.

### Changed

- `infrastructure/iam-identity-map.md` — two rows (the Transcriber worker's invoker role on the word-timing service only, and the service's own read-only role on `pending/`), the keys paragraph, a statement of what the design does not claim about the service, and a command to read who may call it.
- `README.md` — two table rows, and three verification points adjusted or added.
- `deletion-lifecycle/worker-end-of-job-deletion.js`, `signed-url-flow/issue-upload-url.js` — comments only: they named Chirp as the second reader of the audio, and now name the word-timing service. No code changed.

### Files touched

`infrastructure/iam-identity-map.md`, `README.md`, `deletion-lifecycle/worker-end-of-job-deletion.js`, `signed-url-flow/issue-upload-url.js`, `remote-workers/word-timer-client.js` (new), `remote-workers/word-timer-handler.js` (new), and this file. The `Last verified against production` date was updated on the three files whose text changed and is 2026-12-02 on the two new ones.

## 2026-10-17

### Changed — the backend's service-account key was replaced

**What changed in production.** The backend identity's JSON key was rotated. A new key was issued on 2026-10-17, replacing the one created on 2026-05-31, which pre-dated the organisation policy `iam.managed.disableServiceAccountKeyCreation`. The old key was disabled the same day and deleted on 2026-10-17. The new key is held as a deployment secret, as before.

**How the policy was handled, and its cost.** The policy forbids creating new keys, so issuing one required suspending it. This was done once, for the single project concerned (a project-level override, not an organisation-wide change), from 20:47 to 20:51 CEST on 2026-10-17, and the project was set back to inheriting the organisation policy immediately afterwards. During those minutes the policy did not apply to that project. The policy is enforced again; the other identities still hold no keys.

**What this supersedes.** The 2026-10-12 entry below describes the backend key as one "created before the organisation policy ... was enforced". That sentence was accurate when written and is left as it stands; it no longer describes production. [`infrastructure/iam-identity-map.md`](./infrastructure/iam-identity-map.md) and version 1.3 of the architecture document ([§2.6](https://secureacademic.com/gdpr-architectural-background/#sec-2-6)) now state the current position.

**What did not change.** The backend identity's permissions (create and delete on the upload and result prefixes, no read, no list), the workers, the validator and the invoker identities, and the application code are as before. This is a replacement of a credential, not the removal of the need for one: the backend still holds a JSON key.

**Files touched.** `infrastructure/iam-identity-map.md`, `infrastructure/media-validator-iam.md` (a pointer only), `README.md` (two descriptions), and this file. The `Last verified against production` date was updated on the first two.

## 2026-10-12

### Changed — processing and Layer 2 moved into Cloud Run workers; the backend lost its read access

**What changed in production.** Until now this repository described the Transcriber and the Proofreader as jobs running inside the main backend, deleting their input in a `finally` block. That is no longer how they run. Each application's AI processing runs in its own Cloud Run worker (europe-west3), under its own identity: the Transcriber worker lets Gemini (and the optional Chirp timestamp pass) read the audio from its `gs://` URI and writes the transcript to the bucket; the Proofreader worker downloads the tokenised text into memory, deletes the object at once, and writes the findings to the bucket. The backend sends a job ID, an object name and settings, and receives a state, an error category and token counts. The result is relayed to the browser as a time-limited download URL, which the worker signs.

**What did not change.** Layers 1 and 3–5 of the deletion guarantee, the hourly sweeper, the signed upload URLs and the isolated media validator work as before.

**Why Layer 2 is described differently now.** The worker deletes the input after writing a content-free final status, on every terminal path of the job. That is not a literal `finally` block, and describing it as one would have been inexact. The file was renamed accordingly (`finally-block-deletion.js` → `worker-end-of-job-deletion.js`) and its description rewritten. A worker instance killed mid-job never reaches the delete; Layers 3–5 exist for that case, as before.

### Fixed — description of the backend's reach (second correction of this kind)

**What was wrong.** After the 2026-08-07 entry, `signed-url-flow/issue-upload-url.js`, `isolated-media-validator/call-from-backend.js` and `infrastructure/media-validator-iam.md` still described the backend as holding a "wide identity" and named the Proofreader's in-backend chunking as the one remaining place where it reads object content. The first was true of the identity at the time; the second is no longer true in production.

**What changed.** The backend's identity has been narrowed to a custom role that can create and delete objects on the upload and result prefixes but cannot read or list them, plus read access to content-free status markers. The prefix restrictions are IAM Conditions evaluated by Cloud Storage. The full map is in the new [`infrastructure/iam-identity-map.md`](./infrastructure/iam-identity-map.md), which also states what the design does not claim: a leaked credential, a backup or a copy of the environment cannot read stored material, but a fully compromised running backend could still relay result URLs, create or delete objects within its prefixes, spend Vertex AI quota or alter the JavaScript served to browsers.

**Two disclosed limits.** First, the backend identity uses a JSON key created before the organisation policy that forbids new service-account keys was enforced; it is the single exception. Second, the old in-backend processing code still exists in the backend's source, behind `TRANSCRIBER_ALLOW_VPS_FALLBACK` and `PROOFREADER_ALLOW_VPS_FALLBACK`. Both are unset in production, and without the remote path the endpoints answer HTTP 503; but a reader of this repository cannot verify our configuration, only the shape of the decision (`fail-closed-modes/`). Even if one of the flags were set, the backend identity would lack the storage permissions that path needs.

**What this did and did not affect.** The corrections to the three files are to how existing behaviour was described. The narrowing of the backend identity and the move to workers are production changes, reflected in version 1.2 of the architecture document ([§2.6](https://secureacademic.com/gdpr-architectural-background/#sec-2-6), [§3.1.2](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-2), [§3.2.2](https://secureacademic.com/gdpr-architectural-background/#sec-3-2), [§5.3](https://secureacademic.com/gdpr-architectural-background/#sec-5-3)).

**How this was found.** During a claim-by-claim review of the architecture document against production, prompted by the move to workers.

### Added

- `infrastructure/iam-identity-map.md` — the least-privilege identity map behind §2.6.
- `remote-workers/proofreader-validate.js` — the Proofreader's pre-flight check, which now runs in the worker before any credit is deducted (size/character ratio, a hard 4 MiB ceiling, and a check that the content is a JSON array of strings, which used to fail only after the credits had been deducted).
- `fail-closed-modes/fail-closed-modes.js` — the three operating modes and the 503 guard.

### Re-verified, no code changes

`gdpr-compliance-guard/startup-guard.js`, `security-middleware/helmet-csp-config.js` (the `styleSrc` hash matches all 35 inline `<style>` blocks across the published HTML pages), `security-middleware/rate-limiters.js` (header now states that the limiters shown are those of the applications covered by the architecture document; values unchanged), `abuse-prevention/daily-free-trial-hash.js`, `deletion-lifecycle/orphan-sweeper.js`, `media-integrity-check/mediaIntegrityCheck.js`, `isolated-media-validator/index.js`. `deletion-lifecycle/on-demand-erasure.js` was re-verified too; its header gained a note that the backend performs these deletions without read access.

### Files touched

`deletion-lifecycle/worker-end-of-job-deletion.js` (renamed from `finally-block-deletion.js`, rewritten), `signed-url-flow/issue-upload-url.js`, `isolated-media-validator/call-from-backend.js`, `infrastructure/media-validator-iam.md`, `deletion-lifecycle/on-demand-erasure.js`, `security-middleware/rate-limiters.js` (header), `README.md`, and the verification dates of the files listed above.

## 2026-08-13

### Fixed — `security-middleware/helmet-csp-config.js`, `styleSrc` hash drift

**What was wrong.** The published hash (`sha256-2PEbkGLm…`) no longer matched the live inline `<style>` block. Production moved to a new hash (`sha256-4vurEtMi…`) on 2026-07-28 — the day after this file's previous verification — and this repository was never updated to follow.

**What this did and did not affect.** No functional impact. A stale hash fails closed, same as the 2026-07-27 case below: the style is blocked, not the security boundary, so the only visible effect would have been the FOUC guard failing again.

**Fix.** Hash updated to match the live block; verification date updated accordingly.

**Files touched.** `security-middleware/helmet-csp-config.js`.

## 2026-08-07

### Changed — the Transcriber's media-integrity check moved out of the backend entirely

**What changed in production.** The media-integrity check described in [§3.1.1](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-1) — reading a bounded byte range of an uploaded audio file to reject a renamed video before it reaches the AI pipeline — used to run inside the main backend process. It now runs inside a separate, single-purpose Cloud Run service (`sas-transcriber-media-validator`), under its own IAM-restricted identity, entirely outside the backend. The backend's only remaining role is to call that service over HTTPS, authenticated via short-lived impersonation, and receive back a pass/fail verdict — never a byte of the file.

**The parser itself also changed.** A real, previously-rejected file surfaced a gap: a "non-fast-start" M4A/MP4 (track metadata placed after the media payload — common for files produced without an explicit `faststart` flag) could have its metadata sit past the original 2 MB header window, and would be rejected as unparseable even though it was a perfectly legitimate audio file. `media-integrity-check/mediaIntegrityCheck.js` now computes, from box sizes already declared in what it has, the exact byte offset where that metadata begins, and its caller may issue exactly one further bounded follow-up read (capped at 8 MB) targeted at that offset — never a blind, unbounded download. This fixes the false rejection and is unrelated to, though shipped alongside, the isolation change above.

**Why this is worth its own entry, not just a file update.** [§3.1](https://secureacademic.com/gdpr-architectural-background/#sec-3-1)'s title has, at different points, made two different versions of the same claim. The [2026-07-27 entry below](#2026-07-27) records why it had to be walked back at the time: the media-integrity check was a real, standing counter-example to "the backend never sees the audio file," and the honest fix then was to add [§3.1.1](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-1) and qualify the claim, not to keep asserting it unqualified. This entry records the opposite move — not a softer restatement, but an actual architectural change that makes the original, stronger claim true again. §3.1's title now reads "...the backend server never sees the user's audio file" a second time, and this time nothing in this repository contradicts it.

**Files added.** `isolated-media-validator/index.js` (the Cloud Run request handler), `isolated-media-validator/call-from-backend.js` (the backend's caller), `infrastructure/media-validator-iam.md` (the two service accounts and the IAM Condition that make "isolated" checkable rather than merely asserted).

**Files touched.** `media-integrity-check/mediaIntegrityCheck.js` (the secondary-read logic, and its header), `signed-url-flow/issue-upload-url.js` (its central claim now names one bounded backend read, not two), `README.md` (the module table and the "Verifying a claim yourself" section).

**How this was found.** The false rejection was found via a real user's file during unrelated work on the isolation change; both were verified and shipped together rather than separately, since the parser fix only mattered once the new deployment shape existed to test it against.

## 2026-07-28

### Added — verification information for `infrastructure/gcp-organization-policy.md`

**What changed.** This was the one claim in the repository nobody outside the organisation could check for themselves — by nature, not by choice: granting external viewer access to the GCP organisation would expose far more than this one policy. The document already gave the exact commands a reader would need if they had that access; it now also carries the actual, dated output of running them against the live organisation and the live storage bucket.

**What the information shows.** The effective `gcp.resourceLocations` allow-list (organisation ID disclosed — it is the organisation's public identity, tied to the secureacademic.com domain, not an infrastructure secret) contains every EU region, zone, and multi-region alias described above — and, matching the document's most falsifiable claim, `europe-west2` (London) and `europe-west6` (Zurich) do not appear anywhere among its 66 entries. The bucket-level output — bucket name redacted, per [What this repository is not](../README.md#what-this-repository-is-not) — confirms `location: EU`, `uniform_bucket_level_access: true`, and `public_access_prevention: enforced`, matching the bucket-level hardening claims exactly.

**What this does and does not prove.** This remains self-reported information — a reader still cannot re-run these commands themselves, and nothing here is cryptographically bound to the date it claims. It is nonetheless a meaningful step up from an unverifiable claim: it is dated, exact, falsifiable against Google's own public documentation of what `eu-locations` should contain, and shows the actual field values rather than a paraphrase of them. The bucket name is redacted for consistency with this repository's existing policy on infrastructure identifiers (`signed-url-flow/issue-upload-url.js` does the same) — not because the name is otherwise secret; the signed-URL upload flow already exposes it to any browser DevTools session on the live site.

**Files touched.** `infrastructure/gcp-organization-policy.md`, `README.md` (a stated exception for the organisation ID, alongside the existing placeholder policy for project IDs, bucket names, and similar infrastructure identifiers).

### Fixed — `client-side/canvas-pixel-redaction.js`, scope of the redaction claim

**What was wrong.** The file's header described the pixel-masking and Audit Payload ZIP routines without stating which tools they apply to. Read in isolation, it could be mistaken for describing the PDF-to-Excel conversion architecture generally. In fact both routines apply to the single-file Bank Statement and Invoice Converters only: the Batch Bank Statement Converter and Batch Invoice Converter share the same backend ([§4.5](https://secureacademic.com/gdpr-architectural-background/#sec-4-5)) but deliberately omit both — pages are still rasterized client-side, but no masking UI is offered and no Audit ZIP is built.

**What this did and did not affect.** No code or production behaviour changed; this is a documentation-scope correction only. The claims the file makes about the single-file flow remain accurate — the gap was what it left unsaid about the batch flow.

**Fix.** A new header section states the scope explicitly: which tools the file covers, which don't use this code path, and a link to [§4.5](https://secureacademic.com/gdpr-architectural-background/#sec-4-5) for the two omitted steps and why. The file's `Last verified against production` date was updated in the same pass.

**How this was found.** Flagged during the same repository-wide review documented in the entries below (2026-07-27) as a scope gap worth its own pass, since it required cross-referencing [§4.5](https://secureacademic.com/gdpr-architectural-background/#sec-4-5) rather than a code-level defect.

**Files touched.** `client-side/canvas-pixel-redaction.js` (header only).

## 2026-07-27

### Changed — `media-integrity-check/` is now covered by the architecture document

**What changed.** This module was published here in the initial release *before* the architecture document described it, and both the README and the file's own header said so explicitly. The document has since been extended: [§3.1.1 Server-Side Media Validation](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-1) now describes the check, and the README row and the file header point at it instead of announcing an intention.

**Why the section was written where it was.** §3.1 is titled "the Signed URL Architecture — the backend never sees the audio file", and its auditor's note previously claimed that a compromised backend "would have no access to the raw audio files". The media-integrity check is the clearest counter-example to that framing: it is the one place where the Transcriber's backend deliberately reads bytes from the uploaded object. §3.1.1 was therefore placed immediately after §3.1, so the qualification sits where the absolute claim used to be. The related correction to §3.1 and to this repository's `signed-url-flow/issue-upload-url.js` is recorded in a separate entry below.

**Scope stated precisely.** §3.1.1 and the file header both now state the exact extent of the read: at most the first 2 MB of the object, which for any file over that size means the container header region only — but for a file *under* 2 MB the range covers the whole object, so a short recording does pass through backend memory in full for the duration of the check. The `checkSizeDurationRatio` helper in this module is deliberately **not** described in the architecture document: in production it is log-only and not enforced, and documenting it as a control would overstate what it does.

**No code changed.** The module in this repository remains byte-identical to production apart from its repository header; that was re-verified in this pass, and its `Last verified against production` date updated accordingly.

**Files touched.** `media-integrity-check/mediaIntegrityCheck.js` (header only), `README.md`.

### Added — Layers 2 and 3 extended to the Academic Proofreader

**What changed in production.** Until now the Proofreader had only part of the five-layer deletion guarantee. Layers 1, 4 and 5 already applied to it, because they are properties of the shared bucket and the shared hourly sweeper. Layers 2 and 3 did not: there was no `finally`-block safety net around the processing job, and the client-side erasure call was a single fire-and-forget `fetch` whose outcome was never checked, with no retry cycle and no way for the user to learn that deletion had not been confirmed.

Both layers were implemented for the Proofreader, matching the Transcriber: a `finally` sweep in the processing job, a new `/api/proofread/force-delete` endpoint, and the same staged client flow — three automatic attempts with increasing back-off, followed by an explicit user choice between retrying by hand and deferring to Layers 4 and 5.

**Two deliberate asymmetries, documented rather than smoothed over.** The Proofreader deletes its input object *eagerly*, the moment the job has finished reading it, which is earlier than a `finally` block could; the `finally` is a safety net for the paths that never reach that point. And on the success path the result object is spared, because the browser still has to fetch it — Layer 3 removes it immediately afterwards. Both are visible in `finally-block-deletion.js`.

**Repository changes.** `on-demand-erasure.js` now expresses all four production endpoints (two per application) as two parameterised functions, in the same style as `../signed-url-flow/issue-upload-url.js`; the parameters are exactly what differs between the applications. `finally-block-deletion.js` gained the Proofreader variant as a second function, since its shape genuinely differs rather than merely being parameterised.

**Files touched.** `deletion-lifecycle/on-demand-erasure.js`, `deletion-lifecycle/finally-block-deletion.js`.

### Fixed — `/api/proofread/delete-result`, false success response

**What was wrong.** The Proofreader's on-demand erasure endpoint returned `{ success: true, deleted: true }` unconditionally. If the Cloud Storage delete failed for any reason other than "already gone" (HTTP 404), the endpoint still reported success. The Transcriber's equivalent endpoint has always returned HTTP 500 in that case.

**What this did and did not affect.** It had no user-visible effect at the time, for a specific reason: nothing was listening. The Proofreader had no retry cycle that this response could mislead — the client made one fire-and-forget call and ignored the result entirely. The object left behind was still removed by the hourly orphan sweeper (Layer 4) and, failing that, by the bucket lifecycle rule (Layer 5).

The bug mattered because of what was about to be built on top of it. A staged retry cycle keys off precisely this response; had Layer 3 been added without fixing it first, a genuine deletion failure would have been reported as success and every retry silently suppressed. It was therefore fixed before the retry cycle was introduced, not after.

**Fix.** A non-404 Cloud Storage error now returns HTTP 500 with `deleted: false`, matching the Transcriber. The reference file carries a comment explaining why this response must be honest.

**How this was found.** During the review that preceded extending Layer 3 to the Proofreader — the two endpoints were compared line by line before the client-side flow was ported.

**Files touched.** `deletion-lifecycle/on-demand-erasure.js`.

### Fixed — `security-middleware/helmet-csp-config.js`, `styleSrc`

**What was wrong.** This file listed `styleSrc: ["'self'"]`, while production also allowed a SHA-256 hash for one inline `<style>` block. Its own header stated "Nothing of substance. This is the real directive set" — which, for that one directive, was not accurate.

**The larger part of the problem was in production, not here.** The hash production was serving (`sha256-HIQisee…`) did not match *any* inline `<style>` block on the site. It had been generated against an earlier version of the block and never regenerated after the block's content changed. Browsers were therefore blocking the site's own critical inline style on all 15 pages that carry it, and logging a CSP violation on every load.

**What this did and did not affect.** It did not weaken security. A stale hash fails closed: the style was blocked, which is the safe direction, and no unintended inline style became executable. The effect was cosmetic — the block exists to prevent a flash of unstyled content before the external stylesheet loads, so that flash simply returned. Because the repository omitted the hash entirely rather than showing the stale one, the two inaccuracies happened to cancel out visually, which is why neither was noticed sooner.

**Fix.** The hash was recomputed from the live block (`sha256-2PEbkGLm…`), corrected in production, and this file updated to match. The file now also documents what the hash covers and carries an explicit warning that it must be regenerated if the block changes, including the command to do so.

**How this was found.** During a claim-by-claim review of the architecture document against production, the CSP excerpt in [§2.3](https://secureacademic.com/gdpr-architectural-background/#sec-2-3) was compared with `server.js`; the hash was then verified by hashing every inline `<style>` block in the published HTML and finding no match.

**Files touched.** `security-middleware/helmet-csp-config.js`.

### Fixed — `signed-url-flow/issue-upload-url.js`, and two README claims

**What was wrong.** This file was titled "the Backend Never Sees the File" and stated that the backend "never receives, buffers, or stores the file's bytes". The README repeated the claim in two places, including under [Verifying a claim yourself](./README.md#verifying-a-claim-yourself) as *"Your file never touches the backend"*.

That framing conflates two different things. The upload genuinely does not pass through the backend — the bytes go from the browser straight to Cloud Storage, and no request handled here ever contains file content. But the backend holds the Cloud Storage service-account credentials, which is precisely what allows it to sign a URL; it can therefore read an object whose name it knows, and in two places it deliberately does.

**Fix.** The file's title and central claim now describe the upload path specifically, and a new section names both bounded reads explicitly: the Transcriber's media-integrity check, which reads at most the first 2 MB of the object ([§3.1.1](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-1)), and the Proofreader's job, which downloads the tokenised text into memory to chunk it across parallel AI calls ([§5.3](https://secureacademic.com/gdpr-architectural-background/#sec-5-3)). Neither writes content to disk or to a database. The two README claims were rescoped to match.

**Corresponding changes on the site.** The architecture document was corrected in the same pass: the auditor's note in [§3.1](https://secureacademic.com/gdpr-architectural-background/#sec-3-1) previously asserted that "even a fully compromised application backend would have no access to the raw audio files", which does not follow from the upload path alone. [§3.1.1](https://secureacademic.com/gdpr-architectural-background/#sec-3-1-1) was added to document the media-integrity check, and [§5.3](https://secureacademic.com/gdpr-architectural-background/#sec-5-3) was rewritten to disclose the Proofreader's `file.download()` step.

**How this was found.** Same review pass. No behaviour changed in production as a result of this entry — this is a correction to how existing behaviour was described.

**Files touched.** `signed-url-flow/issue-upload-url.js`, `README.md`.

### Fixed — `deletion-lifecycle/on-demand-erasure.js`, `forceDelete`

**What was wrong.** `forceDelete` sweeps every GCS object still tracked for a job. If one object in that sweep failed to delete from GCS for a reason other than "already gone" (HTTP 404), a single shared `allDeleted` flag flipped to `false` for the rest of the loop. Every object processed *after* that failure — even ones that deleted from GCS successfully — then also had its row-removal skipped, because the condition for clearing a row from `gcs_lifecycle_tracking` depended on the batch-wide flag rather than that object's own outcome.

**What this did and did not affect.** The underlying GCS objects were still deleted correctly in every case; this was not a data-retention issue. It affected only the accuracy of the internal `gcs_lifecycle_tracking` bookkeeping table, which could show already-deleted objects as still "pending" after a partial batch failure. In production, any row left in this state is independently cleared by the hourly orphan sweeper ([§3.2.4](https://secureacademic.com/gdpr-architectural-background/#sec-3-2), `orphan-sweeper.js`), which re-attempts the delete, treats the resulting 404 as success, and removes the row — typically within one to three hours. The defense-in-depth layer already limited the practical effect of this bug before it was fixed at the source.

**Fix.** The row-removal decision is now scoped to each object's own outcome for that loop iteration, not the shared batch flag. The batch-wide flag is still used for the endpoint's overall success/failure response (`200` vs. `500`), which is unchanged.

**How this was found.** Flagged during an external code-level review of this repository against the claims in [§3.2](https://secureacademic.com/gdpr-architectural-background/#sec-3-2) of the architecture document. Reproduced and fixed in production first; this repository was then updated to match.

**Files touched.** `deletion-lifecycle/on-demand-erasure.js` (`forceDelete`). The `Last verified against production` date on that file has been updated accordingly.
