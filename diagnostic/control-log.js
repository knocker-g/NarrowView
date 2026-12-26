// Trial build only: keeps what control-reads.js has found, and puts it into one copy.
// The latest reading of every state is kept, and what became of the button that leaves
// fullscreen is a part of the state: a failure is not lost when it works again later.
(function (window) {
    const MAX_STATES = 16;
    const MAX_EVENTS = 40;
    const LIMIT = 8000;
    // Of the copy, for what happened when the next video started. It takes what is left.
    const TRANSITION_SHARE = 2200;

    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

    function createControlLog() {
        const samples = new Map(); // state -> the latest reading of it, in order of time
        const numbers = new Map(); // state -> its number, by which the events name it
        const events = [];
        let dropped = 0; // states
        let droppedEvents = 0;
        let failedReads = 0;
        let slowest = 0;
        let last = null;

        function push(...event) {
            events.push(event);
            if (events.length <= MAX_EVENTS) return;
            events.shift();
            droppedEvents += 1;
        }

        const stateOf = (mode, { fullscreen, chat, controls, menu, expanded, exit, view: [width, height] }) => [
            mode, fullscreen === 'NONE' ? (width < height ? 'PORTRAIT' : 'LANDSCAPE') : `FS_${fullscreen}`, `CHAT_${chat}`,
            `CONTROLS_${controls}`, `MENU_${menu}`, ...(expanded ? ['EXPANDED'] : []), `EXIT_${exit}`
        ].join('|');

        // The one that is worth least: outside of fullscreen, then the oldest.
        function evict() {
            const keys = [...samples.keys()];
            samples.delete(keys.find((key) => !key.includes('|FS_')) ?? keys[0]);
            dropped += 1;
        }

        return {
            // mode: whether the corrections work. cause: a fixed word.
            record(t, cause, mode, sample, duration) {
                const state = stateOf(mode, sample);
                if (!numbers.has(state)) numbers.set(state, numbers.size + 1);
                const no = numbers.get(state);
                const { count = 0 } = samples.get(state) ?? {};
                samples.delete(state); // to the end
                samples.set(state, { no, state, t, cause, count: count + 1, sample });
                if (samples.size > MAX_STATES) evict();
                slowest = Math.max(slowest, duration);
                if (state !== last) push(t, 'state', no);
                last = state;
            },
            failed() { failedReads += 1; },
            note: (t, kind, detail) => push(t, kind, detail),
            describe: () => ({
                dropped, droppedEvents, failedReads, slowestMs: Math.round(slowest * 10) / 10,
                events: events.map((event) => [...event]), samples: [...samples.values()]
            })
        };
    }

    // The most telling first: the one before the panel, then fullscreen with the chat and
    // the controls, with and without the corrections, then the latest.
    function rank(samples) {
        const worth = ({ state, cause }) => (cause === 'BEFORE_PANEL' ? 1 : 0) + (state.includes('|FS_') ? 8 : 0) +
            (state.includes('CHAT_OPEN') ? 4 : 0) + (state.includes('CONTROLS_SHOWN') ? 2 : 0) + (state.includes('EXIT_OK') ? 0 : 1);
        const ranked = samples.map((entry, index) => ({ entry, index }))
            .sort((a, b) => worth(b.entry) - worth(a.entry) || b.index - a.index).map(({ entry }) => entry);
        // The best one of the other mode is the second: to compare both is what it is for.
        const modeOf = ({ state }) => state.split('|')[0];
        const other = ranked.findIndex((entry) => modeOf(entry) !== modeOf(ranked[0]));
        if (other > 1) ranked.splice(1, 0, ...ranked.splice(other, 1));
        return ranked;
    }

    const isAbsent = ([verdict]) => verdict === 'ABSENT';
    // What is hidden together with the whole bar needs no words of its own.
    const shorten = (code, row, { bar: [bar] }) =>
        (code !== 'bar' && bar.startsWith('HIDDEN') && row[0] === bar ? ['=bar'] : row);

    // Everything of the first one, and of the others only what is different. Outside of
    // fullscreen everything is elsewhere: only the verdicts that are not OK.
    function describeSamples(ranked) {
        const [base] = ranked;
        return ranked.map((entry) => {
            const { sample, ...head } = entry;
            const { fullscreen, chat, controls, menu, expanded, exit, targets, relation, ...rest } = sample; // the state tells the first ones
            const isBase = entry === base;
            const changed = Object.fromEntries(Object.entries(rest).filter(([name, value]) => isBase || !same(value, base.sample[name])));
            const rows = Object.entries(targets).map(([code, row]) => [code, shorten(code, row, targets)]);
            if (!isBase && !entry.state.includes('|FS_')) {
                const { view, boxes, chatFrame } = sample;
                const verdicts = rows.filter(([, row]) => !['ABSENT', 'OK'].includes(row[0])).map(([code, [verdict]]) => `${code} ${verdict}`);
                return { ...head, view, boxes, chatFrame, verdicts };
            }
            return {
                ...head, ...(isBase ? { absent: rows.filter(([, row]) => isAbsent(row)).map(([code]) => code) } : { otherThanFirst: true }), ...changed,
                targets: Object.fromEntries(rows.filter(([code, row]) => (isBase ? !isAbsent(row) : !same(row, base.sample.targets[code]))))
            };
        });
    }

    // Not of a state, but of a layout of the page.
    function describeRelations(samples) {
        const relations = {};
        for (const { state, sample: { relation } } of samples) {
            const layout = state.split('|')[1];
            relations[layout] = relation;
        }
        return relations;
    }

    // head: constants and present states. exportTransition(limit) gives JSON. What does
    // not fit is left out as a whole, from the least telling, and is told by name.
    function exportControls(log, head, exportTransition, limit = LIMIT) {
        const { samples, events, ...counts } = log.describe();
        const ranked = rank(samples);
        const draft = {
            schema: 'ynv-controls/1', kind: 'controls', ...head, status: samples.length ? 'OBSERVED' : 'NOT_OBSERVED', ...counts,
            samples: ranked.length ? describeSamples(ranked) : [], relations: describeRelations(samples), events
        };
        const omitted = [];
        const nameOf = ({ no, state }) => `${no}: ${state}`;
        const serialize = (transition) => JSON.stringify({ ...draft, omitted, transition });
        const space = limit - Math.min(TRANSITION_SHARE, Math.floor(limit / 3));
        const steps = [
            () => {
                const entry = draft.samples.slice(1).findLast(({ unknown, chain }) => unknown || chain);
                if (!entry) return false;
                omitted.push(`details of ${entry.no}`);
                delete entry.unknown;
                delete entry.chain;
                return true;
            },
            () => {
                if (draft.samples.length <= 4) return false;
                omitted.push(nameOf(draft.samples.pop()));
                return true;
            },
            () => {
                if (draft.events.length <= 8) return false;
                draft.events.shift();
                draft.droppedEvents += 1;
                return true;
            },
            () => {
                if (draft.samples.length <= 1) return false;
                omitted.push(nameOf(draft.samples.pop()));
                return true;
            },
            ...['relations', 'events', 'samples'].map((name) => () => {
                if (!Object.keys(draft[name]).length) return false;
                omitted.push(name);
                draft[name] = [];
                return true;
            })
        ];
        while (serialize(null).length > space && steps.some((take) => take()));
        const left = limit - serialize(null).length;
        const text = serialize(JSON.parse(exportTransition(left)));
        return text.length <= limit ? text : serialize('NOT_ENOUGH_SPACE');
    }

    window.YouTubeNarrowViewControlLog = { LIMIT, createControlLog, exportControls };
})(window);
