// Trial build only: keeps what layout-reads.js and control-reads.js have found, and puts
// it into copies. Each purpose has room of its own, so that a long history of transitions
// can never push out the readings, nor the other way round.
//
// A copy is filled, not cut down: first the core of the most telling readings, which is
// short by itself, then details for as long as there is room. So the readings that matter
// are always in it. What is left out is told as numbers, not as a list of names.
(function (window) {
    const LIMITS = Object.freeze({ layout: 9000, controls: 10000, transition: 4000, events: 2600, menus: 2400, button: 5200, few: 900 });
    const CORE_SHARE = 0.75; // the rest is kept for the details of the first ones
    const MAX_READINGS = 18; // per purpose
    const MAX_EVENTS = 60;
    const MAX_SLOW = 12;
    const MAX_MENUS = 6;
    const MAX_BUTTONS = 10;
    // What is in each of the short copies that hold nothing but events.
    const EVENTS_OF = Object.freeze({
        place: /^\d+ (?:shift|swipe|fullscreen|touch-taken|fullscreenVideo|dragRest) /,
        gesture: /^\d+ (?:touch|swipe|fullscreen|touch-taken|menu) /,
        panel: /^\d+ (?:panel|panels|seek|fullscreen|page|seekAcross|liveBar|fullscreenChat|fullscreenPlaylist|fullscreenPanel|fullscreenVideo) /,
        seek: /^\d+ (?:touch|seek|swipe|fullscreen|touch-taken|page|panels|seekAcross|liveBar|controlPlaces|panelButtons|fullscreenVideo|fullscreenChat) /
    });

    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const lengthOf = (value) => JSON.stringify(value).length;

    // The latest reading of every state. When there are too many, one goes that has
    // company: the last one of a kind stays, however old it is.
    function createReadings({ stateOf, kindOf }) {
        const entries = new Map();
        const numbers = new Map();
        let dropped = 0;
        function evict() {
            const kinds = [...entries.values()].map(kindOf);
            const isShared = (kind) => kinds.indexOf(kind) !== kinds.lastIndexOf(kind);
            const keys = [...entries.keys()];
            entries.delete(keys[Math.max(0, kinds.findIndex(isShared))]);
            dropped += 1;
        }
        return {
            record(head, sample) {
                const state = stateOf(head, sample);
                if (!numbers.has(state)) numbers.set(state, numbers.size + 1);
                const count = (entries.get(state)?.n ?? 0) + 1;
                entries.delete(state); // to the end
                entries.set(state, { no: numbers.get(state), n: count, ...head, state, sample });
                if (entries.size > MAX_READINGS) evict();
                return numbers.get(state);
            },
            list: () => [...entries.values()],
            get dropped() { return dropped; }
        };
    }

    // phase: whether fullscreen has been left on this page before, which can leave another
    // arrangement behind than the first one.
    const nameProblems = ({ problems }) => problems.map((problem) => problem.split(':')[0]).join('+') || 'FINE';
    const LAYOUT = {
        stateOf: ({ mode, phase }, sample) => [mode, sample.place, phase, `CHAT_${sample.chatState}`, `LIST_${sample.listState}`,
            ...(sample.flags.includes('theater') ? ['THEATER'] : []), nameProblems(sample)].join('|'),
        kindOf: ({ mode, phase, sample }) => [mode, sample.place, phase, nameProblems(sample) === 'FINE'].join('|'),
        // Of each kind the latest first, then the rest. What is wrong comes before what is not.
        worth: ({ sample }) => (sample.problems.length ? 4 : 0) + ({ PORTRAIT: 2, FS: 1 }[sample.place] ?? 0)
    };
    const CONTROLS = {
        stateOf: ({ mode }, sample) => [mode, `CHAT_${sample.chat}`, `CONTROLS_${sample.controls}`, `MENU_${sample.menu}`,
            ...(sample.expanded ? ['EXPANDED'] : []), `EXIT_${sample.exit}`, ...sample.overlaps.map((pair) => `OVERLAP_${pair.split(' ')[0]}`)].join('|'),
        kindOf: ({ mode, sample }) => [mode, sample.controls, sample.exit === 'OK', sample.overlaps.length > 0].join('|'),
        worth: ({ sample }) => (sample.controls === 'SHOWN' ? 4 : 0) + (sample.chat === 'OPEN' ? 2 : 0) + (sample.exit === 'OK' ? 0 : 1) + (sample.overlaps.length ? 3 : 0)
    };

    function createControlLog() {
        const layouts = createReadings(LAYOUT);
        const controls = createReadings(CONTROLS);
        const events = [];
        const menus = new Map(); // the latest of each arrangement and level
        const buttons = new Map(); // the button of that menu: the latest of each arrangement and moment
        const slow = []; // the last times that the page could not answer, beside the events: they are many
        const causes = {}; // what has asked for a measurement -> how often; several can share one
        const costs = {}; // what was read -> [times, sum, longest] in ms
        let droppedEvents = 0;
        let failedReads = 0;
        const last = { layout: null, controls: null };

        function push(...event) {
            events.push(event);
            if (events.length <= MAX_EVENTS) return;
            events.shift();
            droppedEvents += 1;
        }
        const recordIn = (name, readings) => (head, sample) => {
            const no = readings.record(head, sample);
            if (no !== last[name]) push(head.t, name, no);
            last[name] = no;
        };
        return {
            // head: { t, cause, mode, phase, corrections }.
            recordLayout: recordIn('layout', layouts),
            recordControls: recordIn('controls', controls),
            // The settings menu some time after a touch on it or on its button.
            recordMenu(state, reading) {
                menus.delete(state);
                menus.set(state, { state, ...reading });
                if (menus.size > MAX_MENUS) menus.delete(menus.keys().next().value);
            },
            // The button that opens and closes it, at one of a few moments.
            recordButton(state, reading) {
                buttons.delete(state);
                buttons.set(state, { state, ...reading });
                if (buttons.size > MAX_BUTTONS) buttons.delete(buttons.keys().next().value);
            },
            // kind: a fixed word.
            cost(kind, duration) {
                const [times, sum, longest] = costs[kind] ?? [0, 0, 0];
                costs[kind] = [times + 1, sum + duration, Math.max(longest, duration)];
            },
            slow(t, duration) {
                slow.push(`${t} ${duration}`);
                if (slow.length > MAX_SLOW) slow.shift();
            },
            cause(name) { causes[name] = (causes[name] ?? 0) + 1; },
            failed() { failedReads += 1; },
            note: (t, kind, detail) => push(t, kind, detail),
            describe: () => ({
                layouts: layouts.list(), controls: controls.list(), menus: [...menus.values()], buttons: [...buttons.values()], events: events.map((event) => [...event]), slow: [...slow], causes: { ...causes },
                dropped: { layout: layouts.dropped, controls: controls.dropped, events: droppedEvents }, failedReads,
                costMs: Object.fromEntries(Object.entries(costs).map(([kind, values]) => [kind, values.map((value) => Math.round(value * 10) / 10)]))
            })
        };
    }

    // The latest of each kind, the most telling first; the modes take turns, because to
    // compare both is what they are for. Then the others.
    function rank(entries, { kindOf, worth }) {
        const latest = [...entries].reverse();
        const kinds = latest.map(kindOf);
        const isFirst = (entry, index) => kinds.indexOf(kinds[index]) === index;
        const byWorth = (list) => list.map((entry, index) => ({ entry, index }))
            .sort((a, b) => worth(b.entry) - worth(a.entry) || a.index - b.index).map(({ entry }) => entry);
        const firsts = byWorth(latest.filter(isFirst));
        const [leading, other] = ['same', 'other'].map((which) => firsts.filter(({ mode }) => (mode === firsts[0].mode) === (which === 'same')));
        const turns = leading.flatMap((entry, index) => [entry, other[index]]).concat(other.slice(leading.length)).filter(Boolean);
        return [...turns, ...byWorth(latest.filter((entry, index) => !isFirst(entry, index)))];
    }

    // coreOf(entry, first) is short. extrasOf(entry, first) gives [name, value] pairs.
    function fill(ranked, limit, { coreOf, extrasOf }) {
        const rows = [];
        const left = { readings: 0, details: 0 };
        let used = 2;
        for (const entry of ranked) {
            const row = coreOf(entry, ranked[0]);
            const size = lengthOf(row) + 1;
            if (rows.length && used + size > limit * CORE_SHARE) {
                left.readings += 1;
                continue;
            }
            rows.push([entry, row]);
            used += size;
        }
        for (const [entry, row] of rows) {
            for (const [name, value] of extrasOf(entry, ranked[0])) {
                const size = lengthOf({ [name]: value });
                if (used + size > limit) {
                    left.details += 1;
                    continue;
                }
                row[name] = value;
                used += size;
            }
        }
        return { rows: rows.map(([, row]) => row), left };
    }

    const headOf = ({ no, n, t, cause, state }) => ({ no, n, t, cause, state });
    // Only what differs from the first one, which is complete.
    const unlessSame = (entry, first, pairs) => (entry === first ? pairs
        : pairs.filter(([name, value]) => !same(value, first.sample[name])));

    const fillLayout = (entries, limit) => fill(rank(entries, LAYOUT), limit, {
        coreOf: (entry) => {
            const { view, visible, flags, boxes, problems } = entry.sample;
            return { ...headOf(entry), view, visible, problems, flags: flags.join(' '), boxes, corrections: entry.corrections };
        },
        extrasOf: (entry, first) => unlessSame(entry, first, [['chat', entry.sample.chat], ['relation', entry.sample.relation]])
    });

    // One line for a control: verdict, place, hits, and what styles could do.
    const line = ([verdict, rect, letters, move]) => [verdict, rect?.join(',') ?? '-', letters || '-', move].filter(Boolean).join(' ');
    const isAbsent = ([verdict]) => verdict === 'ABSENT';

    function fillControls(entries, limit, right) {
        const pick = ({ targets }, accepts) => Object.fromEntries(Object.entries(targets)
            .filter(([code, row]) => accepts(code) && !isAbsent(row)).map(([code, row]) => [code, line(row)]));
        const isRight = (code) => right.includes(code) || code === 'bar';
        return fill(rank(entries, CONTROLS), limit, {
            coreOf: (entry) => {
                const { boxes, sizes, states, overlaps } = entry.sample;
                // Hidden together with the whole bar: told once.
                const [bar] = entry.sample.targets.bar;
                const rows = pick(entry.sample, isRight);
                const isHidden = bar.startsWith('HIDDEN');
                return {
                    ...headOf(entry), ...(overlaps.length && { overlaps }), boxes, sizes, states: states.join(' '),
                    ...(isHidden ? { allHiddenWithBar: line(entry.sample.targets.bar) } : { rightEnd: rows }), corrections: entry.corrections
                };
            },
            extrasOf: (entry, first) => {
                const { sample } = entry;
                const more = Object.fromEntries(Object.entries(sample.targets).filter(([, row]) => typeof row.at(-1) === 'object' && row.at(-1) && !Array.isArray(row.at(-1)))
                    .map(([code, row]) => [code, row.at(-1)]));
                return [
                    ...unlessSame(entry, first, [['chatFrame', sample.chatFrame]]),
                    ...(entry === first || !same(sample.targets, first.sample.targets) ? [['others', pick(sample, (code) => !isRight(code))], ['more', more]] : []),
                    ...unlessSame(entry, first, [['chain', sample.chain], ['unknown', sample.unknown]]),
                    ...(entry === first ? [['absent', Object.entries(sample.targets).filter(([, row]) => isAbsent(row)).map(([code]) => code).join(' ')]] : [])
                ];
            }
        });
    }

    // The newest, as short lines.
    function fillEvents(events, limit) {
        const lines = events.map((event) => event.join(' '));
        while (lines.length && lengthOf(lines) > limit) lines.shift();
        return lines;
    }

    // The newest that have room, on any copy: they are short.
    function fillNewest(readings, limit) {
        const left = [...readings];
        while (left.length && lengthOf(left) > limit) left.shift();
        return left;
    }

    // purposes: some of layout, controls and transition, or menu, place, gesture, seek or panel alone for a short copy; none of them leaves what it has
    // cost and what has happened. exportTransition(limit) gives JSON.
    function exportLog(log, head, { purposes, right, exportTransition }) {
        const { layouts, controls, menus, buttons, events, dropped, ...rest } = log.describe();
        const wants = (name) => purposes.includes(name);
        const short = Object.keys(EVENTS_OF).find(wants);
        if (wants('menu') || short) {
            const kept = fillEvents(events, Infinity).filter((line) => wants('menu') || EVENTS_OF[short].test(line));
            return JSON.stringify({
                schema: 'ynv-evidence/2', kind: purposes.join('+'), ...head, failedReads: rest.failedReads,
                ...(wants('menu') && { menuButton: fillNewest(buttons, LIMITS.button), settingsMenus: fillNewest(menus, LIMITS.menus / 2) }),
                events: fillNewest(kept, short ? LIMITS.events : LIMITS.few)
            });
        }
        const statusOf = (entries) => (entries.length ? 'OBSERVED' : 'NOT_OBSERVED');
        const section = (entries, { rows, left }) => ({ status: statusOf(entries), left, readings: rows });
        return JSON.stringify({
            schema: 'ynv-evidence/2', kind: purposes.join('+') || 'cost', ...head, ...rest, dropped, events: fillEvents(events, LIMITS.events),
            ...(menus.length && { settingsMenus: fillNewest(menus, LIMITS.menus) }),
            ...(buttons.length && wants('controls') && { menuButton: fillNewest(buttons, LIMITS.button) }),
            ...(wants('layout') && { layout: layouts.length ? section(layouts, fillLayout(layouts, LIMITS.layout)) : { status: 'NOT_OBSERVED', readings: [] } }),
            ...(wants('controls') && { controls: controls.length ? section(controls, fillControls(controls, LIMITS.controls, right)) : { status: 'NOT_OBSERVED', readings: [] } }),
            ...(wants('transition') && { transition: JSON.parse(exportTransition(LIMITS.transition)) })
        });
    }

    window.YouTubeNarrowViewControlLog = { LIMITS, MAX_READINGS, EVENTS_OF, createControlLog, exportLog };
})(window);
