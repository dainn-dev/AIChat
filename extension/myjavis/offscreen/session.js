// One capture session: audio → STT → transcript → overlay / copilot events.

import { openMic, openTab, pump } from '../audio/capture.js';
import { SonioxClient } from '../stt/soniox.js';
import { DeepgramClient } from '../stt/deepgram.js';
import { translate } from '../llm/translate.js';
import { complete, completeStream } from '../llm/client.js';
import { Transcript } from '../lib/transcript.js';
import * as db from '../lib/db.js';
import { presetFor, PLAIN_LABELS } from '../copilot/presets.js';
import { earlyPrompt, suggestPrompt } from '../copilot/prompts.js';
import { gatherItems, selectExcerpts } from '../copilot/excerpts.js';
import { parseSuggestions } from '../copilot/parse.js';
import { EarlyScheduler } from '../copilot/early-scheduler.js';
import { ChangeDetector } from '../vision/change-detector.js';
import { FrameGrabber, maskInRegion } from '../vision/frames.js';
import { readScreen } from '../vision/read.js';
import { SilenceFilter, isSilent } from '../copilot/silence.js';
import { RelayClient } from '../stt/relay.js';
import { api, apiStream, copilotBody, friendlyMessage, planHas } from '../lib/backend.js';

const VISION_TICK_MS = 2000;
const OVERLAY_POLL_MS = 100;
const OVERLAY_WAIT_MS = 2000;
const TICK_MS = 600;
const AUTOSAVE_MS = 15_000;

export class Session {
    constructor({ tabId, tabTitle, streamId, source, settings, emit, onEnded }) {
        this.tabId = tabId;
        this._title = tabTitle;
        this._streamId = streamId;
        this._source = source;
        this._settings = settings;
        this._emit = emit;
        this._onEnded = onEnded;
        this._preset = this._allowedPreset(settings);
        this._startedAt = Date.now();
        this._status = {};
        this._clients = {};
        this._pumps = [];
        this._hold = null; // null | 'auto' | 'manual'
        this._hint = '';
        this._suggestions = [];
        this._summary = '';
        this._frames = null;
        this._region = null; // {x,y,w,h} as fractions of the tab, null = whole tab
        this._detector = new ChangeDetector();
        this._autoReads = []; // timestamps in the last minute
        this._reading = false;
        this._visionAbort = new AbortController();
        this._transcript = new Transcript({
            onSegment: (segment) => this._emit({ type: 'segment', segment: { ...segment } }),
        });
        this._early = new EarlyScheduler({
            fire: (text) => this._fireHint(text),
            cancel: () => this._hintAbort?.abort(),
        });
    }

    /** Through the service, the copilot needs a plan with it. */
    _allowedPreset(settings) {
        const preset = presetFor(settings.copilot);
        return preset && this._service(settings) && !planHas(settings.tier, 'copilot') ? null : preset;
    }

    _service(settings = this._settings) {
        return settings.mode !== 'own';
    }

    get _labels() {
        return this._preset?.labels || PLAIN_LABELS;
    }

    async start() {
        if (this._source !== 'mic') {
            const stream = await openTab(this._streamId, this._settings.vision_mode !== 'off');
            if (stream.getVideoTracks().length) this._frames = new FrameGrabber(stream);
            // Fires when the tab closes or capture is revoked.
            stream.getAudioTracks()[0].onended = () => this.stop();
            await this._addSource('tab', stream, true);
        }
        if (this._source !== 'tab') {
            try {
                await this._addSource('mic', await openMic(), false);
            } catch (err) {
                if (this._source === 'mic') throw new Error(`Microphone unavailable: ${err.message}`);
                this._emit({ type: 'error', message: `Microphone unavailable (${err.message}) — continuing with tab audio only.` });
            }
        }
        if (presetFor(this._settings.copilot) && !this._preset) {
            this._emit({ type: 'error', message: 'The copilot needs the Plus plan or higher. Subtitles run without it.' });
        }
        this._timers = [
            setInterval(() => this._tick(), TICK_MS),
            setInterval(() => this._visionTick(), VISION_TICK_MS),
            setInterval(() => this._save().catch(() => {}), AUTOSAVE_MS),
        ];
        this._emitState();
    }

    async _addSource(source, stream, monitor) {
        const client = this._makeClient(source);
        this._clients[source] = client;
        this._pumps.push(await pump(stream, (pcm) => client.sendAudio(pcm), { monitor }));
        client.connect(this._settings);
    }

    _makeClient(source) {
        const cb = {
            onOriginal: (text, meta) => this._transcript.addOriginal(source, text, meta),
            onTranslation: (text, meta) => this._transcript.addTranslation(source, text, meta),
            onProvisional: (text) => {
                if (text === this._transcript.provisional[source]) return;
                this._transcript.setProvisional(source, text);
                this._emit({ type: 'provisional', source, text });
            },
            onEndpoint: () => this._endpoint(source),
            onStatus: (status) => {
                this._status[source] = status;
                this._emitState();
            },
            onError: (message) => this._emit({ type: 'error', message }),
        };
        if (this._service()) return new RelayClient(cb);
        return this._settings.stt_provider === 'deepgram'
            ? new DeepgramClient(cb, (text) => translate(text, this._settings))
            : new SonioxClient(cb);
    }

