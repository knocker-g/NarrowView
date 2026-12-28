// Applies, keeps and undoes one reversible correction. The rules are in a
// policy, the writing is done by the mutation controller.
//
// A correction starts only from a settled measurement: one taken SETTLE_MS after
// the last observed change. There is one check at most, and a change allows one
// settled measurement, so nothing repeats while the page stays as it is. Only after
// another video within its scope a policy can ask for a few more (QUIET_CHECKS_MS).
(function (global) {
    const SETTLE_MS = 300;
    // Corrections that did not last until their own check. Then it gives up
    // until its scope is left, instead of applying and undoing forever.
    const MAX_FAILED_TRIALS = 2;
    // Further choices that changes of the page can cause until its scope is left. A
    // page that reacts to the correction each time would go on forever otherwise.
    const MAX_RECHECKS = 8;
    // How often failures are forgotten because the user went to another part of the scope.
    const MAX_RENEWALS = 8;
    const WAITS = 'waits-for-another';

    // policy:
    //   findStartBlock(snapshot)      reason not to start, or null
    //   plan(snapshot, applied)       values to write, or null when no longer needed
    //   toOperations(values)          what the mutation controller has to write
    //   findFailure(snapshot, trial)  why the applied correction does not work, or null
    //   isOrdinaryPause(snapshot, block), describeSituation(snapshot)
    //   isForeign(block)              optional: a block no correction can have caused
    //   isStanding                    optional: it says nothing about a video and measures
    //                                 nothing. It starts with the first measurement that
    //                                 allows it, and stays while the watch page gets
    //                                 another video (standing in mutation-controller.js)
    //   describeScope(snapshot)       optional: which part of its scope the page is in (page or
    //                                 fullscreen, beside which panel), or null when nothing can be
    //                                 told. The user changes it, no correction can. What failed in
    //                                 one part is no reason to stay away in another one, as when
    //                                 the scope itself is left
    //   settlesWithPart               optional, with describeScope: in another part, or
    //                                 started before the page has settled, it is judged one
    //                                 settled measurement later, as another correction has to
    //                                 do its work there first
    //   resumes                       optional: once confirmed, it does not wait until the page
    //                                 has settled when a block that is not its own ends. It is
    //                                 checked like any other afterwards
    //   needs                         optional: the correction without which this one has no effect.
    //                                 It waits for that one, and goes with it. Neither is a failure
    //   staysForNextVideo             optional: it says nothing about a video, so it stays while
    //                                 the watch page gets another one, but starts settled
    //   isMenu                        optional: once started, its check needs the menu only
    //   describeDetail(snapshot)      optional: more of the situation, which matters
    //                                 only after a failure or a confirmation
    //   describeCondition(snapshot)   optional: not tried again where it failed
    //   SETTINGS                      optional: alternatives, best first; plan()
    //                                 gets one of them when it has to choose, and
    //                                 findBlock(snapshot) is needed to judge them;
    //                                 plan() returns null for one that does not apply
    //   learn(values, snapshot)       with SETTINGS: values, with what the setting
    //                                 that did not fit has shown for the next ones
    //   isExact(snapshot)             optional, with SETTINGS: false when a setting fits
    //                                 only within the tolerance; one that fits without
    //                                 it is preferred
    //   QUIET_CHECKS_MS, canChangeQuietly(block)
    //                                 optional: another video has come while the feature
    //                                 was in its scope, and a settled page is blocked by
    //                                 what no event tells the end of. Then it is measured
    //                                 again after these times, each used once per video.
    //                                 A change that is observed starts the wait anew.
    //   describeFailure, describeCause, findImprovement
    //                                 optional: where it failed, it is tried again
    //                                 when the page has improved in what was the cause
    //   remember, follow, findRecurrence, describeUnfit, renew, isForeignExcess, findKeepBlock
    //                                 optional, with SETTINGS: a confirmed setting
    //                                 is replaced when the page needs another one
    // findOutOfScope(context) returns a reason, or null while the feature may work.
    // probe({ state, reason }), beforeSettle() and onStage(stage, snapshot, reason, setting)
    // are for diagnosis, and so is onStartCheck(snapshot, reason): why a settled
    // page was or was not corrected. onRecheck(step, detail, snapshot): 'started'
    // { trigger, previous }, 'ended' { result }, 'ignored' { trigger, result }.
    function createSettledCorrection({
        lifecycle, adapter, controller, feature, policy, findOutOfScope,
        probe = null, beforeSettle = null, onStage = null, onStartCheck = null, onRecheck = null
    }) {
        const isLasting = Boolean(policy.isStanding || policy.staysForNextVideo);
        let timer = null;
        let isSettled = false; // the next result is the settled one
        let situation = null;
        let detail = null;
        let trial = null; // { values, confirmed, before, condition, remaining } while applied
        // While a setting is being chosen, which can take one frame per setting:
        // { values, remaining, before, condition, failure, cancel }. failure is that
        // of the last setting; cancel is set only between writing a setting and
        // judging it, within one frame.
        let choice = null;
        let returning = null; // { trial, failure, failures } until the former setting is back
        let failedTrials = 0;
        let isInterrupted = false; // the last failure was a block, cause not known yet
        let rejected = null; // the condition in which it had no effect
        let cause = null; // of that failure, as far as the page can improve in it
        let lastFailure = null;
        let rechecks = 0;
        let isRechecking = false; // its result has not been told yet
        let ignored = null; // told already
        let isUndone = false; // withdrawn, and not yet measured without it
        let part = null; // of the scope, as the policy tells it
        let renewals = 0;
        let hasWorked = false; // confirmed, and nothing has failed since
        let isDue = false; // the page has settled, but what it needs was not there yet
        let target = { key: null, isInScope: false };
        let quietChecks = []; // the times that are left for this target
        let reportFailures = 0;
        let last = { state: 'INACTIVE', reason: 'not-started' };

        // A failing report must not undo a working correction; it is only counted.
        function tell(send) {
            try {
                send();
            } catch {
                reportFailures += 1;
            }
        }

        function report(state, reason) {
            if (last.state === state && last.reason === reason) return;
            last = { state, reason };
            tell(() => probe?.({ ...last }));
        }

        function startRecheck(snapshot, trigger, previous) {
            isRechecking = true;
            rechecks += 1;
            tell(() => onRecheck?.('started', { trigger, previous }, snapshot));
        }

        function endRecheck(snapshot, result) {
            if (isRechecking) tell(() => onRecheck?.('ended', { result }, snapshot));
            isRechecking = false;
        }

        function disarm() {
            timer?.();
            timer = null;
        }

        function arm({ identity }, delay = SETTLE_MS, name = 'settle-check') {
            disarm();
            isDue = false;
            // guard() drops the callback once the target or generation is gone.
            timer = lifecycle.after(lifecycle.guard(() => {
                timer = null;
                const live = adapter.readIdentity();
                // The replacement is reported by an observer and measured then.
                if (live.rootKey !== identity.rootKey || live.frameKey !== identity.frameKey) return;
                if (name === 'quiet-check') quietChecks = quietChecks.slice(1);
                beforeSettle?.();
                isSettled = lifecycle.requestMeasure(name, { isMenu: Boolean(policy.isMenu) });
            }), delay);
        }

        // Without this, a page that finishes its move without a word stays uncorrected
        // until something else happens. It only measures; the rules stay the same.
        function checkQuietly(snapshot, block) {
            if (!quietChecks.length || timer !== null || !block || !policy.canChangeQuietly(block)) return;
            arm(snapshot, quietChecks[0], 'quiet-check');
        }

        function followTarget({ targetKey }, isInScope) {
            if (targetKey !== target.key) {
                const hasStayed = target.key !== null && targetKey !== null && target.isInScope && isInScope;
                quietChecks = hasStayed ? policy.QUIET_CHECKS_MS ?? [] : [];
            } else if (!isInScope) quietChecks = [];
            target = { key: targetKey, isInScope };
        }

        // Nothing is tried anew by this. It only lets go of what was found out elsewhere.
        function followPart(snapshot) {
            if (!policy.describeScope) return;
            const next = policy.describeScope(snapshot);
            if (next === null) return;
            const isOther = part !== null && next !== part;
            part = next;
            // What it needs there is only corrected with the next settled measurement.
            if (isOther && trial && policy.settlesWithPart) trial.isNewHere = true;
            if (!isOther || (failedTrials === 0 && rejected === null) || renewals >= MAX_RENEWALS) return;
            renewals += 1;
            failedTrials = 0;
            isInterrupted = false;
            rejected = null;
            cause = null;
            lastFailure = null;
            if (trial) trial.condition = policy.describeCondition?.(snapshot) ?? null;
        }

        function endTrial(reason, isFailure = !trial.confirmed) {
            if (isFailure) failedTrials += 1;
            if (isFailure) hasWorked = false;
            trial.cancel?.();
            trial = null;
            if (controller.isApplied(feature)) controller.cleanup(feature);
            endRecheck(null, reason);
            report('RELEASED', reason);
        }

        const write = (snapshot, values) => controller.apply(feature, snapshot, policy.toOperations(values));

        const isWritten = ({ state }) => state === 'APPLIED' || state === 'UNCHANGED';

        // Applies a setting, asks what is wrong with it, and leaves it applied.
        // before: the page without any correction.
        function judge(snapshot, before, values) {
            const reading = { ...snapshot, ...adapter.read() };
            try {
                const failure = policy.findBlock(reading) ??
                    policy.findFailure(reading, { before, confirmed: false, values });
                return { reading, failure };
            } catch {
                // Something it needs is gone. What cannot be judged must not stay.
                return { reading, failure: 'unreadable' };
            }
        }

        // For a choice after a confirmed one: what does not come from it is no failure.
        const findOwn = (failure, reading) => (failure && policy.isForeignExcess(failure, reading) ? null : failure);

        function judgeAgain(snapshot, before, values) {
            const { reading, failure } = judge(snapshot, before, values);
            return { reading, failure: findOwn(failure, reading) };
        }

        // The page as it is now, or null when something it needs is gone.
        function readNow(snapshot) {
            try {
                return { ...snapshot, ...adapter.read() };
            } catch {
                return null; // the caller gives up, and says so
            }
        }

        const explain = (failure, before, reading) => {
            try {
                return policy.describeFailure?.(failure, before, reading) ?? {};
            } catch {
                return {}; // nothing that could improve is known
            }
        };

        const isExact = (reading) => policy.isExact?.(reading) ?? true;

        // Tries the settings until one fits, and undoes them again within this
        // task. The one that fits comes first. The others stay in line: the page
        // may adapt its content to the new width, which this cannot see.
        function rankSettings(snapshot) {
            const { remaining, before } = choice;
            let nearly = -1; // the first one that fits within the tolerance
            const exact = remaining.findIndex((setting, index) => {
                const next = policy.plan(snapshot, choice.values, setting);
                if (!next || !isWritten(write(snapshot, next))) return false;
                const { reading, failure } = judge(snapshot, before, next);
                choice.values = failure ? policy.learn(next, reading) : next;
                if (failure) choice.failures.push(explain(failure, before, reading));
                else if (nearly < 0) nearly = index;
                return failure === null && isExact(reading);
            });
            const fitting = exact < 0 ? nearly : exact;
            if (controller.isApplied(feature)) controller.cleanup(feature);
            if (fitting > 0) {
                choice.remaining = [remaining[fitting], ...remaining.slice(fitting + 1), ...remaining.slice(0, fitting)];
            }
        }

        // The next setting that applies. The others may still do so later.
        const findNext = (snapshot) =>
            choice.remaining.find((setting) => policy.plan(snapshot, choice.values, setting) !== null);

        // Applies the next setting and judges it once more after the page had the
        // chance to adapt, but before this frame is painted. One that does not fit
        // is undone right there, so it is never seen. Each is used at most once.
        function tryNext(snapshot) {
            const setting = findNext(snapshot);
            const remaining = choice.remaining.filter((other) => other !== setting);
            const values = setting ? policy.plan(snapshot, choice.values, setting) : null;
            if (!values && choice.failure) {
                dropSetting(snapshot, choice.failure);
                return;
            }
            const outcome = values ? write(snapshot, values) : { state: 'BLOCKED', reason: 'not-needed' };
            if (!isWritten(outcome)) {
                choice = null;
                endRecheck(snapshot, outcome.reason);
                report(outcome.state, outcome.reason);
                return;
            }
            Object.assign(choice, { values, remaining });
            const decide = lifecycle.guard(() => {
                choice.cancel = null;
                const { reading, failure } = judge(snapshot, choice.before, values);
                if (failure) {
                    tell(() => onStage?.('after', reading, failure, setting.name));
                    choice.values = policy.learn(values, reading);
                    choice.failures.push(explain(failure, choice.before, reading));
                    dropSetting(snapshot, failure);
                    return;
                }
                const { before, condition } = choice;
                trial = { values, remaining, confirmed: false, before, condition };
                choice = null;
                report('APPLIED', 'unconfirmed');
                arm(snapshot); // check that it lasts
            });
            choice.cancel = adapter.beforeNextPaint(policy.toOperations(values)[0].target, decide);
            if (!choice.cancel) decide(); // no way to wait for the page
        }

        function dropSetting(snapshot, failure) {
            if (controller.isApplied(feature)) controller.cleanup(feature);
            // The next one gets a frame of its own, from a new measurement.
            choice.failure = failure;
            if (findNext(snapshot) && lifecycle.requestMeasure('settle-check')) return;
            const { condition, before, failures } = choice;
            choice = null;
            giveUp(snapshot, condition, failure, before, failures);
        }

        // Nothing is applied any more, and it will not start here again, unless the
        // page has improved in what was the cause. before: the page without it.
        function giveUp(snapshot, condition, failure, before = null, failures = []) {
            failedTrials += 1;
            hasWorked = false;
            rejected = condition;
            lastFailure = failure;
            const page = before ?? (policy.describeCause ? readNow(snapshot) : null);
            cause = page && failures.length ? policy.describeCause?.(page, failures) ?? null : null;
            endRecheck(page ?? snapshot, failure);
            report('RELEASED', failure);
            // One reading without it. Nothing may have moved, so no event would
            // cause one.
            if (rejected !== null) {
                isUndone = true;
                arm(snapshot);
            }
        }

        const isForeign = (block) => Boolean(block && policy.isForeign?.(block));

        function cancelChoice() {
            choice?.cancel?.();
            choice = null;
        }

        const isWaiting = () => Boolean(policy.needs) && !controller.isApplied(policy.needs);

        function start(snapshot, isSettledStart = true) {
            isDue = false;
            tell(() => onStage?.('before', snapshot, null)); // may still read the page
            const condition = policy.describeCondition?.(snapshot) ?? null;
            if (policy.SETTINGS) {
                choice = {
                    values: null, remaining: policy.SETTINGS, before: snapshot, condition, failure: null, failures: [], cancel: null
                };
                rankSettings(snapshot);
                tryNext(snapshot);
                return;
            }
            const values = policy.plan(snapshot, null);
            const { state, reason } = write(snapshot, values);
            if (!isWritten({ state })) {
                report(state, reason);
                return;
            }
            trial = { values, remaining: [], confirmed: false, before: snapshot, condition, isNewHere: Boolean(policy.settlesWithPart) && !isSettledStart };
            report('APPLIED', 'unconfirmed');
            arm(snapshot); // check that it took effect
        }

        // The content changed after the setting had been accepted. The others are
        // judged as the page is now; without one that fits it is undone at once.
        function chooseAgain(snapshot, failure) {
            const { values, remaining, before, condition } = trial;
            trial = null;
            disarm();
            choice = {
                values: policy.learn(values, snapshot), remaining, before, condition, failure,
                failures: [explain(failure, before, snapshot)], cancel: null
            };
            rankSettings(snapshot);
            if (findNext(snapshot)) {
                report('CHANGED', failure);
                tryNext(snapshot);
            } else dropSetting(snapshot, failure);
        }

        // A confirmed setting does not serve the page any more. Within this task: what
        // the page is like without it, and which setting fits now. When none does,
        // the one from before stays, unless it does harm. Only that is ever painted.
        function chooseOther(snapshot, trigger) {
            const { values: former, condition } = trial;
            const previous = policy.findFailure(snapshot, { ...trial, confirmed: false });
            startRecheck(snapshot, trigger, previous);
            controller.cleanup(feature);
            const before = readNow(snapshot);
            if (!before) {
                trial = null;
                giveUp(snapshot, condition, 'unreadable');
                return;
            }
            tell(() => onStage?.('before', before, null));
            const failures = [];
            let known = policy.renew(before);
            let nearly = null; // the first one that fits within the tolerance
            // Written by now. Once more after the page had the chance to adapt.
            const accept = (values) => {
                trial = { values, remaining: [], confirmed: false, before, condition, former, cancel: null };
                report('CHANGED', trigger);
                trial.cancel = adapter.beforeNextPaint(policy.toOperations(values)[0].target, lifecycle.guard(() => {
                    trial.cancel = null;
                    const last = judgeAgain(snapshot, before, values);
                    if (!last.failure) return;
                    tell(() => onStage?.('after', last.reading, last.failure, values.setting.name));
                    const failures = [explain(last.failure, before, last.reading)];
                    // The page has changed since it was measured, so nothing can be
                    // written now, only undone. The former one follows in the next frame.
                    controller.cleanup(feature);
                    returning = { trial, failure: last.failure, failures };
                    trial = null;
                    if (!lifecycle.requestMeasure('settle-check')) {
                        returning = null;
                        giveUp(snapshot, condition, last.failure, before, failures);
                    }
                }));
                arm(snapshot);
            };
            for (const setting of policy.SETTINGS) {
                const values = policy.plan(before, known, setting);
                if (!values || !isWritten(write(snapshot, values))) continue;
                const { reading, failure } = judgeAgain(snapshot, before, values);
                if (!failure && isExact(reading)) {
                    accept(values);
                    return;
                }
                if (!failure) {
                    nearly ??= values;
                    known = values;
                    continue;
                }
                tell(() => onStage?.('after', reading, failure, setting.name));
                known = policy.learn(values, reading);
                failures.push(explain(failure, before, reading));
            }
            if (nearly && isWritten(write(snapshot, nearly))) {
                accept(nearly);
                return;
            }
            trial = { values: former, remaining: [], confirmed: true, before, condition, former, cancel: null };
            returnToFormer(snapshot, previous ?? 'no-setting-fits', failures);
        }

        // It stays only when it is better than nothing for the page as it is now. An
        // earlier reading would not tell: the content may have changed since then.
        function returnToFormer(snapshot, failure, failures) {
            const { former, condition } = trial;
            trial.cancel?.();
            if (controller.isApplied(feature)) controller.cleanup(feature);
            const before = readNow(snapshot);
            const isBack = before !== null && isWritten(write(snapshot, former));
            const { reading, failure: left } = isBack ? judgeAgain(snapshot, before, former)
                : { reading: null, failure: before ? 'not-written' : 'unreadable' };
            const block = left && policy.findKeepBlock(left, before, reading);
            if (block) {
                trial = null;
                if (controller.isApplied(feature)) controller.cleanup(feature);
                giveUp(snapshot, condition, block, before, failures);
                return;
            }
            trial = {
                values: former, remaining: [], confirmed: true, before, condition, cancel: null, isKept: left !== null,
                memory: policy.remember(reading, left ? policy.describeUnfit(reading) : null)
            };
            endRecheck(reading, left ? `kept:${failure}` : 'kept');
            report('APPLIED', left ? 'kept-too-wide' : 'confirmed');
            arm(snapshot);
        }

        function keep(snapshot, settled) {
            const values = policy.plan(snapshot, trial.values);
            if (!values) {
                endTrial('not-needed', false);
                return;
            }
            const { state, reason } = write(snapshot, values);
            if (state === 'APPLIED') {
                trial.values = values;
                arm(snapshot);
                return;
            }
            if (state !== 'UNCHANGED') {
                endTrial(`${state}:${reason}`);
                return;
            }
            let found = null;
            if (settled && trial.confirmed && trial.memory) {
                found = policy.findRecurrence(snapshot, trial.memory, trial.isKept);
                if (found?.isOurs && rechecks < MAX_RECHECKS) {
                    chooseOther(snapshot, found.trigger);
                    return;
                }
                // What is only less good than it could be is no reason to withdraw it.
                if (found?.isOurs && !found.isMinor) {
                    // No more choices, so nothing tells that it is better than nothing.
                    const { condition } = trial;
                    trial = null;
                    controller.cleanup(feature);
                    giveUp(snapshot, condition, found.trigger);
                    return;
                }
                trial.memory = policy.follow(snapshot, trial.memory);
                const next = found && `${found.trigger}|${found.reason}|${snapshot.overflow.document.scrollWidth}`;
                if (next && next !== ignored) {
                    tell(() => onRecheck?.('ignored', { trigger: found.trigger, result: found.reason }, snapshot));
                }
                ignored = next;
            }
            if (trial.isNewHere) {
                if (!settled) return;
                trial.isNewHere = false;
                arm(snapshot);
                return;
            }
            // A setting that is known not to fit does not wait for the check.
            const isChosen = Boolean(policy.SETTINGS) && !trial.confirmed;
            if (!settled && !isChosen) return;
            const verdict = policy.findFailure(snapshot, trial);
            const failure = trial.former ? findOwn(verdict, snapshot) : verdict;
            // It stays although the page is too wide, because nothing fits better.
            if (settled) trial.isKept = found?.reason === 'no-room-as-before';
            if (failure || settled) {
                tell(() => onStage?.('after', snapshot, failure ?? (trial.isKept ? 'kept-too-wide' : null), values.setting?.name ?? null));
            }
            if (failure && trial.former) returnToFormer(snapshot, failure, [explain(failure, trial.before, snapshot)]);
            else if (failure && isChosen) chooseAgain(snapshot, failure);
            else if (failure) {
                const { condition, before } = trial;
                const failures = [explain(failure, before, snapshot)];
                trial = null;
                controller.cleanup(feature);
                giveUp(snapshot, condition, failure, null, failures);
            } else if (settled) {
                if (!trial.confirmed && policy.remember) trial.memory = policy.remember(snapshot);
                trial.confirmed = true;
                trial.former = null;
                hasWorked = true;
                failedTrials = 0;
                rejected = null;
                cause = null;
                endRecheck(snapshot, 'confirmed');
                report('APPLIED', trial.isKept ? 'kept-too-wide' : 'confirmed');
            }
        }

        function onResult({ snapshot, featureApplicability, eligibility }) {
            const settled = isSettled;
            isSettled = false;
            // The context notification before this result has already stopped it.
            if (featureApplicability[feature] !== 'APPLICABLE') return;
            const { state, reason } = eligibility[feature];
            const block = state === 'ELIGIBLE' ? null : reason;
            if (snapshot.targetBinding === 'MATCH') followPart(snapshot);
            if (choice) {
                const startBlock = block ?? policy.findStartBlock(snapshot);
                const isUnjudged = Boolean(choice.cancel); // the page had no layout to wait for
                if (isUnjudged) {
                    choice.cancel();
                    choice.cancel = null;
                    if (controller.isApplied(feature)) controller.cleanup(feature);
                }
                if (!startBlock && !isUnjudged) {
                    tryNext(snapshot);
                    return;
                }
                // The page changed meanwhile: from the start, but not forever.
                cancelChoice();
                endRecheck(snapshot, 'interrupted');
                if (!isForeign(block)) {
                    failedTrials += 1;
                    isInterrupted = Boolean(block);
                }
            }
            if (returning) {
                const { failure, failures } = returning;
                if (!block) trial = returning.trial;
                returning = null;
                if (trial) returnToFormer(snapshot, failure, failures);
                else endRecheck(snapshot, block);
            }
            // Between two videos nothing is known about the page, so nothing speaks against it.
            if (trial && isLasting && snapshot.targetBinding !== 'MATCH' && controller.isApplied(feature)) return;
            if (trial && !block && isWaiting() && controller.isApplied(feature)) endTrial(WAITS, false);
            // The controller has already undone what is blocked or was replaced.
            if (trial && (block || !controller.isApplied(feature))) {
                const isCounted = !trial.confirmed && !isForeign(block);
                isInterrupted = Boolean(block) && isCounted;
                endTrial(block ?? 'target-replaced', isCounted);
            } else if (settled && isInterrupted) {
                // Still blocked although the correction is gone, so the correction
                // was not the cause. Only that one failure is taken back.
                if (block && policy.isOrdinaryPause(snapshot, block)) failedTrials -= 1;
                else if (block && policy.describeCause && rechecks < MAX_RECHECKS) {
                    // A page that is still loading. A slow reaction looks the same,
                    // so this has an end.
                    rechecks += 1;
                    failedTrials -= 1;
                }
                isInterrupted = false;
            }
            if (settled && isUndone) {
                isUndone = false;
                tell(() => onStage?.('withdrawn', snapshot, block));
            }
            const startBlock = block || trial ? null : policy.findStartBlock(snapshot);
            if (settled && !block && !trial && rejected === null) tell(() => onStartCheck?.(snapshot, startBlock));
            const next = `${policy.describeSituation(snapshot)}|${block}|${startBlock}|${Boolean(trial)}`;
            // A settled measurement never asks for another one by itself.
            const more = rejected !== null || trial?.confirmed ? policy.describeDetail?.(snapshot) ?? null : null;
            const isOtherDetail = more !== null && detail !== null && more !== detail;
            if ((next !== situation || isOtherDetail) && !settled) arm(snapshot);
            situation = next;
            detail = more;
            react(snapshot, settled, block, startBlock);
            if (settled) checkQuietly(snapshot, block ?? startBlock);
            // From here on it is compared, beginning with this measurement.
            if (detail === null && trial?.confirmed) detail = policy.describeDetail?.(snapshot) ?? null;
        }

        function react(snapshot, settled, block, startBlock) {
            if (trial) {
                keep(snapshot, settled);
                return;
            }
            if (block || startBlock) {
                isDue = false;
                if (last.state !== 'RELEASED' || last.reason !== block) report('BLOCKED', block ?? startBlock);
                return;
            }
            if (isWaiting()) {
                isDue ||= settled;
                if (last.state !== 'RELEASED' || last.reason !== WAITS) report('BLOCKED', WAITS);
                return;
            }
            const isRejected = rejected !== null && rejected === policy.describeCondition(snapshot);
            if (isRejected || failedTrials >= MAX_FAILED_TRIALS) {
                const trigger = cause && rechecks < MAX_RECHECKS ? policy.findImprovement(snapshot, cause) : null;
                if (trigger && settled) {
                    startRecheck(snapshot, trigger, lastFailure);
                    start(snapshot);
                } else if (trigger && timer !== null) report('WAITING', 'settling');
                else report('STOPPED', isRejected ? 'failed-here-before' : 'did-not-last');
            } else if (settled || isDue || policy.isStanding || (policy.resumes && hasWorked)) start(snapshot, settled);
            else if (timer !== null) report('WAITING', 'settling');
        }

        // Undoes everything and forgets what happened in this scope.
        function stop(reason) {
            disarm();
            cancelChoice();
            returning = null;
            isSettled = false;
            situation = null;
            detail = null;
            cause = null;
            lastFailure = null;
            rechecks = 0;
            ignored = null;
            endRecheck(null, reason);
            if (trial) endTrial(reason);
            else if (controller.isApplied(feature)) controller.cleanup(feature);
            failedTrials = 0;
            isInterrupted = false;
            rejected = null;
            isUndone = false;
            part = null;
            renewals = 0;
            isDue = false;
            hasWorked = false;
            report('INACTIVE', reason);
        }

        // The next video of the same watch page: it is checked again there.
        function goOn() {
            disarm();
            isSettled = false;
            situation = null;
            detail = null;
        }

        const unsubscribe = lifecycle.subscribe({
            // Leaving the scope does not wait for the next measurement.
            context(status) {
                const reason = findOutOfScope(status);
                followTarget(status, !reason);
                if (reason) stop(reason);
            },
            result: onResult,
            release(detail) {
                if (detail?.isNextVideo && isLasting && trial) goOn();
                else stop('released');
            }
        });

        function destroy() {
            unsubscribe();
            stop('destroyed');
        }

        const getStatus = () => ({ ...last, failedTrials, reportFailures, pending: timer !== null });

        return { destroy, getStatus };
    }

    const api = { SETTLE_MS, MAX_FAILED_TRIALS, createSettledCorrection };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    global.YouTubeNarrowViewSettledCorrection = api;
})(typeof window !== 'undefined' ? window : globalThis);
