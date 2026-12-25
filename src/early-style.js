// Turns src/early.css on by marking the document root, as soon as the page and
// viewport are known to be applicable and before any element is measured.
// Not registered in the manifest: while the narrow threshold is undecided no
// page is applicable, so there is no safe condition to enable it.
(function (global) {
    const MARKER = Object.freeze({ kind: 'attribute', name: 'data-ynv-early', value: 'active' });

    function createEarlyStyle({ lifecycle, root, createLedger, probe = null }) {
        const ledger = createLedger();
        let writtenFor = null;
        let yieldedOn = null; // targetKey on which someone else changed the marker
        let last = null;

        function report(state, reason) {
            const key = `${state}|${reason}`;
            if (key !== last) probe?.('early-style', { state, reason });
            last = key;
        }

        function findBlock({ pageState, pageReason, applicability, viewportReason, viewportClass }) {
            if (pageState !== 'WATCH') return `page:${pageReason}`;
            if (applicability === 'APPLICABLE') return null;
            return viewportClass === 'WIDE' ? 'viewport:wide' : `viewport:${viewportReason}`;
        }

        function undo() {
            if (ledger.undo().protected) yieldedOn = writtenFor;
        }

        function update(status) {
            const block = findBlock(status);
            if (block) {
                undo();
                report('BLOCKED', block);
                return;
            }
            if (yieldedOn === status.targetKey) return;
            yieldedOn = null;
            writtenFor = status.targetKey;
            const { state, reason } = ledger.sync([{ element: root, ...MARKER }]);
            if (state === 'CONFLICT') yieldedOn = writtenFor;
            report(state === 'UNCHANGED' ? 'APPLIED' : state, reason);
        }

        function release() {
            undo();
            last = null;
        }

        const unsubscribe = lifecycle.subscribe({ context: update, release });

        function destroy() {
            unsubscribe();
            release();
        }

        return { destroy };
    }

    const api = { MARKER, createEarlyStyle };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewEarlyStyle = api;
})(typeof window !== 'undefined' ? window : globalThis);
