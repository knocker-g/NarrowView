// Pure analysis of horizontal overflow. Names the outermost boxes that leave
// the document width, with evidence. It never claims a confirmed cause, and
// never adds up the excess of nested boxes. Diagnostic build only.
(function (global) {
    const TOLERANCE_PX = 1.5;

    const excessOf = ([, left, width], clientWidth) => ({
        left: Math.max(0, -left), right: Math.max(0, left + width - clientWidth)
    });

    const isPageBox = ({ label }) => label === 'html' || label === 'body';

    function findEvidence(box, parent) {
        const evidence = [];
        const [, marginRight, , marginLeft] = box.margin;
        const [, paddingRight, , paddingLeft] = box.padding;
        if (marginLeft < 0 || marginRight < 0) evidence.push('NEGATIVE_MARGIN');
        if (parent) {
            const room = parent.clientWidth - parent.padding[1] - parent.padding[3];
            if (Number.parseFloat(box.minWidth) > room + TOLERANCE_PX) evidence.push('MIN_WIDTH_EXCEEDS_PARENT');
            if (box.rect[2] > room + TOLERANCE_PX) evidence.push('WIDER_THAN_PARENT');
        }
        if (box.boxSizing === 'content-box' && paddingLeft + paddingRight > 0) evidence.push('CONTENT_BOX_PADDING');
        if (box.transform !== 'none') evidence.push('TRANSFORM');
        if (box.position === 'absolute') evidence.push('ABSOLUTE');
        return evidence;
    }

    // boxes: ancestors before descendants; parent is an index into the list.
    // Rects are [top, left, width, height] in page coordinates.
    function analyzeOverflow({ status, boxes, clientWidth, scrollWidth, truncated }) {
        const base = { clientWidth, scrollWidth, documentExcess: null, first: null, candidates: [], truncated };
        if (status !== 'MEASURED') return { ...base, result: 'UNKNOWN' };
        const documentExcess = Math.max(0, scrollWidth - clientWidth);
        const measured = boxes.map((box) => (box.rect ? excessOf(box.rect, clientWidth) : { left: 0, right: 0 }));
        const leaves = (index, side) => measured[index][side] > TOLERANCE_PX;
        const isClipped = (index) => {
            for (let at = boxes[index].parent; at !== null; at = boxes[at].parent) {
                // The value of html and body normally applies to the viewport,
                // which still reports the content in scrollWidth.
                if (isPageBox(boxes[at])) continue;
                if (boxes[at].overflowX !== 'visible' && !leaves(at, 'right') && !leaves(at, 'left')) return true;
            }
            return false;
        };
        const candidates = boxes.flatMap((box, index) => {
            // Fixed boxes do not extend the document.
            if (box.position === 'fixed' || isClipped(index)) return [];
            const sides = ['left', 'right'].filter((side) =>
                leaves(index, side) && (box.parent === null || !leaves(box.parent, side)));
            if (!sides.length) return [];
            return [{
                box: index,
                sides,
                excess: measured[index],
                explainsDocument: documentExcess > TOLERANCE_PX &&
                    Math.abs(measured[index].right - documentExcess) <= TOLERANCE_PX,
                evidence: findEvidence(box, box.parent === null ? null : boxes[box.parent]),
                cause: 'UNCONFIRMED'
            }];
        });
        const widest = [...candidates].sort((a, b) => b.excess.right - a.excess.right)[0] ?? null;
        const explaining = candidates.find(({ explainsDocument }) => explainsDocument) ?? null;
        let result = 'NOT_FOUND_IN_SCOPE';
        if (documentExcess <= TOLERANCE_PX) result = 'NO_DOCUMENT_OVERFLOW';
        else if (explaining) result = 'CANDIDATE_FOUND';
        else if (candidates.length) result = 'PARTIAL';
        // The innermost box whose content is wider than itself narrows the search.
        const inner = boxes.findLastIndex((box) => box.scrollWidth - box.clientWidth > TOLERANCE_PX &&
            box.clientWidth > 0 && box.overflowX === 'visible');
        return {
            ...base, documentExcess, result, first: (explaining ?? widest)?.box ?? null,
            innermostOverflowing: inner < 0 ? null : inner, candidates
        };
    }

    const api = { analyzeOverflow };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewOverflowAnalysis = api;
})(typeof window !== 'undefined' ? window : globalThis);
