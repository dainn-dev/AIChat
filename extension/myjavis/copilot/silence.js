/** What a meeting hint answers when nothing is directed at the user. */
export const SILENCE_TOKEN = 'NONE';

export function isSilent(full) {
    return full.trim().replace(/[.!]+$/, '').toUpperCase() === SILENCE_TOKEN;
}
