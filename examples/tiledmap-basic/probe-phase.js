// TiledMap stores elapsed time within the complete cycle, not time within one frame.
export function phaseInSelectedFrame(animation) {
    if (!animation) return false;
    const { dt, frameIdx, frames } = animation;
    if (
        !Number.isFinite(dt) ||
        dt < 0 ||
        !Array.isArray(frames) ||
        !Number.isInteger(frameIdx) ||
        frameIdx < 0 ||
        frameIdx >= frames.length
    )
        return false;

    let end = 0;
    let selected = -1;
    for (let index = 0; index < frames.length; index++) {
        const duration = frames[index]?.duration;
        if (!Number.isFinite(duration) || duration <= 0) return false;
        end += duration;
        if (!Number.isFinite(end)) return false;
        // The runtime snaps floating-point roundoff at the end of a half-open interval.
        if (selected === -1 && end - dt > end * Number.EPSILON * 2) selected = index;
    }
    return selected === frameIdx;
}
