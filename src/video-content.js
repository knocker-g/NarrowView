// Pure geometry: where the picture is actually drawn inside a <video> box, and
// how much of it another box covers. Returns UNKNOWN with a reason instead of
// guessing. Bars encoded into the video itself cannot be detected.
(function (global) {
    const TOLERANCE_PX = 1.5;
    const unknown = (reason) => ({ status: 'UNKNOWN', reason, rect: null });

    function intersect(a, b) {
        const top = Math.max(a.top, b.top);
        const left = Math.max(a.left, b.left);
        const height = Math.min(a.top + a.height, b.top + b.height) - top;
        const width = Math.min(a.left + a.width, b.left + b.width) - left;
        return width > 0 && height > 0 ? { top, left, width, height } : null;
    }

    // Computed object-position is normally "<x> <y>" in % or px.
    function parseOffset(text, free) {
        const match = /^(-?\d+(?:\.\d+)?)(%|px)$/.exec(text ?? '');
        if (!match) return null;
        return match[2] === '%' ? (Number(match[1]) / 100) * free : Number(match[1]);
    }

    function drawnSize(fit, box, intrinsic) {
        const contain = Math.min(box.width / intrinsic.width, box.height / intrinsic.height);
        const scale = {
            contain,
            cover: Math.max(box.width / intrinsic.width, box.height / intrinsic.height),
            none: 1,
            'scale-down': Math.min(1, contain)
        }[fit];
        if (fit === 'fill') return { width: box.width, height: box.height };
        return scale ? { width: intrinsic.width * scale, height: intrinsic.height * scale } : null;
    }

    // box: viewport rect of the element. video: raw reading from the adapter.
    function computeVideoContent(box, video) {
        if (!box) return unknown('video-rect-unavailable');
        if (video?.status !== 'MEASURED') return unknown('video-style-unavailable');
        if (box.width === 0 || box.height === 0) return unknown('empty-video-box');
        if (!(video.intrinsicWidth > 0 && video.intrinsicHeight > 0)) return unknown('intrinsic-size-unavailable');
        // Border, padding, transforms or a view box would shift the picture.
        if (video.decorated) return unknown('box-decoration');
        if (video.transformed ||
            Math.abs(video.clientWidth - box.width) > TOLERANCE_PX ||
            Math.abs(video.clientHeight - box.height) > TOLERANCE_PX) return unknown('transformed');
        const size = drawnSize(video.objectFit, box, { width: video.intrinsicWidth, height: video.intrinsicHeight });
        if (!size) return unknown('object-fit');
        const [x, y, ...rest] = (video.objectPosition ?? '').split(' ');
        const offsetX = parseOffset(x, box.width - size.width);
        const offsetY = parseOffset(y, box.height - size.height);
        if (offsetX === null || offsetY === null || rest.length) return unknown('object-position');
        const visible = intersect(box, { left: box.left + offsetX, top: box.top + offsetY, ...size });
        return visible ? { status: 'MEASURED', reason: null, rect: visible } : unknown('content-outside-box');
    }

    // target: { status, rect }. ratio: covered share of the target.
    function computeOverlap(target, cover) {
        if (target?.status !== 'MEASURED' || !cover) return { status: 'UNKNOWN', rect: null, ratio: null };
        const rect = intersect(target.rect, cover);
        return rect
            ? {
                status: 'INTERSECTING',
                rect,
                ratio: (rect.width * rect.height) / (target.rect.width * target.rect.height)
            }
            : { status: 'SEPARATE', rect: null, ratio: 0 };
    }

    // How far the picture reaches outside the player box: [top, right, bottom, left].
    function computeOutside(rect, player) {
        if (!rect || !player) return null;
        return [
            player.top - rect.top,
            rect.left + rect.width - (player.left + player.width),
            rect.top + rect.height - (player.top + player.height),
            player.left - rect.left
        ].map((value) => Math.max(0, value));
    }

    // The largest centered picture inside the player as it is now. The player
    // may already exclude the chat, so the chat width is never subtracted here.
    function computeFitCandidate(player, { intrinsicWidth, intrinsicHeight } = {}) {
        if (!player || !(player.width > 0 && player.height > 0) ||
            !(intrinsicWidth > 0 && intrinsicHeight > 0)) return null;
        const scale = Math.min(player.width / intrinsicWidth, player.height / intrinsicHeight);
        const [width, height] = [intrinsicWidth * scale, intrinsicHeight * scale];
        return {
            top: player.top + (player.height - height) / 2,
            left: player.left + (player.width - width) / 2,
            width,
            height
        };
    }

    const api = { computeOutside, computeFitCandidate, computeVideoContent, computeOverlap, intersect };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewVideoContent = api;
})(typeof window !== 'undefined' ? window : globalThis);
