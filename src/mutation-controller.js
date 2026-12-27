// Decides whether a feature may change the page right now, and undoes its
// changes when that stops being true. Defines no feature and no design.
(function (global) {
    // Only a policy of the feature leads to this state.
    const REQUIRED_ELIGIBILITY = 'ELIGIBLE';

    // onFailure(feature): writing or undoing has thrown. The ledger has dealt with it.
    // standing: features that say nothing about a video. What they have written stays while
    // the watch page gets another one, as long as its node is the same.
    function createMutationController({ lifecycle, adapter, createLedger, probe = null, onFailure = null, standing = [] }) {
        const ledgers = new Map(); // feature -> ledger
        const writtenFor = new Map(); // feature -> targetKey its ledger was written for
        const writtenTo = new Map(); // feature -> names of what its ledger was written to
        // feature -> targetKey on which it yielded to someone else. Kept until a
        // different target is measured, however often this one is lost and regained.
        const yieldedOn = new Map();
        let reportFailures = 0;

        const appliedCount = () => [...ledgers.values()].filter((ledger) => ledger.size() > 0).length;

        // Diagnostics must not decide whether the page gets restored. A failed
        // report is only counted: reporting it could fail the same way, and its
        // message may contain page data.
        function report(feature, outcome) {
            // What was read before is not what the page is like now.
            if (!['UNCHANGED', 'REJECTED'].includes(outcome.state)) adapter.forgetReading?.();
            if (outcome.state === 'FAILED') onFailure?.(feature);
            const detail = { state: outcome.state, applied: appliedCount() };
            try {
                probe?.('mutation', detail);
            } catch {
                reportFailures += 1;
            }
            return Object.freeze({ feature, ...outcome });
        }

        function findBlock(feature, result) {
            const { snapshot, capabilities, eligibility } = result;
            const applicability = result.featureApplicability[feature] ?? 'UNKNOWN';
            if (snapshot.targetBinding !== 'MATCH') return `target-binding:${snapshot.targetBinding}`;
            if (applicability !== 'APPLICABLE') return `applicability:${applicability}`;
            if (capabilities[feature]?.state !== 'SUPPORTED') return 'capability';
            if (eligibility[feature]?.state !== REQUIRED_ELIGIBILITY) {
                return `eligibility:${eligibility[feature]?.state ?? 'UNKNOWN'}`;
            }
            return null;
        }

        // The node must still be the one the snapshot measured.
        function resolveTarget(name, snapshot) {
            const measured = name === 'watchRoot' ? snapshot.watchRoot : snapshot.elements[name];
            const live = adapter.resolve(name);
            return live && measured?.nodeId === live.nodeId ? live.element : null;
        }

        function dropIfEmpty(feature) {
            if (ledgers.get(feature)?.size() !== 0) return;
            ledgers.delete(feature);
            writtenTo.delete(feature);
        }

        function undoFeature(feature) {
            const ledger = ledgers.get(feature);
            if (!ledger) return { restored: 0, protected: 0, failed: 0 };
            const summary = ledger.undo();
            if (summary.failed) onFailure?.(feature);
            if (summary.protected) yieldedOn.set(feature, writtenFor.get(feature));
            dropIfEmpty(feature);
            return summary;
        }

        function cleanup(feature) {
            const undo = undoFeature(feature);
            return report(feature, { state: undo.failed ? 'CLEANUP_INCOMPLETE' : 'CLEANED', reason: null, undo });
        }

        // operations: [{ target: 'details', kind, name, value }]
        // The full desired state of the feature; anything omitted is undone.
        function apply(feature, snapshot, operations) {
            const reject = (reason) => report(feature, { state: 'REJECTED', reason });

            // Decisions come from the lifecycle, never from the caller.
            const current = lifecycle.getCurrent();
            if (!current || current.snapshot !== snapshot) return reject('stale-snapshot');
            const block = findBlock(feature, current);
            if (block) {
                undoFeature(feature);
                return reject(block);
            }
            // Never fight over a value: wait for the next target.
            const { targetKey } = snapshot.identity;
            if (yieldedOn.get(feature) === targetKey) {
                return report(feature, { state: 'CONFLICT', reason: 'yielded-for-this-target' });
            }

            // Most features write several values to one box. Nothing is written meanwhile.
            const boxes = new Map([...new Set(operations.map(({ target }) => target))]
                .map((target) => [target, resolveTarget(target, snapshot)]));
            const resolved = operations.map(({ target, kind, name, value }) => ({ target, element: boxes.get(target), kind, name, value }));
            const stale = resolved.find(({ element }) => !element);
            if (stale) return reject(`stale-node:${stale.target}`);
            const isTaken = resolved.some((operation) => [...ledgers].some(
                ([owner, ledger]) => owner !== feature && ledger.owns(operation)));
            if (isTaken) return reject('owned-by-other-feature');

            if (!ledgers.has(feature)) ledgers.set(feature, createLedger());
            writtenFor.set(feature, targetKey);
            writtenTo.set(feature, new Set([...(writtenTo.get(feature) ?? []), ...boxes.keys()]));
            const outcome = ledgers.get(feature).sync(resolved);
            if (outcome.state === 'CONFLICT' || outcome.undo?.protected) yieldedOn.set(feature, targetKey);
            dropIfEmpty(feature);
            return report(feature, outcome);
        }

        function cleanupAll() {
            return [...ledgers.keys()].map(cleanup);
        }

        const isStanding = (feature) => standing.includes(feature);
        const release = (detail) => (detail?.isNextVideo
            ? [...ledgers.keys()].filter((feature) => !isStanding(feature)).forEach(cleanup) : cleanupAll());

        // Runs for every new measurement, before features react to it.
        function reconcile(result) {
            const { targetKey } = result.snapshot.identity;
            for (const [feature, yieldedKey] of [...yieldedOn]) {
                if (yieldedKey !== targetKey) yieldedOn.delete(feature);
            }
            for (const [feature, ledger] of [...ledgers]) {
                const live = new Set([...writtenTo.get(feature)].map((name) => resolveTarget(name, result.snapshot)));
                const replaced = [...ledger.elements()].some((element) => !live.has(element));
                // Entries left over from another target are retried here.
                const leftover = writtenFor.get(feature) !== targetKey && !isStanding(feature);
                // The page still names the video before: it is not known yet, not ruled out.
                const isBetween = isStanding(feature) && result.snapshot.targetBinding !== 'MATCH';
                if (replaced || leftover || (!isBetween && findBlock(feature, result))) cleanup(feature);
            }
        }

        const unsubscribe = lifecycle.subscribe({ release, result: reconcile });

        function destroy() {
            unsubscribe();
            return cleanupAll();
        }

        return {
            apply, cleanup, cleanupAll, destroy, appliedCount,
            isApplied: (feature) => ledgers.has(feature),
            reportFailureCount: () => reportFailures
        };
    }

    const api = { createMutationController };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewMutationController = api;
})(typeof window !== 'undefined' ? window : globalThis);
