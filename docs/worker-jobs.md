# Local worker jobs

Settings → Jobs shows queued external Blender renders and Studio production renders, including Studio Render pipeline steps. Inspect a job to see its request ID, attempt number, input, fingerprint and recent events. Completed entries show the published path. Jobs left queued or running at restart become interrupted. Resume is always explicit. Resuming a render does not restart its parent pipeline.

Settings → Worker limits controls the aggregate worker thread budget, maximum heavy jobs, per-device NVIDIA memory reserves in MB and optional rest in seconds. Choose limits while idle. The CPU default leaves processor and memory capacity for the desktop. Concurrency starts at one. The scheduler divides the budget among configured parallel slots, honors smaller requested limits and gives exclusive steps the full budget. Independent CPU renders can overlap. Workers writing the same cache and GPU workers serialize. A rest interval delays new starts after completion and sets a minimum pause between external chunks.

GPU reserves default to roughly one eighth of device memory. The guard checks all visible NVIDIA devices conservatively because device selection occurs in Blender. Explicit reserves require working telemetry. Automatic guards cannot measure unsupported GPUs. External queue soft and stop thresholds remain separate. The Hub checks for other Windows Blender sessions before launching Blender work. It never stops them. These settings control participating worker pools, not every thread in Windows or standalone tools. Thread limits cannot guarantee thermal stability.

## Agent access

- Use hub_blender inspect and render as before. Supply queue and an optional stable requestId on render. Repeating the same request returns its original record. A different request needs a new ID.
- Use hub_worker_jobs with action list, offset and limit (1–100). For status, inspect, cancel or resume, supply jobId or requestId. Inspect includes the immutable request, fingerprints and the last 40 events. Use status for routine polling. Model and lifecycle jobs retain hub_job_status.
- Studio production status includes workerId for durable renders. The Studio queue key continues to identify the saved shot. A new selective render supersedes the previous worker on that key.

## Recovery and extensions

Atomic per-job records live in the managed runtimes worker-jobs folder. Each record is limited to 128 KiB. External attempts have a 1 MiB log ceiling. Records and output history are retained across sessions. Restore or relink changed inputs before retrying. Start new work when the tool, helper, source or settings changed. Old Studio frames without checksum sidecars are regenerated. The queue verifies frames and stages outputs before renaming the completed folder. Canceled work can retain verified checkpoints.

The scheduler also arbitrates Studio generation, capture, physics, sync, direct Blender requests and selected heavy local pipeline steps. These routes retain their own status and cancellation APIs. They do not all have durable job records.

Engine adapters are main-process code. Only installed backends may resolve a saved reference and supply fingerprints, checkpoint validation, execution and typed artifact verification. [SAM capture and Blender motion QA](motion-workers.md) use these interfaces. [Garment cloth, bedding and strand hair](blender-physics.md) use them for frame checkpoints and portable Blender copies. Never accept an executable, script or arbitrary command from a job request.

Run node scripts/verify-worker-jobs.js for isolated synthetic coverage. No Blender installation, real inference, media download or forced shutdown is needed.
