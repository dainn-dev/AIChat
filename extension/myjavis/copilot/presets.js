export const PRESETS = {
    interview: {
        id: 'interview',
        labels: { tab: 'Interviewer', mic: 'Candidate', screen: 'Screen' },
        docs: [{ type: 'cv', label: 'CV' }, { type: 'jd', label: 'JD' }],
        hasProfile: true,
        review: 'scored',
        mayBeSilent: false,
    },
    meeting: {
        id: 'meeting',
        labels: { tab: 'Others', mic: 'Me', screen: 'Screen' },
        docs: [{ type: 'brief', label: 'BRIEF' }, { type: 'agenda', label: 'AGENDA' }],
        hasProfile: false,
        review: 'minutes',
        mayBeSilent: true,
    },
};

/** Labels for sessions without a copilot. */
export const PLAIN_LABELS = { tab: 'Tab', mic: 'Me', screen: 'Screen' };

export function presetFor(id) {
    return PRESETS[id] || null;
}
