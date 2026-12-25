// Pure: which colours can be told apart on the page as it is. The colour behind an
// element is put together from what is painted around it, so that it does not matter
// which names or themes the page uses for them.
(function (global) {
    const WHITE = Object.freeze([255, 255, 255]);
    const BLACK = Object.freeze([0, 0, 0]);
    const DARK_PAGE = Object.freeze([15, 15, 15]);
    const DARK_LUMINANCE = 0.18; // below it, white has more contrast than black
    const LIFT = 0.105; // of a card on a dark page: #0f0f0f gives #282828
    const SHADE = 0.06; // of a card on a light page: white gives #f0f0f0
    // With less than this a surface looks like the page itself.
    const MIN_DARK_CONTRAST = 1.2;
    const MIN_LIGHT_CONTRAST = 1.1;
    const ACCENTS = Object.freeze([[62, 166, 255], [6, 95, 212]]);

    // [red, green, blue, alpha], or null for a notation that is not known.
    function parseColor(text) {
        const [, name, body] = /^(rgba?|color)\(([^()]*)\)$/.exec(text ?? '') ?? [];
        if (!name) return null;
        const parts = body.replace(/^srgb\s+/, '').split(/[\s,/]+/).filter(Boolean)
            .map((part) => (part.endsWith('%') ? Number.parseFloat(part) / 100 : Number(part)));
        if (parts.length < 3 || parts.length > 4 || !parts.every(Number.isFinite)) return null;
        const [red, green, blue, alpha = 1] = parts;
        return [...[red, green, blue].map((value) => (name === 'color' ? value * 255 : value)), alpha];
    }

    const mix = (base, other, share) => base.map((value, index) => value + (other[index] - value) * share);
    const paint = (base, text) => {
        const color = parseColor(text);
        return color ? mix(base, color, color[3]) : base;
    };

    function luminance(color) {
        const [red, green, blue] = color.map((value) => {
            const part = value / 255;
            return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    }

    function contrast(a, b) {
        const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
        return (high + 0.05) / (low + 0.05);
    }

    // behind: what is painted around an element, the nearest first, up to the first one
    // that covers all others. Without such a one the text tells which theme it is.
    function findGround({ behind = [], text }) {
        const letters = parseColor(text);
        const assumed = letters && luminance(letters) > DARK_LUMINANCE ? DARK_PAGE : WHITE;
        return [...behind].reverse().reduce(paint, assumed);
    }

    const isDark = (color) => luminance(color) < DARK_LUMINANCE;
    const findSurface = (face) => paint(findGround(face), face.fill);
    const toText = (color) => `rgb(${color.slice(0, 3).map(Math.round).join(', ')})`;

    // The colour of a card on this ground. It covers what is behind it.
    function planSurface(face) {
        const ground = findGround(face);
        return toText(isDark(ground) ? mix(ground, WHITE, LIFT) : mix(ground, BLACK, SHADE));
    }

    // Whether what the page paints itself can be told from what is around it.
    function isDistinct(face) {
        const ground = findGround(face);
        return contrast(findSurface(face), ground) >= (isDark(ground) ? MIN_DARK_CONTRAST : MIN_LIGHT_CONTRAST);
    }

    // The blue that is seen best on the surface.
    function pickAccent(face) {
        const surface = findSurface(face);
        return toText([...ACCENTS].sort((a, b) => contrast(b, surface) - contrast(a, surface))[0]);
    }

    const api = { parseColor, contrast, findGround, findSurface, planSurface, isDistinct, pickAccent };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSurfaceColor = api;
})(typeof window !== 'undefined' ? window : globalThis);
