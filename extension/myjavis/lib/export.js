function stamp(ms) {
    const p = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');
    return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

/** @param {'original'|'translation'|'both'} mode */
export function toSrt(segments, mode = 'both') {
    const rows = segments.filter((s) => s.source !== 'screen').map((s) => {
        const parts = mode === 'both' ? [s.original, s.translation] : [s[mode]];
        return { s, text: parts.map((t) => (t || '').trim()).filter(Boolean).join('\n') };
    }).filter((r) => r.text);
    return rows.map(({ s, text }, i) =>
        `${i + 1}\n${stamp(s.startMs)} --> ${stamp(Math.max(s.endMs, s.startMs + 1000))}\n${text}\n`).join('\n');
}

export function toText(segments, labels) {
    return segments.map((s) => {
        const head = `[${stamp(s.startMs).slice(0, 8)}] ${labels[s.source]}: ${s.original.trim()}`;
        return s.translation ? `${head}\n    → ${s.translation.trim()}` : head;
    }).join('\n');
}
