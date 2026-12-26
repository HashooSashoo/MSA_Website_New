// Rice MSA Website - Administrator tools (core)
// Loaded by script-new.js only after a successful administrator login.
//
// This file provides what every admin editor shares:
//   - access to the website's project folder (so edits become real files/code)
//   - the save queue that writes those files
//   - the admin bar at the bottom of the screen, dialogs and toasts
//
// The page editors (gallery.js, resources.js) register themselves here.

(function () {
    'use strict';
    if (window.MSAAdmin) return;

    const ROOT = window.MSA_SITE_ROOT;
    // Path of the current page inside the site, e.g. "html/events.html"
    const PAGE = decodeURIComponent(location.href.split(/[?#]/)[0].slice(ROOT.length)) || 'index.html';

    // ============================================
    // SMALL HELPERS
    // ============================================
    function el(tag, props, ...kids) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props || {})) {
            if (value == null || value === false) continue;
            if (key === 'class') node.className = value;
            else if (key === 'text') node.textContent = value;
            else if (key === 'html') node.innerHTML = value;
            else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
            else node.setAttribute(key, value === true ? '' : value);
        }
        kids.flat().forEach(kid => { if (kid != null) node.append(kid); });
        return node;
    }

    const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    const slugify = text => String(text).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

    const extOf = name => (/\.([a-z0-9]+)$/i.exec(name) || [, ''])[1].toLowerCase();

    // "IMG 2041.JPG" -> "img-2041-k3f9.jpg" (safe for URLs, never collides)
    function safeName(name, ext) {
        const base = slugify(name.replace(/\.[^.]*$/, '')).slice(0, 40) || 'file';
        const tag = Math.random().toString(36).slice(2, 6);
        return base + '-' + tag + '.' + (ext || extOf(name) || 'bin');
    }

    function today() {
        return new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
    }

    // Replace what sits between <!-- admin:NAME:start --> and <!-- admin:NAME:end -->
    function replaceRegion(source, name, content, indent) {
        const startTag = '<!-- admin:' + name + ':start -->';
        const endTag = '<!-- admin:' + name + ':end -->';
        const start = source.indexOf(startTag);
        const end = source.indexOf(endTag);
        if (start < 0 || end < start) {
            throw new Error('Could not find the "' + name + '" markers in the page source. ' +
                'The comments ' + startTag + ' and ' + endTag + ' must stay in the HTML file.');
        }
        return source.slice(0, start + startTag.length) + '\n' +
            (content ? content + '\n' : '') + indent + source.slice(end);
    }

    function pickFiles(accept, multiple) {
        return new Promise(resolve => {
            const input = el('input', { type: 'file', accept: accept, multiple: multiple, style: 'display:none' });
            input.addEventListener('change', () => { resolve(Array.from(input.files)); input.remove(); });
            input.addEventListener('cancel', () => { resolve([]); input.remove(); });
            document.body.append(input);
            input.click();
        });
    }

    const scripts = {};
    function loadScript(url) {
        if (!scripts[url]) {
            scripts[url] = new Promise((resolve, reject) => {
                const tag = el('script', { src: url });
                tag.onload = resolve;
                tag.onerror = () => { delete scripts[url]; reject(new Error('Could not load ' + url)); };
                document.head.append(tag);
            });
        }
        return scripts[url];
    }

    // Reads an image, and shrinks very large photos so the site stays fast.
    // Returns { blob, ext, width, height }.
    const MAX_IMAGE_EDGE = 2000;
    async function prepareImage(file) {
        const url = URL.createObjectURL(file);
        try {
            const img = new Image();
            img.src = url;
            try {
                await img.decode();
            } catch (e) {
                throw new Error('"' + file.name + '" is not an image browsers can show. Use a JPG, PNG, WebP or GIF.');
            }
            const width = img.naturalWidth, height = img.naturalHeight;
            const resizable = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type);
            if (!resizable || Math.max(width, height) <= MAX_IMAGE_EDGE) {
                return { blob: file, ext: extOf(file.name) || 'jpg', width: width, height: height };
            }
            const scale = MAX_IMAGE_EDGE / Math.max(width, height);
            const canvas = el('canvas', { width: Math.round(width * scale), height: Math.round(height * scale) });
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            const asPng = file.type === 'image/png';
            const blob = await new Promise(done => canvas.toBlob(done, asPng ? 'image/png' : 'image/jpeg', 0.85));
            return { blob: blob, ext: asPng ? 'png' : 'jpg', width: canvas.width, height: canvas.height };
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    // ============================================
    // DIALOGS & TOASTS
    // ============================================
    // modal({ title, body, actions:[{ label, value, kind }], check }) -> Promise<value | null>
    // `check(value)` may return false to keep the dialog open.
    function modal(options) {
        return new Promise(resolve => {
            const body = typeof options.body === 'string' ? el('p', { text: options.body }) : options.body;
            const close = value => {
                if (value !== null && options.check && options.check(value) === false) return;
                document.removeEventListener('keydown', onKey, true);
                backdrop.remove();
                resolve(value);
            };
            const onKey = e => {
                if (e.key === 'Escape') { e.stopPropagation(); close(null); }
            };
            const actions = (options.actions || [{ label: 'OK', value: true, kind: 'primary' }]).map(action =>
                el('button', {
                    type: 'button',
                    class: 'adm-btn' + (action.kind ? ' adm-btn-' + action.kind : ''),
                    text: action.label,
                    onclick: () => close(action.value)
                }));
            const backdrop = el('div', { class: 'adm-backdrop' },
                el('div', { class: 'adm-modal', role: 'dialog', 'aria-modal': 'true' },
                    el('h3', { class: 'adm-modal-title', text: options.title }),
                    el('div', { class: 'adm-modal-body' }, body),
                    el('div', { class: 'adm-modal-actions' }, actions)));
            backdrop.addEventListener('mousedown', e => { if (e.target === backdrop) close(null); });
            document.addEventListener('keydown', onKey, true);
            document.body.append(backdrop);
            const focus = backdrop.querySelector('input, textarea') || backdrop.querySelector('.adm-btn-primary');
            if (focus) focus.focus();
        });
    }

    function alertError(error) {
        console.error(error);
        return modal({ title: 'Something went wrong', body: error.message || String(error) });
    }

    function toast(message, kind) {
        let host = document.getElementById('admToasts');
        if (!host) { host = el('div', { id: 'admToasts' }); document.body.append(host); }
        const note = el('div', { class: 'adm-toast' + (kind ? ' adm-toast-' + kind : ''), text: message });
        host.append(note);
        setTimeout(() => note.remove(), kind === 'error' ? 9000 : 5000);
    }

    // ============================================
    // BROWSER STORAGE (remembers the folder + unfinished saves)
    // ============================================
    let dbPromise;
    function db() {
        if (!dbPromise) {
            dbPromise = new Promise((resolve, reject) => {
                const open = indexedDB.open('msa-admin', 1);
                open.onupgradeneeded = () => {
                    open.result.createObjectStore('kv');
                    open.result.createObjectStore('ops', { autoIncrement: true });
                };
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
            });
        }
        return dbPromise;
    }
    function request(store, mode, run) {
        return db().then(database => new Promise((resolve, reject) => {
            const req = run(database.transaction(store, mode).objectStore(store));
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        }));
    }
    const kvGet = key => request('kv', 'readonly', s => s.get(key)).catch(() => undefined);
    const kvSet = (key, value) => request('kv', 'readwrite', s => s.put(value, key)).catch(() => undefined);

    // ============================================
    // THE WEBSITE FOLDER
    // ============================================
    // In Chrome / Edge the administrator picks the website's project folder once,
    // and edits are written straight into it. Other browsers get a .zip instead.
    const repo = {
        supported: 'showDirectoryPicker' in window,
        dir: null,          // FileSystemDirectoryHandle once connected
        remembered: null,   // handle from an earlier visit that needs permission again

        async restore() {
            if (!this.supported) return;
            const handle = await kvGet('dir');
            if (!handle) return;
            try {
                if (await handle.queryPermission({ mode: 'readwrite' }) === 'granted') this.dir = handle;
                else this.remembered = handle;
            } catch (e) { /* stale handle - ask again later */ }
        },

        // Must be called from a click (the browser shows a permission prompt)
        async connect() {
            if (this.remembered) {
                const handle = this.remembered;
                if (await handle.requestPermission({ mode: 'readwrite' }) === 'granted') {
                    this.dir = handle;
                    this.remembered = null;
                    return;
                }
            }
            const picked = await window.showDirectoryPicker({ id: 'msa-site', mode: 'readwrite' });
            const looksRight = await hasEntry(picked, 'css/styles-new.css') && await hasEntry(picked, 'html/events.html');
            if (!looksRight) {
                throw new Error('That folder does not look like the website\'s project folder. ' +
                    'Pick the folder that contains index.html, html/, css/ and image_files/.');
            }
            this.dir = picked;
            this.remembered = null;
            await kvSet('dir', picked);
        },

        // Current source of a site file, e.g. read('html/events.html')
        async read(path) {
            if (this.dir) {
                const [folder, name] = await walk(this.dir, path, false);
                return (await (await folder.getFileHandle(name)).getFile()).text();
            }
            const response = await fetch(ROOT + encodeURI(path), { cache: 'no-store' });
            if (!response.ok) throw new Error('Could not read ' + path + ' (' + response.status + ')');
            // VS Code's Live Server adds a reload script to every page it serves - never save that.
            return (await response.text()).replace(/\s*<!-- Code injected by live-server -->\s*<script[\s\S]*?<\/script>/, '');
        },

        exists(path) {
            return this.dir ? hasEntry(this.dir, path) : Promise.resolve(false);
        },

        async write(path, data) {
            const [folder, name] = await walk(this.dir, path, true);
            const file = await folder.getFileHandle(name, { create: true });
            const stream = await file.createWritable();
            await stream.write(data);
            await stream.close();
        },

        async remove(path, recursive) {
            try {
                const [folder, name] = await walk(this.dir, path, false);
                await folder.removeEntry(name, { recursive: !!recursive });
            } catch (e) {
                if (e.name !== 'NotFoundError') throw e;
            }
        }
    };

    async function walk(root, path, create) {
        const parts = path.split('/').filter(Boolean);
        const name = parts.pop();
        let folder = root;
        for (const part of parts) folder = await folder.getDirectoryHandle(part, { create: create });
        return [folder, name];
    }

    async function hasEntry(root, path) {
        try {
            const [folder, name] = await walk(root, path, false);
            try { await folder.getFileHandle(name); } catch (e) { await folder.getDirectoryHandle(name); }
            return true;
        } catch (e) {
            return false;
        }
    }

    // ============================================
    // SAVE QUEUE
    // ============================================
    // Every file to write/delete is stored in the browser first, then done one by
    // one. If the page reloads halfway (Live Server reloads whenever a file
    // changes), the remaining steps simply continue after the reload.
    function queueAdd(ops) {
        return db().then(database => new Promise((resolve, reject) => {
            const tx = database.transaction('ops', 'readwrite');
            ops.forEach(op => tx.objectStore('ops').add(op));
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        }));
    }
    const queueCount = () => request('ops', 'readonly', s => s.count()).catch(() => 0);
    const queueClear = () => request('ops', 'readwrite', s => s.clear());
    const queueDrop = key => request('ops', 'readwrite', s => s.delete(key));
    const queueNext = () => request('ops', 'readonly', s => s.openCursor())
        .then(cursor => cursor ? { key: cursor.key, op: cursor.value } : null);

    let leaving = false;   // true while we reload on purpose (skips the "unsaved changes" warning)

    async function runQueue() {
        const total = await queueCount();
        const progress = el('div', { class: 'adm-backdrop' },
            el('div', { class: 'adm-modal adm-progress' }, el('p', { text: 'Saving…' })));
        document.body.append(progress);
        try {
            for (let done = 0; ; done++) {
                const next = await queueNext();
                if (!next) break;
                progress.querySelector('p').textContent = 'Saving ' + Math.min(done + 1, total) + ' of ' + total + '…';
                if (next.op.type === 'write') await repo.write(next.op.path, next.op.data);
                else await repo.remove(next.op.path, next.op.recursive);
                await queueDrop(next.key);
            }
        } finally {
            progress.remove();
        }
        sessionStorage.setItem('msaAdminNote',
            'Saved into the website folder. Commit and push the changes to publish them.');
        leaving = true;
        location.reload();
    }

    // Called on page load when an earlier save did not finish
    async function resumeQueue() {
        if (!(await queueCount())) return;
        if (!repo.dir) {
            const choice = await modal({
                title: 'Finish saving?',
                body: 'The last save was interrupted before every file was written.',
                actions: [
                    { label: 'Discard the rest', value: 'drop', kind: 'danger' },
                    { label: 'Finish saving', value: 'go', kind: 'primary' }
                ]
            });
            if (choice === 'drop') return queueClear();
            if (choice !== 'go') return;
            await repo.connect();
        }
        try {
            await runQueue();
        } catch (error) {
            await queueClear();
            alertError(new Error('The save could not be finished: ' + error.message));
        }
    }

    // ---- .zip fallback for browsers that cannot write into a folder ----
    const CRC = (() => {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c;
        }
        return table;
    })();
    function crc32(bytes) {
        let crc = -1;
        for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        return (crc ^ -1) >>> 0;
    }
    async function makeZip(files) {
        const encoder = new TextEncoder();
        const now = new Date();
        const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const parts = [], directory = [];
        let offset = 0;
        for (const file of files) {
            const data = typeof file.data === 'string' ? encoder.encode(file.data) : new Uint8Array(await file.data.arrayBuffer());
            const name = encoder.encode(file.path);
            const crc = crc32(data);
            const header = (signature, extra) => {
                const view = new DataView(new ArrayBuffer(extra ? 46 : 30));
                let at = 0;
                const u16 = v => { view.setUint16(at, v, true); at += 2; };
                const u32 = v => { view.setUint32(at, v, true); at += 4; };
                u32(signature);
                if (extra) u16(20);
                u16(20); u16(0x0800); u16(0); u16(time); u16(date);
                u32(crc); u32(data.length); u32(data.length);
                u16(name.length); u16(0);
                if (extra) { u16(0); u16(0); u16(0); u32(0); u32(offset); }
                return new Uint8Array(view.buffer);
            };
            const local = header(0x04034b50, false);
            directory.push(header(0x02014b50, true), name);
            parts.push(local, name, data);
            offset += local.length + name.length + data.length;
        }
        const dirSize = directory.reduce((sum, part) => sum + part.length, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true);
        end.setUint16(8, files.length, true);
        end.setUint16(10, files.length, true);
        end.setUint32(12, dirSize, true);
        end.setUint32(16, offset, true);
        return new Blob([...parts, ...directory, end.buffer], { type: 'application/zip' });
    }

    // ============================================
    // EDITORS + CONFIRM
    // ============================================
    // An editor is { isDirty(), plan() -> { writes, deletes, summary } }
    const editors = [];
    const isDirty = () => editors.some(editor => editor.isDirty());

    async function confirmChanges() {
        try {
            if (repo.supported && !repo.dir) {
                const go = await modal({
                    title: 'Choose the website folder',
                    body: 'To embed your changes, pick the website\'s project folder on this computer ' +
                        '(the one that contains index.html, html/ and image_files/). ' +
                        'The browser remembers it, so you only do this once.',
                    actions: [{ label: 'Cancel', value: null }, { label: 'Choose folder…', value: true, kind: 'primary' }]
                });
                if (!go) return;
                await repo.connect();
                renderBar();
            }

            const plan = { writes: [], deletes: [], summary: [] };
            for (const editor of editors) {
                if (!editor.isDirty()) continue;
                const part = await editor.plan();
                plan.writes.push(...part.writes);
                plan.deletes.push(...part.deletes);
                plan.summary.push(...part.summary);
            }

            const body = el('div', null,
                el('p', { text: repo.dir
                    ? 'These changes will be written into the website folder "' + repo.dir.name + '":'
                    : 'This browser cannot write into the website folder directly (Chrome and Edge can). ' +
                      'You will get a .zip with the changed files instead:' }),
                el('ul', { class: 'adm-summary' }, plan.summary.map(line => el('li', { text: line }))),
                el('details', { class: 'adm-files' },
                    el('summary', { text: 'Files (' + (plan.writes.length + plan.deletes.length) + ')' }),
                    el('ul', null,
                        plan.writes.map(w => el('li', { text: 'write  ' + w.path })),
                        plan.deletes.map(d => el('li', { text: 'delete ' + d.path + (d.recursive ? '/' : '') })))));
            const ok = await modal({
                title: 'Confirm changes',
                body: body,
                actions: [{ label: 'Cancel', value: null }, { label: repo.dir ? 'Confirm' : 'Download .zip', value: true, kind: 'primary' }]
            });
            if (!ok) return;

            if (repo.dir) {
                // Pages go last so they never point at a file that is not there yet;
                // deletions go after that so they never point at a file that is gone.
                const isPage = w => /\.html$/.test(w.path);
                const ops = [
                    ...plan.writes.filter(w => !isPage(w)),
                    ...plan.writes.filter(isPage)
                ].map(w => ({ type: 'write', path: w.path, data: w.data }))
                    .concat(plan.deletes.map(d => ({ type: 'delete', path: d.path, recursive: !!d.recursive })));
                await queueAdd(ops);
                await runQueue();
            } else {
                const link = el('a', { href: URL.createObjectURL(await makeZip(plan.writes)), download: 'msa-site-changes.zip' });
                link.click();
                const leftovers = plan.deletes.length
                    ? ' Then delete these by hand: ' + plan.deletes.map(d => d.path).join(', ') + '.'
                    : '';
                modal({
                    title: 'Almost done',
                    body: 'Unzip msa-site-changes.zip into the website\'s project folder, replacing existing files, ' +
                        'then refresh this page.' + leftovers
                });
            }
        } catch (error) {
            if (error.name === 'AbortError') return;   // folder picker was closed
            alertError(error);
        }
    }

    async function discardChanges() {
        const ok = await modal({
            title: 'Discard changes?',
            body: 'Everything you changed since the last save will be thrown away.',
            actions: [{ label: 'Keep editing', value: null }, { label: 'Discard', value: true, kind: 'danger' }]
        });
        if (!ok) return;
        leaving = true;
        location.reload();
    }

    async function logOut() {
        if (isDirty()) {
            const ok = await modal({
                title: 'Log out?',
                body: 'You have unsaved changes. Logging out throws them away.',
                actions: [{ label: 'Stay', value: null }, { label: 'Log out', value: true, kind: 'danger' }]
            });
            if (!ok) return;
        }
        sessionStorage.removeItem('msaAdmin');
        leaving = true;
        location.reload();
    }

    // ============================================
    // ADMIN BAR
    // ============================================
    const bar = el('div', { id: 'admBar' });

    function renderBar() {
        const dirty = isDirty();
        const button = (label, kind, run) =>
            el('button', { type: 'button', class: 'adm-btn adm-btn-small' + (kind ? ' adm-btn-' + kind : ''), text: label, onclick: run });

        let hint;
        if (dirty) hint = 'Unsaved changes';
        else if (editors.length) hint = 'Editing is on for this page';
        else hint = 'Open Events or Resources to edit';

        const tools = [];
        if (/^articles\//.test(PAGE)) {
            tools.push(el('a', {
                class: 'adm-btn adm-btn-small',
                href: ROOT + 'html/resources.html#edit=' + encodeURIComponent(PAGE),
                text: 'Edit this article'
            }));
        }
        if (repo.supported) {
            tools.push(repo.dir
                ? el('span', { class: 'adm-chip', title: 'Changes are written into this folder', text: 'Folder: ' + repo.dir.name })
                : button('Connect website folder', '', () => repo.connect().then(renderBar).catch(e => {
                    if (e.name !== 'AbortError') alertError(e);
                })));
        }
        if (dirty) {
            tools.push(button('Discard', '', discardChanges), button('Confirm', 'primary', confirmChanges));
        }
        tools.push(button('Log out', '', logOut));

        bar.replaceChildren(
            el('span', { class: 'adm-bar-name', text: 'administrator' }),
            el('span', { class: 'adm-bar-hint' + (dirty ? ' adm-bar-dirty' : ''), text: hint }),
            el('span', { class: 'adm-bar-tools' }, tools));
    }

    window.addEventListener('beforeunload', e => {
        if (!leaving && isDirty()) { e.preventDefault(); e.returnValue = ''; }
    });

    // ============================================
    // PUBLIC API (used by gallery.js and resources.js)
    // ============================================
    window.MSAAdmin = {
        ROOT: ROOT, PAGE: PAGE, repo: repo,
        el: el, esc: esc, slugify: slugify, extOf: extOf, safeName: safeName, today: today,
        replaceRegion: replaceRegion, pickFiles: pickFiles, loadScript: loadScript, prepareImage: prepareImage,
        modal: modal, alertError: alertError, toast: toast,
        register(editor) { editors.push(editor); renderBar(); },
        refresh: renderBar
    };

    document.body.classList.add('adm-on');
    document.body.append(bar);
    renderBar();

    const note = sessionStorage.getItem('msaAdminNote');
    if (note) { sessionStorage.removeItem('msaAdminNote'); toast(note, 'ok'); }

    repo.restore().then(renderBar).then(resumeQueue).catch(alertError);
})();
