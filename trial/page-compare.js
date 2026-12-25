// Trial build only: keeps the frame of the page (header, navigation at the left,
// main area) from the home page and from the watch page that follows it, so that
// both can be compared in one copy. It only reads, on a fixed set of standard
// events and on request; nothing is polled, stored or changed. Neither addresses
// nor contents are kept, only which kind of page it was.
(function (window) {
    const KIND = Object.freeze({ '/': 'HOME', '/watch': 'WATCH' });

    function createPageCompare({ window: page, lifecycle, adapter, record, describeCorrection }) {
        const { document, navigation } = page;
        const kindOfPage = () => KIND[page.location.pathname ?? new URL(page.location.href).pathname] ?? 'OTHER';
        let kind = null;
        let hasSeenWatch = false;
        let isFirstWatch = true; // no reading of this watch page yet
        let lastCorrection = null;

        const read = (slot, cause) =>
            record(slot, { cause, kind, correction: describeCorrection(), frame: adapter.readPageFrame() });

        // Home is read whenever it may have changed, so that the last reading
        // before leaving remains. After a watch page it has a slot of its own.
        function readPage(cause) {
            const next = kindOfPage();
            if (next !== kind) isFirstWatch = true;
            kind = next;
            if (kind === 'HOME') read(hasSeenWatch ? 'homeAfter' : 'homeBefore', cause);
        }

        const listeners = [
            // Before the address changes: the home page is still complete.
            [navigation, 'navigate'], [navigation, 'currententrychange'], [navigation, 'navigatesuccess'],
            [page, 'load'], [page, 'pageshow'], [page, 'resize']
        ].filter(([target]) => target).map(([target, type]) => {
            const listener = () => readPage(type);
            target.addEventListener(type, listener);
            return () => target.removeEventListener(type, listener);
        });

        const unsubscribe = lifecycle.subscribe({
            // Only a watch page whose content belongs to its address.
            result({ snapshot }) {
                if (snapshot.targetBinding !== 'MATCH' || snapshot.fullscreen.state !== 'NONE') return;
                readPage('result');
                const correction = describeCorrection();
                if (isFirstWatch) read('watchFirst', 'result');
                else if (correction !== lastCorrection) read('watchLatest', 'correction');
                isFirstWatch = false;
                hasSeenWatch = true;
                lastCorrection = correction;
            }
        });
        readPage(document.readyState === 'complete' ? 'start-loaded' : 'start');

        return {
            readNow() {
                readPage('manual');
                read('now', 'manual');
            },
            destroy() {
                unsubscribe();
                listeners.forEach((remove) => remove());
            }
        };
    }

    window.YouTubeNarrowViewPageCompare = { createPageCompare };
})(window);
