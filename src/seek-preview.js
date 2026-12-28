// The page shows what is at the place of a finger that moves along its seek bar: one picture,
// and drawn up a strip of them, which it can leave open. In fullscreen both reach over the
// panel beside the player, and the controls lie on the strip. For that time one mark is on the
// watch page, and seek-preview.css makes the panel and the controls clear and lets touches
// through. Nothing is closed, moved or loaded anew: the size of everything stays, what is
// written or scrolled in the panel too, and the page's preview and its seeking are its own.
//
// The touches are only looked at. A tap on the bar changes nothing. It is over when the finger
// is gone, and with a strip that is left open when the page closes that. It is over as well
// with another size of the window, with fullscreen, with another video and with this feature.
(function (global) {
    const FEATURE = 'seekPreview';
    const MARK = Object.freeze({ target: 'watchRoot', kind: 'attribute', name: 'data-ynv-seek-preview', value: 'active' });
    const MOVE_PX = 10; // less than this is a tap

    function findBlock({ touchControls }) {
        if (!touchControls.isTouch) return 'no-touch-input';
        return touchControls.isKnown ? null : 'unknown-look';
    }

    // onPreview(state, reason) is for diagnosis.
    function createSeekPreview({ window, lifecycle, adapter, controller, onPreview = null }) {
        const { document } = window;
        let finger = null; // { id, x, y, target, isMoving } of the one that has come down on the bar
        let strip = null; // { nodeId, observer } while the page has left its strip open
        let size = null;
        const counts = { shown: 0 };
        const tell = (state, reason) => {
            if (onPreview) lifecycle.report(() => onPreview(state, reason));
        };

        const isWanted = () => Boolean(finger?.isMoving) || strip !== null;

        function unwatch() {
            strip?.observer.disconnect();
            strip = null;
        }

        // The page closes its strip by a button in it, by its own rules or with another video.
        // No size and no touch tells that, so its class is watched for just as long.
        function watch({ touchControls, elements }) {
            const isOpen = Boolean(touchControls.isStripOpen);
            if (isOpen && strip?.nodeId === elements.player.nodeId) return;
            unwatch();
            const player = isOpen ? adapter.resolve('player') : null;
            if (!player) return;
            const observer = new window.MutationObserver(lifecycle.guard(() => {
                if (!adapter.isStripOpen()) lifecycle.requestMeasure('seek-preview-end');
            }));
            observer.observe(player.element, { attributes: true, attributeFilter: ['class'] });
            strip = { nodeId: player.nodeId, observer };
        }

        function bringBack(reason) {
            if (!controller.isApplied(FEATURE)) return;
            controller.cleanup(FEATURE);
            tell('back', reason);
        }

        function standBack({ snapshot, eligibility }) {
            const { state, reason } = eligibility[FEATURE];
            if (state !== 'ELIGIBLE') {
                bringBack(reason);
                return;
            }
            const isNew = !controller.isApplied(FEATURE);
            const outcome = controller.apply(FEATURE, snapshot, [MARK]);
            if (!isNew) return;
            if (outcome.state === 'APPLIED') counts.shown += 1;
            tell(outcome.state === 'APPLIED' ? 'away' : 'not-written', outcome.reason ?? (finger ? 'finger' : 'strip'));
        }

        const findTouch = (touches) => [...(touches ?? [])].find(({ identifier }) => identifier === finger?.id);

        function begin(event) {
            if (finger && event.touches.length > 1) return; // others do not matter as long as it is there
            finger = null;
            const [touch] = event.changedTouches ?? [];
            if (!event.isTrusted || event.touches.length !== 1 || !touch || !adapter.isOnSeekBar(event)) return;
            finger = { id: touch.identifier, x: touch.clientX, y: touch.clientY, target: event.target, isMoving: false };
        }

        function follow(event) {
            const touch = findTouch(event.changedTouches);
            if (!touch || finger.isMoving || Math.hypot(touch.clientX - finger.x, touch.clientY - finger.y) < MOVE_PX) return;
            finger.isMoving = true;
            // Told of something since the last frame: with the next one then.
            const current = lifecycle.getCurrent();
            if (current) standBack(current);
            else lifecycle.requestMeasure('seek-preview');
        }

        // The page has not dealt with it yet: whether it leaves its strip open is asked with the
        // next measurement, before anything is painted.
        function end(event) {
            if (finger && (event.touches.length === 0 || findTouch(event.changedTouches))) leave();
        }

        function leave() {
            const wasMoving = finger.isMoving;
            finger = null;
            if (wasMoving) lifecycle.requestMeasure('seek-preview-end');
        }

        // The page can take away what the finger has come down on. It is told of no touch then.
        const isLost = () => finger !== null && !adapter.isOnSeekBar(finger);

        function stop(reason) {
            finger = null;
            unwatch();
            bringBack(reason);
        }

        const options = { capture: true, passive: true };
        lifecycle.listen(document, 'touchstart', begin, options);
        lifecycle.listen(document, 'touchmove', (event) => { if (finger) follow(event); }, options);
        lifecycle.listen(document, 'touchend', end, options);
        lifecycle.listen(document, 'touchcancel', end, options);
        // Told also where the end of the touch is not, because its place is gone.
        lifecycle.listen(document, 'pointerup', ({ pointerType, isPrimary }) => {
            if (finger && pointerType === 'touch' && isPrimary) leave();
        }, options);
        lifecycle.subscribe({
            context({ fullscreen }) {
                const next = `${fullscreen}|${window.innerWidth}x${window.innerHeight}`;
                if (size !== null && next !== size) stop('other-size');
                size = next;
            },
            result(result) {
                if (isLost()) finger = null;
                watch(result.snapshot);
                if (isWanted()) standBack(result);
                else bringBack('over');
            },
            release() {
                size = null;
                stop('released');
            }
        });

        return { getStatus: () => ({ ...counts, isFollowing: finger !== null, isStripOpen: strip !== null, isApplied: controller.isApplied(FEATURE) }) };
    }

    const api = { FEATURE, MOVE_PX, findBlock, createSeekPreview };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSeekPreview = api;
})(typeof window !== 'undefined' ? window : globalThis);
