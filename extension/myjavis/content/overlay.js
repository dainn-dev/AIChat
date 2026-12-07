// Subtitle overlay, injected into the captured tab. Classic script; the
// shadow root keeps page CSS out and `popover` puts it above fullscreen video.
(() => {
    const ID = 'myjavis-overlay';
    document.getElementById(ID)?.remove();
    globalThis.__myjavisDetach?.();

    const host = document.createElement('div');
    host.id = ID;
    host.popover = 'manual';
    host.style.cssText = 'all:initial;position:fixed;inset:auto;left:50%;bottom:8%;transform:translateX(-50%);'
        + 'display:none;width:min(900px,86vw);margin:0;padding:0;border:0;background:none;overflow:visible;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
        .box { font: 22px/1.4 system-ui, sans-serif; color: #fff; border-radius: 12px; padding: 10px 16px; cursor: move;
               user-select: none; position: relative; text-align: center; overflow-wrap: anywhere; }
        .box:empty { display: none; }
        .orig { opacity: .7; font-size: .7em; }
        .live { opacity: .6; font-style: italic; }
        .line.mic .tr { color: #9fe3b4; }
        button { position: absolute; top: 4px; right: 8px; background: none; border: 0; color: #fff; opacity: 0;
                 font-size: 16px; cursor: pointer; }
        .box:hover button, button:focus-visible { opacity: .8; }
        button.pop { right: 34px; }`;
    const box = document.createElement('div');
    box.className = 'box';
    const lines = document.createElement('div');
    const close = document.createElement('button');
    close.textContent = '×';
    close.title = 'Hide subtitles on this page';
    const pop = document.createElement('button');
    pop.className = 'pop';
    pop.textContent = '⧉';
    pop.title = 'Pop out into a floating window (drag it to any screen)';
    // Needs Chrome 116+, a secure page and the top frame.
    const canPop = 'documentPictureInPicture' in window && window === window.top;
    pop.style.display = canPop ? '' : 'none';
    box.append(lines, pop, close);
    root.append(style, box);
    document.documentElement.append(host);

    let display = { enabled: true, opacity: 0.8, fontSize: 22, maxLines: 3, showOriginal: true };
    let hidden = false;
    let segments = [];
    const provisional = { tab: '', mic: '' };

    function el(cls, text) {
        const d = document.createElement('div');
        d.className = cls;
        d.textContent = text;
        return d;
    }

    // Long segments show their tail only.
    const tail = (t) => (t.length > 220 ? `…${t.slice(-220)}` : t);

    const liveTexts = () => Object.values(provisional).filter((t) => t.trim());

    let pip = null;

    function render() {
        if (pip) {
            host.style.display = 'none';
            renderLines();
            if (!display.enabled) lines.replaceChildren();
            pip.document.documentElement.scrollTop = pip.document.documentElement.scrollHeight;
            return;
        }
        const show = display.enabled && !hidden && (segments.length || liveTexts().length);
        host.style.display = show ? 'block' : 'none'; // `all:initial` disables the UA popover rule
        if (!show) {
            if (host.matches(':popover-open')) host.hidePopover();
            return;
        }
        renderLines();
        if (!host.matches(':popover-open') && host.isConnected) host.showPopover();
    }

    function renderLines() {
        box.style.background = pip ? 'none' : `rgba(12,14,20,${display.opacity})`;
        box.style.fontSize = `${display.fontSize}px`;
        lines.replaceChildren();
        for (const s of segments.slice(-display.maxLines)) {
            const row = el(`line ${s.source}`, '');
            if (display.showOriginal || !s.translation) row.append(el('orig', tail(s.original)));
            if (s.translation) row.append(el('tr', tail(s.translation)));
            lines.append(row);
        }
        if (display.showOriginal) for (const t of liveTexts()) lines.append(el('orig live', tail(t)));
    }

    // Screen reading: keep our own subtitles out of the picture.
    let showTimer;
    const overlayActions = {
        rect() {
            const r = host.getBoundingClientRect();
            return r.width ? { x: r.left / innerWidth, y: r.top / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight } : null;
        },
        hide() {
            if (!host.getBoundingClientRect().width) return false;
            host.style.opacity = '0';
            showTimer = setTimeout(overlayActions.show, 4000); // in case `show` never comes
            return true;
        },
        show() {
            clearTimeout(showTimer);
            host.style.opacity = '';
            return true;
        },
    };

    let cancelPick = null;

    /** Let the user drag a rectangle; resolves to tab fractions, or null if cancelled. */
    function pickRegion() {
        return new Promise((resolve) => {
            const shade = document.createElement('div');
            shade.popover = 'manual';
            shade.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;'
                + 'background:rgba(0,0,0,.35);cursor:crosshair;z-index:2147483647;touch-action:none;';
            const sel = document.createElement('div');
            sel.style.cssText = 'all:initial;position:fixed;border:2px solid #7c93ff;background:rgba(124,147,255,.2);pointer-events:none;';
            const tip = document.createElement('div');
            tip.textContent = 'Drag over the slide or diagram. Press Esc to cancel.';
            tip.style.cssText = 'all:initial;position:fixed;top:16px;left:50%;transform:translateX(-50%);background:#0c0e14;color:#fff;'
                + 'font:15px system-ui,sans-serif;padding:8px 14px;border-radius:8px;pointer-events:none;';
            shade.append(sel, tip);
            document.documentElement.append(shade);
            shade.showPopover();
            let from = null;
            let box4 = null;
            shade.addEventListener('pointerdown', (e) => {
                from = [e.clientX, e.clientY];
                shade.setPointerCapture(e.pointerId);
            });
            shade.addEventListener('pointermove', (e) => {
                if (!from) return;
                const x2 = Math.max(0, Math.min(innerWidth, e.clientX));
                const y2 = Math.max(0, Math.min(innerHeight, e.clientY));
                const [x, y] = [Math.min(from[0], x2), Math.min(from[1], y2)];
                box4 = [x, y, Math.abs(x2 - from[0]), Math.abs(y2 - from[1])];
                Object.assign(sel.style, { left: `${x}px`, top: `${y}px`, width: `${box4[2]}px`, height: `${box4[3]}px` });
            });
            const onKey = (e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                e.stopImmediatePropagation();
                cancelPick();
            };
            const finish = () => {
                cancelPick = null;
                window.removeEventListener('keydown', onKey, true);
                shade.remove();
                const ok = box4 && box4[2] > 30 && box4[3] > 30;
                resolve(ok ? {
                    x: box4[0] / innerWidth, y: box4[1] / innerHeight, w: box4[2] / innerWidth, h: box4[3] / innerHeight,
                } : null);
            };
            cancelPick = () => { box4 = null; finish(); };
            window.addEventListener('keydown', onKey, true);
            shade.addEventListener('pointerup', finish);
            shade.addEventListener('pointercancel', () => cancelPick?.());
        });
    }

    function onMessage(msg, sender, reply) {
        if (sender.id !== chrome.runtime.id || msg?.to !== 'ui') return;
        if (msg.type === 'overlay') return reply(overlayActions[msg.action]?.() ?? null);
        if (msg.type === 'cancel-pick') return reply(cancelPick?.() ?? null);
        if (msg.type === 'pick-region') {
            cancelPick?.();
            pickRegion().then(reply);
            return true;
        }
        if (msg.type === 'state') {
            if (!msg.state.running) return detach();
            display = msg.state.display;
        } else if (msg.type === 'segment') {
            if (msg.segment.source === 'screen') return;
            const i = segments.findIndex((s) => s.id === msg.segment.id);
            if (i >= 0) segments[i] = msg.segment;
            else segments = [...segments, msg.segment].slice(-20);
        } else if (msg.type === 'provisional') {
            provisional[msg.source] = msg.text;
        }
        render();
    }

    // Move the subtitles into an always-on-top window; closing it moves them back.
    async function popOut() {
        if (pip) return;
        let win;
        try {
            win = await window.documentPictureInPicture.requestWindow({ width: 760, height: 220 });
        } catch (err) {
            console.warn('[Chippi] pop-out failed:', err.message);
            return;
        }
        if (!host.isConnected) return win.close(); // the session ended meanwhile
        // Constructed sheet: not subject to the page's style-src CSP.
        const sheet = new win.CSSStyleSheet();
        sheet.replaceSync(`${style.textContent}
            html { background: #0c0e14; } body { margin: 0; } .box { cursor: default; border-radius: 0; }
            button { display: none; }`);
        win.document.adoptedStyleSheets = [sheet];
        win.document.title = 'Chippi Assistant subtitles';
        win.document.body.append(box);
        win.addEventListener('pagehide', () => {
            pip = null;
            if (!host.isConnected) return;
            root.append(box);
            render();
        }, { once: true });
        pip = win;
        render();
    }

    // Re-enter the top layer so we stay above the fullscreen element.
    function onFullscreen() {
        if (!host.matches(':popover-open')) return;
        host.hidePopover();
        host.showPopover();
    }

    function detach() {
        cancelPick?.();
        chrome.runtime?.onMessage.removeListener(onMessage);
        document.removeEventListener('fullscreenchange', onFullscreen);
        host.remove();
        pip?.close();
    }

    pop.addEventListener('click', popOut);
    close.addEventListener('click', () => { hidden = true; render(); });
    box.addEventListener('pointerdown', (e) => {
        if (pip || e.target.tagName === 'BUTTON') return;
        const r = host.getBoundingClientRect();
        const dx = e.clientX - r.left;
        const dy = e.clientY - r.top;
        box.setPointerCapture(e.pointerId);
        const move = (m) => {
            const x = Math.max(0, Math.min(innerWidth - r.width, m.clientX - dx));
            const y = Math.max(0, Math.min(innerHeight - 40, m.clientY - dy));
            Object.assign(host.style, { left: `${x}px`, top: `${y}px`, bottom: 'auto', transform: 'none' });
        };
        box.addEventListener('pointermove', move);
        box.addEventListener('lostpointercapture', () => box.removeEventListener('pointermove', move), { once: true });
    });

    chrome.runtime.onMessage.addListener(onMessage);
    document.addEventListener('fullscreenchange', onFullscreen);
    globalThis.__myjavisDetach = detach;
})();
