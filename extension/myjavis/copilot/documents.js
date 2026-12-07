// Text extraction from uploaded PDF / DOCX / TXT files.

import { unzipSync, strFromU8 } from '../vendor/fflate.mjs';
import { chunkText } from './excerpts.js';

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_XML_BYTES = 50 * 1024 * 1024; // zip-bomb guard
const MAX_CHARS = 200_000;

const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function unescapeXml(s) {
    return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
        if (e[0] !== '#') return ENTITIES[e] ?? m;
        const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return code <= 0x10ffff ? String.fromCodePoint(code) : m;
    });
}

export function docxText(bytes) {
    const name = 'word/document.xml';
    const files = unzipSync(bytes, { filter: (f) => f.name === name && f.originalSize <= MAX_XML_BYTES });
    if (!files[name]) throw new Error('not a readable DOCX (word/document.xml missing or too large)');
    const xml = strFromU8(files[name]);
    let out = '';
    for (const m of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br|cr)(?:\s[^>]*)?\/>|<\/w:p>/g)) {
        if (m[1] !== undefined) out += unescapeXml(m[1]);
        else out += m[0] === '</w:p>' ? '\n' : ' ';
    }
    return out;
}

async function pdfText(bytes) {
    const pdfjs = await import('../vendor/pdfjs/pdf.min.mjs');
    const base = chrome.runtime.getURL('vendor/pdfjs/');
    pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
    const task = pdfjs.getDocument({ data: bytes, cMapUrl: `${base}cmaps/`, cMapPacked: true, isEvalSupported: false });
    try {
        const doc = await task.promise;
        let out = '';
        for (let i = 1; i <= doc.numPages && out.length < MAX_CHARS; i++) {
            const { items } = await (await doc.getPage(i)).getTextContent();
            for (const it of items) out += (it.str ?? '') + (it.hasEOL ? '\n' : '');
            out += '\n';
        }
        return out;
    } finally {
        await task.destroy();
    }
}

/** @param {File} file @returns {Promise<{ text: string, chunks: string[] }>} */
export async function readDocument(file) {
    if (file.size > MAX_BYTES) throw new Error(`${file.name} is larger than 25 MB`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = file.name.toLowerCase().split('.').pop();
    let text;
    if (ext === 'pdf') text = await pdfText(bytes);
    else if (ext === 'docx') text = docxText(bytes);
    else if (ext === 'txt' || ext === 'md') text = new TextDecoder().decode(bytes);
    else throw new Error('Use a PDF, DOCX, TXT or MD file');
    text = text.trim().slice(0, MAX_CHARS);
    if (!text) throw new Error(`No text found in ${file.name} — scanned PDFs are not supported`);
    return { text, chunks: chunkText(text) };
}
