/**
 * @module editor/media-types
 * @description The audio and video files Markest keeps (Media\MediaKinds), told
 *              from what a browser says of a file and, where it says nothing or
 *              something of its own - Windows has no type for .m4a or .flac, and
 *              Safari calls .m4a audio/x-m4a - from its name. The server decides
 *              from the bytes; this only says early what it would refuse, and
 *              how a document shows what was stored.
 *
 * @input A File; a stored file's content type; an address and its words
 * @output Its content type; image, audio or video; an HTML player
 * @dependencies None
 */

export const MEDIA_TYPES = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
};

const KNOWN = new Set(Object.values(MEDIA_TYPES));

/** What a file picker offers beside the images: the types, and the endings some systems have no type for. */
export const MEDIA_ACCEPT = [...KNOWN, ...Object.keys(MEDIA_TYPES).map((ending) => '.' + ending)];

/** The content type an audio or video file is sent with, or null when it is neither. */
export function mediaTypeOf(file) {
    if (!file) return null;
    const type = String(file.type || '').toLowerCase().split(';')[0].trim();
    if (KNOWN.has(type)) return type;
    if (type !== '' && !/^(audio|video)\//.test(type) && type !== 'application/octet-stream' && type !== 'application/ogg') return null;
    const ending = String(file.name || '').toLowerCase().split('.').pop();
    return Object.hasOwn(MEDIA_TYPES, ending) ? MEDIA_TYPES[ending] : null;
}

/** image, audio or video, from a content type. */
export function kindOf(contentType) {
    const kind = String(contentType || '').split('/')[0].toLowerCase();
    return kind === 'audio' || kind === 'video' ? kind : 'image';
}

/** A player as an HTML document holds it; both values are given escaped (MediaPlayers::player is its twin). */
export function playerHtml(kind, address, words) {
    const named = words === '' ? '' : ' aria-label="' + words + '"';
    return kind === 'video'
        ? '<video controls playsinline preload="metadata" src="' + address + '"' + named + '></video>'
        : '<audio controls preload="metadata" src="' + address + '"' + named + '></audio>';
}

/** In a rendered preview, a player in place of each image whose address is an audio or video file's: `kinds` says which are. */
export function placePlayers(root, kinds) {
    for (const image of Array.from(root.querySelectorAll('img'))) {
        const address = image.getAttribute('src') || '';
        const kind = kinds.get(address.split('?')[0]);
        if (!kind || kind === 'image') continue;
        const player = root.ownerDocument.createElement(kind);
        player.setAttribute('controls', '');
        player.setAttribute('preload', 'metadata');
        if (kind === 'video') player.setAttribute('playsinline', '');
        if (image.alt) player.setAttribute('aria-label', image.alt);
        player.setAttribute('src', address);
        image.replaceWith(player);
    }
}