    _endpoint(source) {
        // Deepgram utterances close themselves on arrival, so fall back to the
        // latest segment of this source.
        const seg = this._transcript.endpoint(source)
            || this._transcript.segments.findLast((s) => s.source === source);
        if (!seg || seg.id === this._endedId?.[source]) return;
        this._endedId = { ...this._endedId, [source]: seg.id };
        if (source === 'mic') {
            // The user is answering — keep the current hint on screen.
            if (this._hint && !this._hold) this._setHold('auto');
        } else {
            if (this._hold === 'auto') this._setHold(null);
            if (this._earlyOn()) this._early.endpoint(seg.original);
        }
    }

    _earlyOn() {
        return this._preset && this._settings.early_suggestions && !this._hold && !this._stopping;
    }

    _tick() {
        const live = this._transcript.liveText('tab');
        if (live && this._hold === 'auto') this._setHold(null);
        if (live && this._earlyOn()) this._early.observe(live);
    }

    // ── Copilot ──────────────────────────────────────────────

    async _context(query) {
        const docs = await db.getAll('documents');
        return selectExcerpts(query, gatherItems(this._preset, docs, this._settings), {
            summary: this._preset.hasProfile ? this._settings.profile_summary : '',
        });
    }

    async _fireHint(question) {
        const abort = new AbortController();
        this._hintAbort = abort;
        const preset = this._preset;
        // The service drops silent answers itself.
        const filter = preset.mayBeSilent && !this._service() ? new SilenceFilter() : null;
        let shown = '';
        const show = (text, done) => {
            this._hint = text;
            this._emit({ type: 'hint', text, done });
        };
        try {
            const x = {
                question,
                recent: this._transcript.recentLines(6, this._labels),
                context: await this._context(question),
            };
            const onDelta = (d) => {
                const text = filter ? filter.push(d) : d;
                if (!text || abort.signal.aborted) return;
                shown += text;
                show(shown, false);
            };
            let full;
            if (this._service()) {
                await apiStream('/v1/live/hints', copilotBody(preset, this._settings, x), {
                    signal: abort.signal,
                    onEvent: (e) => { if (typeof e.delta === 'string') onDelta(e.delta); },
                });
                full = shown;
            } else {
                full = await completeStream(this._settings, earlyPrompt(preset, this._settings, x), {
                    signal: abort.signal, onDelta,
                });
            }
            if (!abort.signal.aborted && !isSilent(full) && full.trim()) show(full.trim(), true);
        } catch (err) {
            if (!abort.signal.aborted) this._emit({ type: 'error', message: `Hint failed: ${err.message}` });
        } finally {
            // An aborted request was already released by the scheduler.
            if (this._hintAbort === abort && !abort.signal.aborted) this._early.done();
        }
    }

    async suggest(draft = '') {
        if (!this._preset) throw new Error('Turn the copilot on first.');
        const question = this._transcript.liveText('tab')
            || this._transcript.segments.findLast((s) => s.source === 'tab')?.original.trim() || '';
        const x = {
            question,
            draft: draft.trim(),
            recent: this._transcript.recentLines(8, this._labels),
            context: await this._context(`${question} ${draft}`),
        };
        if (this._service()) {
            const res = await api('/v1/live/suggest', copilotBody(this._preset, this._settings, x));
            this._suggestions = res.suggestions;
        } else {
            const raw = await complete(this._settings, suggestPrompt(this._preset, this._settings, x), { maxTokens: 800 });
            this._suggestions = parseSuggestions(raw, this._settings.suggestion_type);
        }
        this._emit({ type: 'suggestions', items: this._suggestions });
    }

    /** Keep a summary made by the panel; `id` guards against a newer session. */
    setSummary(id, text) {
        if (id !== this._startedAt || this._stopping) return false;
        this._summary = text;
        return true;
    }

    setHold(on) {
        this._setHold(on ? 'manual' : null);
    }

    _setHold(hold) {
        this._hold = hold;
        if (hold) {
            this._hintAbort?.abort();
            this._early.done();
        }
        this._emitState();
    }

    // ── Screen reading ───────────────────────────────────────

    _overlay(action) {
        return chrome.runtime.sendMessage({ to: 'sw', type: 'overlay', tabId: this.tabId, action })
            .then((r) => r?.result ?? null, () => null);
    }

    _visionAllowed() {
        return !this._service() || planHas(this._settings.tier, 'vision');
    }

