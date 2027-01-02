// Diagnostic build only. Loaded and mounted before the runtime so that a
// runtime that fails to start can still be reported. Everything shown comes
// from the collector's exports (already sanitized) or from constants in this build.
(function (window) {
    const HOST_ID = 'ynv-diagnostic-host';
    const { document } = window;
    // A second copy (reload or another install) must not add a second panel.
    if (window.YouTubeNarrowViewDiagnosticPanel || document.getElementById(HOST_ID)) return;

    const BUILD = window.YouTubeNarrowViewDiagnosticBuild ?? 'D3-unbuilt';
    const CSS = `
        :host { all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important;
            width: 0 !important; height: 0 !important; z-index: 2147483647 !important; }
        * { box-sizing: border-box; }
        button, textarea { font: inherit; color: inherit; }
        [hidden] { display: none !important; }
        .toggle, .panel { position: fixed; font-family: sans-serif; line-height: 1.35; color: #fff; touch-action: manipulation; }
        .toggle { min-width: 3.2em; min-height: 3.2em; border: 1px solid #fff; border-radius: 1.6em;
            background: rgba(20, 60, 120, .75); }
        .panel { display: flex; flex-direction: column; border: 1px solid #888; border-radius: .6em;
            background: #111; overflow: hidden; }
        .bar { display: flex; flex-wrap: wrap; gap: .4em; padding: .4em; background: #222; }
        .bar button { min-height: 2.8em; padding: 0 .8em; border: 1px solid #888; border-radius: .4em; background: #333; }
        .body { overflow: auto; overscroll-behavior: contain; padding: .4em .6em; }
        /* One column in portrait, two in landscape. */
        .rows { display: grid; grid-template-columns: repeat(auto-fit, minmax(22em, 1fr)); column-gap: 1em; }
        .row { display: flex; gap: .6em; border-bottom: 1px solid #333; padding: .1em 0; }
        .row b { flex: 0 0 6.5em; font-weight: normal; color: #9cf; }
        .row span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
        textarea { width: 100%; height: 9em; margin-top: .4em; background: #000; border: 1px solid #888;
            user-select: text; }
    `;

    let collector = null;
    let measure = null;
    let readWidth = null;
    let readDetails = null;
    let readBeforePanel = null;
    let nextMode = null; // in a trial build only, as are the next ones
    let exportEvidence = null;
    let noteCost = null;
    // Which corrections are on: the text of the button for it, and that of the one for the next.
    const MODES = Object.freeze({
        ON: ['診断', '再配置だけOFFにして比べる'], SIZE_ONLY: ['再配置OFF', '補正をすべてOFFにして比べる'], OFF: ['補正OFF', '補正をONに戻す']
    });
    let mode = 'ON';
    let awaitingMeasure = false;
    let recordButton = null;
    let compareButton = null;
    let evidenceButtons = [];
    let splitButton = null;
    // Some fields on a phone cut off a long paste without a word.
    const PIECE = 3500;
    let pieces = []; // of the last copy
    let nextPiece = 0;
    // In a trial build the summary is put together when it is asked for: that takes much
    // longer than to open the panel, and it is not needed for a copy.
    let isSummaryWanted = false;
    let isPressed = false;
    let boot = 'NOT_STARTED';
    let zoom = 1;
    let button = null;
    let panel = null;
    let rows = null;
    let message = null;
    let output = null;

    // --- data ---

    const readReport = () => (collector ? collector.exportText() : 'null');
    const exportText = () => `{"build":${JSON.stringify(BUILD)},"boot":${JSON.stringify(boot)},"report":${readReport()}}`;

    const compactText = (kind) => (collector
        ? collector.exportCompact(kind, { build: BUILD, boot })
        : JSON.stringify({ schema: 'ynv-compact/1', kind, build: BUILD, boot, status: 'NO_COLLECTOR' }));

    const pair = (reading, first, second) => (reading.status === 'MEASURED'
        ? `${reading[first]} x ${reading[second]}` : reading.status);

    function describeRect({ status, rect }) {
        if (!rect) return status;
        const [top, left, width, height] = rect;
        return `${width} x ${height} @ (${left}, ${top})`;
    }

    const percent = ({ status, ratio }) =>
        (status === 'INTERSECTING' ? `${status} ${Math.round(ratio * 1000) / 10}%` : status);
    const describeOverlap = ({ videoBox, videoContent, topmost }) =>
        `picture ${percent(videoContent)}; box ${percent(videoBox)}; top ${topmost}`;

    function describeKeyEvents({ recorded, dropped, complete, restorations, entries }) {
        const recent = entries.slice(-6).map(({ kinds }) => kinds.join('+')).join(' > ');
        const restored = restorations.map(({ result }) => result).join(', ') || '-';
        return `${recorded} (dropped ${dropped.important + dropped.other}, ` +
            `${complete ? 'complete' : 'INCOMPLETE'}); restore ${restored}; ${recent}`;
    }

    // Whether the picture is corrected now, and why (not).
    function describeCorrection({ state, reason, applied, released }) {
        return reason ? `${state} (${reason}); applied ${applied}, released ${released}` : state;
    }

    // Applied is not the same as readable: also where the end of the chat is now.
    function describeChatFit(report) {
        const { chatCorrection } = report;
        const text = describeCorrection(chatCorrection);
        const row = report.history.chatRuns?.entries.at(-1)?.last;
        if (chatCorrection.state !== 'APPLIED' || !row) return text;
        const place = { IN_VIEW: '画面内', BELOW_VIEW: '画面の下に隠れ', ABOVE_VIEW: '画面の上に隠れ' };
        return `${text}; 下端: ${place[row.at(-1)]}; 動画 ${Math.round(row.at(-3) * 100)}%`;
    }

    const DETAILS_LABELS = {
        titleText: 'タイトル', channelRow: 'チャンネル名', detailsCard: '概要カード', descriptionToggle: 'もっと見る', chatCard: 'チャットカード', chatToggle: 'チャットを開く',
        landscapeCards: '横向きカード'
    };
    const describeDetails = (details) => (details ? Object.entries(details.log).map(([name, log]) => {
        const [, state, reason] = log.at(-1);
        return `${DETAILS_LABELS[name]}: ${state} (${reason})`;
    }).join('; ') : 'NOT_IMPLEMENTED');

    const LOGO_STATES = {
        MEASURED: '候補あり', AMBIGUOUS: '候補が複数', NOT_FOUND: '候補なし（映像への焼き込みとは断定できません）',
        NOT_RENDERED: '候補はあるが描画なし', NOT_VISIBLE: '候補はあるが見えない', DISCARDED: '画面が変わったため無効',
        UNAVAILABLE: '観測できず', OUT_OF_SCOPE: '対象外', NOT_OBSERVED: '未計測'
    };
    const LOGO_USES = { LINK: 'リンクあり', BUTTON: 'ボタンあり', UNKNOWN: '機能不明' };
    function describeLogo(branding) {
        if (!branding) return LOGO_STATES.NOT_OBSERVED;
        const { status, reason, candidates = [] } = branding;
        return [`${LOGO_STATES[status] ?? status}${reason ? ` (${reason})` : ''}`, ...candidates.map(({ size, ofPicture, use }) =>
            `${size.join(' x ')}px、映像の ${ofPicture === null ? '?' : Math.round(ofPicture * 1000) / 10}%、${LOGO_USES[use]}`)].join('; ');
    }

    const list4 = (values) => (values ? values.join(', ') : 'UNKNOWN');

    // The newest condition; the export holds all of them.
    function describeOverflowSource({ slots }) {
        const slot = slots.at(-1);
        if (!slot) return 'NOT_OBSERVED';
        const { result, documentExcess, first } = slot.analysis;
        return `${result}, doc +${documentExcess ?? '?'}` +
            `${first === null ? '' : `, candidate ${slot.boxes[first].label} (UNCONFIRMED)`}`;
    }

    function describeInput({ state, viewportShrink, cycles = [] }) {
        const inferred = cycles.map((cycle) => cycle.inferred).join(', ');
        return `${state}${viewportShrink ? `, shrink ${viewportShrink}` : ''}${inferred ? `, ${inferred}` : ''}`;
    }

    const countErrors = (value) => {
        if (!value || typeof value !== 'object') return 0;
        return (value.status === 'ERROR' ? 1 : 0) +
            Object.values(value).reduce((sum, child) => sum + countErrors(child), 0);
    };

    function summarize(report) {
        const failed = boot.startsWith('INIT_FAILED') ? 1 : 0;
        if (!report?.enabled) {
            return [['Build', BUILD], ['Runtime', boot], ['Errors', String(failed)]];
        }
        const { runtime, navigation, events, measurement: m, findings, failures } = report;
        const list = findings.map(({ code, at }) => (at ? `${code} (${at})` : code));
        const pending = `- (${report.measurementState})`;
        const placed = (name) => describeRect(m.elements[name]) +
            (m.elements[name].rect ? ` ${m.placement[name]}` : '');
        const { frames } = report;
        const overflow = ({ status, overflowX }) => (status === 'MEASURED' ? overflowX : status);
        const errors = failed + countErrors(m) + Object.values(failures).reduce((sum, n) => sum + n, 0);
        return [
            ['Build', BUILD],
            ['Runtime', failed ? boot : runtime.state],
            ['映像補正', describeCorrection(report.correction)],
            ['横幅補正', describeCorrection(report.columnCorrection)],
            ['チャット補正', describeChatFit(report)],
            ['概要・開閉', describeDetails(report.history.details)],
            ['映像上のロゴ', describeLogo(report.history.branding)],
            ['Page', `${runtime.page} (${runtime.pageReason})`],
            ['Stop', list[0]],
            ['Also', list.slice(1).join(', ') || '-'],
            ['Target', m ? m.targetBinding : pending],
            ['Gen / Rev', `${runtime.generation} / ${runtime.revision}`],
            ['Nav API', `${navigation.apiAvailable ? 'yes' : 'no'}, ${navigation.result}, ` +
                `change ${events.currententrychange}, pop ${events.popstate}, missed ${navigation.missed}`],
            ['Layout VP', m ? pair(m.layoutViewport, 'width', 'height') : pending],
            ['Visual VP', m ? `${pair(m.visualViewport, 'width', 'height')}` +
                `${m.visualViewport.status === 'MEASURED' ? `, scale ${m.visualViewport.scale}` : ''}` : pending],
            ['Player', m ? describeRect(m.elements.player) : pending],
            ['Video', m ? describeRect(m.elements.video) : pending],
            ['Picture', m ? describeRect(m.video.content) +
                `${m.video.content.reason ? ` (${m.video.content.reason})` : ''}` : pending],
            ['Fit', m ? `outside player T,R,B,L ${list4(m.fit.outsidePlayer)}; ` +
                `candidate ${m.fit.candidate ? describeRect({ rect: m.fit.candidate }) : 'UNKNOWN'}` : pending],
            ['Fullscreen', m ? `${m.fullscreen.state}, events ${events.fullscreenchange}` : pending],
            ['Chat state', m ? m.chatState : pending],
            ['Overlap', m ? describeOverlap(m.chatOverlap) : pending],
            ['Key events', describeKeyEvents(report.history.keyEvents)],
            ['Later sample', `taken ${report.history.sampling?.taken ?? 0}, ` +
                `expired ${report.history.sampling?.expired ?? 0}` +
                `${report.history.sampling?.pending ? ', pending' : ''}`],
            ['Input', describeInput(report.history.input)],
            ['Details', m ? placed('details') : pending],
            ['Chat', m ? `${placed('nativeChat')}; frame +${frames.appeared} -${frames.disappeared}, ` +
                `replaced ${frames.replaced}, iframe ${frames.iframeChanged}` : pending],
            ['Playlist', m ? `${placed('playlist')}; in URL: ${m.playlistRequested ? 'yes' : 'no'}, ` +
                `${report.history.playlist.entries.at(-1)?.state ?? 'NOT_OBSERVED'}` : pending],
            // innerWidth can grow with overflowing content; the document width does not.
            ['Doc client', m ? `${pair(m.page, 'clientWidth', 'clientHeight')}, inner ${m.page.innerWidth}` : pending],
            ['Doc scroll', m ? pair(m.page, 'scrollWidth', 'scrollHeight') : pending],
            ['Screen', m ? `${pair(m.page, 'screenWidth', 'screenHeight')}, dpr ${m.trace.devicePixelRatio}, ` +
                `${m.page.orientation}` : pending],
            ['Overflow X', m ? `doc ${overflow(m.overflow.document)}, root ${overflow(m.overflow.watchRoot)}, ` +
                `details ${overflow(m.overflow.details)}` : pending],
            ['Overflow src', describeOverflowSource(report.history.overflow)],
            ['Capability', m ? Object.entries(m.capabilities)
                .map(([name, { state }]) => `${name}: ${state}`).join(', ') : pending],
            ['Errors', String(errors)]
        ];
    }

    // --- view ---

    function element(tag, className, text = '') {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.textContent = text;
        return node;
    }

    function showRecording() {
        const isRecording = Boolean(collector?.isInputRecording());
        recordButton.textContent = isRecording ? '入力診断 終了' : '入力診断 開始';
        button.textContent = isRecording ? '記録中' : MODES[mode][0];
        compareButton.textContent = MODES[mode][1];
        compareButton.hidden = !nextMode;
        for (const node of evidenceButtons) node.hidden = !exportEvidence;
    }

    function render() {
        showRecording();
        if (!isSummaryWanted) {
            rows.replaceChildren(element('div', 'row', '計測値の一覧は「更新」で表示します'));
            return;
        }
        let summary;
        try {
            summary = summarize(JSON.parse(exportText()).report);
        } catch {
            // Shown as a visible state; the raw error may contain page data.
            summary = [['Build', BUILD], ['Runtime', boot], ['Errors', 'UI_RENDER_FAILED']];
        }
        rows.replaceChildren(...summary.map(([label, value]) => {
            const row = element('div', 'row');
            row.append(element('b', '', label), element('span', '', value));
            return row;
        }));
    }

    // Where the button covers neither the header of the chat (with its close
    // button) nor its input: in the middle of the messages, or beside the
    // picture when there is no room. Rows are in screen pixels.
    function findButtonTop({ top, width, height, ratio, box }) {
        const chat = collector?.getChatBox?.() ?? null;
        // On its side the player fills the screen: between its settings and its button for
        // fullscreen, which is lower at the same edge.
        const fallback = top + height * (width > height ? 0.4 : 0.6) - box / 2;
        if (chat?.isClosed) return avoidClosedChat(chat, { top, height, ratio, box });
        if (!chat || chat.top >= top + height || chat.top + chat.height <= top) return fallback;
        const from = Math.max(chat.top + 56 * ratio, top);
        const to = Math.min(chat.top + chat.height, top + height) - 110 * ratio;
        if (to - from >= box) return from + (to - from - box) / 2;
        // Above the chat is the button for fullscreen, and on its side it is as near as that.
        const above = chat.top - box - (width > height ? 140 : 48) * ratio;
        return above >= top ? above : from;
    }

    // Never on the frame of the closed chat, where it would take the touch that is
    // meant to open it. The page may have been scrolled since the last measurement.
    function avoidClosedChat(chat, { top, height, ratio, box }) {
        const gap = 8 * ratio;
        const from = chat.top + (chat.scrollY ?? window.scrollY) - window.scrollY - gap;
        const to = from + chat.height + 2 * gap;
        const usual = top + height - box - 64 * ratio; // away from the player too
        if (usual >= to || usual + box <= from) return usual;
        return to + box <= top + height ? to : from - box;
    }

    // Desktop pages are laid out wide and shown small on a phone, so sizes
    // follow the visible width per screen pixel. A+ / A- corrects a bad guess.
    function layout() {
        // A button that moves away under the finger would not be clicked.
        if (isPressed) return;
        const visual = window.visualViewport;
        const width = visual?.width ?? window.innerWidth;
        const height = visual?.height ?? window.innerHeight;
        const left = visual?.offsetLeft ?? 0;
        const top = visual?.offsetTop ?? 0;
        const ratio = Math.min(Math.max(width / (window.screen?.width || width), 0.2), 4);
        // One unit is one screen pixel at zoom 1.
        const unit = ratio * zoom;
        for (const node of [button, panel]) node.style.fontSize = `${14 * unit}px`;
        const gap = 8 * ratio;
        const box = 46 * unit;
        Object.assign(button.style, {
            left: `${left + width - box - gap}px`, top: `${findButtonTop({ top, width, height, ratio, box })}px`
        });
        Object.assign(panel.style, {
            left: `${left + gap}px`,
            top: `${top + gap}px`,
            width: `${Math.min(width - 2 * gap, 900 * unit)}px`,
            maxHeight: `${height - 2 * gap}px`
        });
    }

    function setOpen(open) {
        // While the panel does not cover the picture yet.
        if (open) readBeforePanel?.();
        panel.hidden = !open;
        button.hidden = open;
        if (!open) return;
        output.hidden = true;
        message.textContent = '';
        layout();
        isSummaryWanted = !exportEvidence;
        render();
    }

    // How long the touch has waited for the page, and how long the panel took.
    function openByTouch({ timeStamp }) {
        const start = window.performance.now();
        setOpen(true);
        noteCost?.('touchWaited', Math.max(0, start - timeStamp));
        noteCost?.('panelOpened', window.performance.now() - start);
    }

    // Measures again; the result arrives through refresh().
    function remeasure() {
        isSummaryWanted = true;
        awaitingMeasure = Boolean(measure?.());
        message.textContent = awaitingMeasure ? '計測中…' : 'この画面では計測できません (Watch 以外、または未起動)';
        render();
    }

    function toggleRecording() {
        if (!collector) {
            message.textContent = 'runtime が起動していないため記録できません';
            return;
        }
        if (collector.isInputRecording()) {
            collector.stopInput();
            message.textContent = '入力診断を終了しました。「入力・キーボードコピー」でコピーできます';
            render();
            return;
        }
        collector.startInput();
        if (!measure?.()) {
            collector.stopInput();
            message.textContent = 'この画面では記録を開始できません (Watch 以外)';
            return;
        }
        showRecording();
        // Recording goes on while the panel is closed.
        setOpen(false);
    }

    // Closes the panel, as the picture and its controls are what is compared.
    function compare() {
        mode = nextMode();
        setOpen(false);
        showRecording();
    }

    function split(text) {
        const all = [];
        for (let from = 0; from < text.length;) {
            let to = Math.min(from + PIECE, text.length);
            if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1])) to -= 1; // half a character
            all.push(text.slice(from, to));
            from = to;
        }
        return all.length > 1 ? all.map((piece, index) => `[${BUILD} ${index + 1}/${all.length}]\n${piece}`) : [];
    }

    function showPieces() {
        splitButton.hidden = !pieces.length;
        splitButton.textContent = `分割コピー ${nextPiece + 1}/${pieces.length}`;
    }

    // The pieces of the last copy one by one, each with its number.
    async function copyPiece() {
        const text = pieces[nextPiece];
        const label = `${nextPiece + 1}/${pieces.length}`;
        nextPiece = (nextPiece + 1) % pieces.length;
        showPieces();
        await copyText(text, `分割 ${label} を`);
    }

    const copyAs = (createText) => async () => {
        let text;
        try {
            text = createText();
        } catch {
            // Shown as a visible state; the raw error may contain page data.
            message.textContent = 'コピー内容を作成できませんでした (EXPORT_FAILED)';
            return;
        }
        pieces = split(text);
        nextPiece = 0;
        showPieces();
        render();
        await copyText(text, '');
    };

    async function copyText(text, what) {
        output.hidden = true;
        try {
            await window.navigator.clipboard.writeText(text);
            message.textContent = `${what}コピーしました (${text.length} 文字)`;
            return;
        } catch {
            // Expected on some browsers; continue with the manual route below.
        }
        output.value = text;
        output.hidden = false;
        output.focus();
        output.select();
        const copied = document.execCommand('copy');
        message.textContent = copied
            ? `${what}コピーしました (${text.length} 文字)`
            : '自動コピー不可。下の欄を長押しし、全選択してコピーしてください';
    }

    function mount() {
        const host = element('div');
        host.id = HOST_ID;
        const shadow = host.attachShadow({ mode: 'open' });
        const sheet = new window.CSSStyleSheet();
        sheet.replaceSync(CSS);
        shadow.adoptedStyleSheets = [sheet];

        const action = (label, run) => {
            const node = element('button', '', label);
            node.type = 'button';
            // Keep focus where it is, so the on-screen keyboard stays open.
            node.addEventListener('mousedown', (event) => event.preventDefault());
            node.addEventListener('click', run);
            return node;
        };
        const resize = (factor) => () => {
            zoom = Math.min(Math.max(zoom * factor, 0.5), 3);
            layout();
        };

        button = action('診断', openByTouch);
        button.className = 'toggle';
        const press = (pressed) => () => { isPressed = pressed; };
        button.addEventListener('pointerdown', press(true), { passive: true });
        for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, press(false), { capture: true, passive: true });
        panel = element('div', 'panel');
        const bar = element('div', 'bar');
        recordButton = action('入力診断 開始', toggleRecording);
        compareButton = action('', compare);
        const evidence = (label, purposes) => action(label, copyAs(() => exportEvidence({ build: BUILD, boot }, purposes)));
        evidenceButtons = [
            evidence('まとめてコピー', ['layout', 'controls', 'transition']),
            evidence('画面だけコピー', ['layout']), evidence('操作UIだけコピー', ['controls']),
            evidence('「×」と歯車だけコピー', ['menu']), evidence('位置ずれだけコピー', ['place']),
            evidence('ジェスチャー判定だけコピー', ['gesture']), evidence('右パネル表示だけコピー', ['panel']), evidence('シークとプレビューだけコピー', ['seek']),
            evidence('速さだけコピー', [])
        ];
        splitButton = action('', copyPiece);
        splitButton.hidden = true;
        bar.append(
            action('閉じる', () => setOpen(false)),
            evidenceButtons[0],
            splitButton,
            compareButton,
            ...evidenceButtons.slice(1),
            action('要約コピー', copyAs(() => {
                readDetails?.();
                return compactText('summary');
            })),
            action('更新', remeasure),
            recordButton,
            action('全画面コピー', copyAs(() => compactText('fullscreen'))),
            action('動画遷移コピー', copyAs(() => compactText('transition'))),
            action('入力・キーボードコピー', copyAs(() => compactText('input'))),
            action('Playlistコピー', copyAs(() => compactText('playlist'))),
            action('横幅コピー', copyAs(() => {
                readWidth?.();
                return compactText('width');
            })),
            action('詳細JSONコピー', copyAs(exportText)),
            action('A-', resize(1 / 1.2)),
            action('A+', resize(1.2))
        );
        const body = element('div', 'body');
        message = element('div', 'message');
        output = element('textarea');
        output.readOnly = true;
        output.hidden = true;
        rows = element('div', 'rows');
        body.append(message, output, rows);
        panel.append(bar, body);
        panel.hidden = true;
        shadow.append(button, panel);
        showRecording();

        // Do not let taps inside the panel reach YouTube's document handlers.
        for (const type of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup',
            'touchstart', 'touchend', 'keydown', 'keyup', 'wheel']) {
            host.addEventListener(type, (event) => event.stopPropagation(), { passive: true });
        }
        window.addEventListener('resize', layout);
        window.visualViewport?.addEventListener('resize', layout);
        window.visualViewport?.addEventListener('scroll', layout);
        window.addEventListener('scroll', () => { if (collector?.getChatBox?.()?.isClosed) layout(); }, { passive: true });
        layout();
        document.documentElement.append(host);
    }

    mount();
    window.YouTubeNarrowViewDiagnosticPanel = {
        connect(diagnostics, controls) {
            collector = diagnostics;
            measure = controls.measure;
            readWidth = controls.readWidth;
            readDetails = controls.readDetails;
            readBeforePanel = controls.readBeforePanel;
            nextMode = controls.nextMode ?? null;
            exportEvidence = controls.exportEvidence ?? null;
            noteCost = controls.noteCost ?? null;
            showRecording();
        },
        setBoot(state) { boot = state; },
        // Called for new measurements. A closed panel only updates its label.
        refresh() {
            if (panel.hidden) {
                layout();
                showRecording(); // a rotation or navigation can end a recording
                return;
            }
            if (awaitingMeasure) message.textContent = '再計測しました';
            awaitingMeasure = false;
            render();
        }
    };
})(window);
