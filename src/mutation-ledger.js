// The only file that writes to the page. It records what Narrow View wrote so
// it can be undone, and only ever uses names in the Narrow View namespace, so
// values owned by YouTube are never replaced.
(function (global) {
    const NAMESPACE = Object.freeze({
        attribute: /^data-ynv-[a-z][a-z0-9-]*$/,
        class: /^ynv-[a-z][a-z0-9-]*$/,
        property: /^--ynv-[a-z][a-z0-9-]*$/
    });

    // read() returns null when absent. carrier is the attribute the browser may
    // leave behind empty after our value is removed.
    const KINDS = {
        attribute: {
            carrier: null,
            read: (element, name) => element.getAttribute(name),
            write: (element, name, value) => element.setAttribute(name, value),
            remove: (element, name) => element.removeAttribute(name)
        },
        class: {
            carrier: 'class',
            read: (element, name) => (element.classList.contains(name) ? 'on' : null),
            write: (element, name) => element.classList.add(name),
            remove: (element, name) => element.classList.remove(name)
        },
        property: {
            carrier: 'style',
            read: (element, name) => element.style.getPropertyValue(name) || null,
            write: (element, name, value) => element.style.setProperty(name, value),
            remove: (element, name) => element.style.removeProperty(name)
        }
    };

    function isValidOperation({ kind, name, value } = {}) {
        return Object.hasOwn(KINDS, kind) && typeof name === 'string' && NAMESPACE[kind].test(name) &&
            (kind === 'class' ? value === 'on' : typeof value === 'string' && value.trim() === value && value !== '');
    }

    function createLedger() {
        // Oldest first. Undo runs newest first.
        let entries = [];

        const readEntry = ({ element, kind, name }) => KINDS[kind].read(element, name);
        const isIntact = (entry) => readEntry(entry) === entry.written;
        const find = ({ element, kind, name }) => entries.find((entry) =>
            entry.element === element && entry.kind === kind && entry.name === name);

        function restore(entry) {
            const { element, kind, name, previous, hadCarrier } = entry;
            const { carrier, write, remove } = KINDS[kind];
            // Someone else changed or removed it after us: it is theirs now.
            if (!isIntact(entry)) return 'protected';
            if (previous === entry.written) return 'restored';
            if (previous !== null) {
                write(element, name, previous);
            } else {
                remove(element, name);
                if (carrier && !hadCarrier && element.getAttribute(carrier) === '') {
                    element.removeAttribute(carrier);
                }
            }
            return 'restored';
        }

        // Undoes the selected entries. One failure does not stop the others;
        // a failed entry is kept so that a later cleanup can try again.
        function undo(selected = entries) {
            const summary = { restored: 0, protected: 0, failed: 0 };
            const targets = new Set(selected);
            const kept = [];
            for (const entry of [...entries].reverse()) {
                if (!targets.has(entry)) {
                    kept.unshift(entry);
                    continue;
                }
                try {
                    summary[restore(entry)] += 1;
                } catch {
                    summary.failed += 1; // reported to the caller through the summary
                    kept.unshift(entry);
                }
            }
            entries = kept;
            return summary;
        }

        function write({ element, kind, name, value }) {
            let entry = find({ element, kind, name });
            if (entry?.written === value) return false;
            const { carrier } = KINDS[kind];
            const previous = readEntry({ element, kind, name });
            if (!entry) {
                entry = { element, kind, name, previous, hadCarrier: !carrier || element.getAttribute(carrier) !== null };
                entries.push(entry);
                if (previous === value) {
                    entry.written = value; // already present and not ours to remove
                    return false;
                }
            }
            const before = entry.written ?? previous;
            entry.written = value;
            try {
                KINDS[kind].write(element, name, value);
            } catch (error) {
                // Keep undo correct when the write did not take effect.
                if (readEntry(entry) === before) entry.written = before;
                throw error;
            }
            if (!isIntact(entry)) {
                entry.written = readEntry(entry);
                throw new Error('write-not-observed');
            }
            return true;
        }

        // Makes the page match exactly these operations, or undoes everything.
        function sync(operations) {
            if (!operations.every((operation) => operation.element && isValidOperation(operation))) {
                return { state: 'REJECTED', reason: 'invalid-operation' };
            }
            try {
                if (!entries.every(isIntact)) {
                    return { state: 'CONFLICT', reason: 'changed-by-others', undo: undo() };
                }
                const wanted = (entry) => operations.some(({ element, kind, name }) =>
                    entry.element === element && entry.kind === kind && entry.name === name);
                const obsolete = entries.filter((entry) => !wanted(entry));
                const removed = undo(obsolete);
                if (removed.failed) throw new Error('undo-failed');
                const written = operations.map(write).filter(Boolean).length;
                return written || obsolete.length
                    ? { state: 'APPLIED', reason: null }
                    : { state: 'UNCHANGED', reason: null };
            } catch (error) {
                return { state: 'FAILED', reason: 'write-failed', error, undo: undo() };
            }
        }

        return {
            sync,
            undo: () => undo(),
            owns: (operation) => Boolean(find(operation)),
            elements: () => new Set(entries.map(({ element }) => element)),
            size: () => entries.length
        };
    }

    const api = { createLedger, isValidOperation };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewMutationLedger = api;
})(typeof window !== 'undefined' ? window : globalThis);
