import { $ } from '../lib/dom.js';

async function ask() {
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
        $('result').textContent = 'Granted. Close this tab, return to your meeting and press Start.';
        $('retry').hidden = true;
    } catch (err) {
        $('result').textContent = err.name === 'NotFoundError'
            ? 'No microphone found. Connect one, or switch the audio source to "Tab only".'
            : 'Blocked. Allow the microphone from the icon in the address bar, then try again.';
    }
}
$('retry').addEventListener('click', ask);
ask();
