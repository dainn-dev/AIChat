import { api, languages } from '../lib/backend.js';

/**
 * Reads one screen frame through the Chippi service (/v1/live/vision).
 * @returns {Promise<string>} description, or '' when there is nothing to read
 */
export async function readScreen(imageUrl, settings, signal) {
    const res = await api('/v1/live/vision', { image: imageUrl, language: languages(settings).reading }, { signal });
    return res.text.trim();
}