    async _visionTick() {
        if (!this._visionAllowed()) return;
        if (!this._frames || this._settings.vision_mode !== 'auto' || this._reading || this._ticking || this._stopping) return;
        this._ticking = true;
        try {
            const mask = maskInRegion(await this._overlay('rect'), this._region);
            if (this._reading || !this._detector.push(this._frames.grid(this._region), mask)) return;
            const now = Date.now();
            this._autoReads = this._autoReads.filter((t) => t > now - 60_000);
            if (this._autoReads.length >= this._settings.vision_per_minute) return; // retried on a later tick
            this._autoReads.push(now);
            this._detector.accept();
            await this.readScreen();
        } catch (err) {
            if (!this._stopping && this._frames) this._emit({ type: 'error', message: `Screen reading: ${err.message}` });
        } finally {
            this._ticking = false;
        }
    }

    /** Frames lag behind the page; wait until the subtitles left the picture. */
    async _overlayGone(rect, before) {
        const sleep = () => new Promise((r) => setTimeout(r, OVERLAY_POLL_MS));
        for (let waited = 0; waited < OVERLAY_WAIT_MS; waited += OVERLAY_POLL_MS) {
            await sleep();
            const now = this._frames.grid(rect);
            const changed = now.reduce((n, v, i) => n + (Math.abs(v - before[i]) > 8), 0);
            if (changed > now.length * 0.3) return sleep();
        }
    }

    /** @returns {Promise<boolean>} false when there was nothing to read */
    async readScreen() {
        if (!this._visionAllowed()) throw new Error(friendlyMessage('UPGRADE_REQUIRED', '', { required_tier: 'plus' }));
        if (!this._frames) throw new Error('Screen reading needs tab audio. Enable it in Settings, then press ▶ again.');
        if (this._reading) throw new Error('Already reading the screen…');
        this._reading = true;
        this._emitState();
        try {
            const rect = await this._overlay('rect');
            const before = rect && this._frames.grid(rect);
            const hidden = await this._overlay('hide');
            let image;
            try {
                if (hidden && before) await this._overlayGone(rect, before);
                image = await this._frames.jpegDataUrl(this._region);
            } finally {
                if (hidden) this._overlay('show');
            }
            const text = await readScreen(image, this._settings, this._visionAbort.signal);
            if (text && !this._stopping) this._transcript.addScreen(text);
            return Boolean(text);
        } finally {
            this._reading = false;
            if (!this._stopping) this._emitState();
        }
    }

    setRegion(region) {
        this._region = region;
        this._detector = new ChangeDetector();
        this._emitState();
    }

    // ── State ────────────────────────────────────────────────

    _state() {
        return {
            running: true, tabId: this.tabId, title: this._title, startedAt: this._startedAt,
            status: this._status, hold: this._hold, copilot: this._preset?.id || 'off', labels: this._labels,
            vision: { ready: Boolean(this._frames), reading: this._reading, region: Boolean(this._region) },
            display: {
                enabled: this._settings.overlay_enabled, opacity: this._settings.overlay_opacity,
                fontSize: this._settings.font_size, maxLines: this._settings.max_lines,
                showOriginal: this._settings.show_original,
            },
        };
    }

    _emitState() {
        this._emit({ type: 'state', state: this._state() });
    }

    snapshot() {
        return {
            state: this._state(), segments: this._transcript.segments,
            provisional: this._transcript.provisional, hint: this._hint, suggestions: this._suggestions,
            summary: this._summary,
        };
    }

    /** Display, language-of-answer and copilot changes apply live; STT options on next start. */
    updateSettings(settings) {
        if (settings.vision_mode !== this._settings.vision_mode) this._detector = new ChangeDetector();
        this._settings = settings;
        const preset = this._allowedPreset(settings);
        if (preset !== this._preset) {
            this._hintAbort?.abort();
            this._early.done();
            this._preset = preset;
        }
        this._emitState();
    }

    async _save() {
        const segments = this._transcript.serialize();
        if (!segments.length) return;
        const id = this._startedAt;
        await db.put('sessions', {
            id, title: this._title, startedAt: id, endedAt: Date.now(),
            copilot: this._preset?.id || 'off', segments, review: null, summary: this._summary,
        });
    }

    dispose() {
        this._timers?.forEach(clearInterval);
        this._hintAbort?.abort();
        this._visionAbort.abort();
        this._pumps.forEach((p) => p.stop());
        Object.values(this._clients).forEach((c) => c.close().catch(() => {}));
    }

    stop() {
        this._stopping ??= this._stop();
        return this._stopping;
    }

    async _stop() {
        this._timers?.forEach(clearInterval);
        this._hintAbort?.abort();
        this._visionAbort.abort();
        this._pumps.forEach((p) => p.stop());
        await Promise.allSettled(Object.values(this._clients).map((c) => c.close()));
        try {
            await this._save();
        } catch (err) {
            this._emit({ type: 'error', message: `Could not save the session: ${err.message}` });
        }
        this._emit({ type: 'state', state: { running: false, tabId: this.tabId } });
        this._onEnded();
    }
}
