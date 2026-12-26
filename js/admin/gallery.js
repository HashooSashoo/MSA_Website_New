// Rice MSA Website - Administrator tools: Events picture gallery
//
// Pictures sit on a 12-column grid. Each one remembers its column (--x),
// row (--y), width (--w) and height (--h) in grid cells, which is exactly what
// gets written into html/events.html when the administrator confirms.

(function () {
    'use strict';
    const A = window.MSAAdmin;
    const grid = document.getElementById('eventImages');
    if (!A || !grid) return;

    const COLS = 12;
    const MIN = 2;                              // smallest picture: 2 x 2 cells
    const PAGE_PATH = 'html/events.html';
    const IMAGE_DIR = 'image_files/events/';
    const INDENT = ' '.repeat(20);              // matches the indentation in events.html

    // ============================================
    // STATE
    // ============================================
    let items = [];        // { el, x, y, w, h, alt, src } - new pictures also carry { blob, name }
    const removed = [];    // src of pictures that were already on the site and got deleted

    function readExisting() {
        grid.querySelectorAll('.event-image').forEach(tile => {
            const img = tile.querySelector('img');
            if (!img) { tile.remove(); return; }
            const cell = name => parseInt(tile.style.getPropertyValue(name), 10);
            items.push({
                el: tile,
                x: (cell('--x') || 1) - 1,
                y: (cell('--y') || 1) - 1,
                w: cell('--w') || 4,
                h: cell('--h') || 3,
                alt: img.getAttribute('alt') || '',
                src: img.getAttribute('src')
            });
        });
    }

    const signature = () => JSON.stringify(items
        .slice().sort(byPosition)
        .map(item => [item.src || item.name, item.x, item.y, item.w, item.h]));
    let savedSignature;

    function byPosition(a, b) { return a.y - b.y || a.x - b.x; }

    // ============================================
    // LAYOUT RULES
    // ============================================
    function overlap(a, b) {
        return a !== b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    }

    // Pictures never overlap and always slide up to fill empty space.
    // `first` (the picture being moved) wins when two want the same spot.
    function settle(first) {
        const rank = item => item.y - (item === first ? 0.5 : 0);
        const placed = [];
        items.slice().sort((a, b) => rank(a) - rank(b) || a.x - b.x).forEach(item => {
            const blocked = () => placed.some(other => overlap(item, other));
            while (blocked()) item.y++;
            while (item.y > 0) {
                item.y--;
                if (blocked()) { item.y++; break; }
            }
            placed.push(item);
        });
    }

    function firstFreeSpot(w, h) {
        for (let y = 0; ; y++) {
            for (let x = 0; x <= COLS - w; x++) {
                const probe = { x: x, y: y, w: w, h: h };
                if (!items.some(other => overlap(probe, other))) return probe;
            }
        }
    }

    // ============================================
    // DRAWING
    // ============================================
    function place(item) {
        item.el.style.setProperty('--x', item.x + 1);
        item.el.style.setProperty('--y', item.y + 1);
        item.el.style.setProperty('--w', item.w);
        item.el.style.setProperty('--h', item.h);
    }

    function draw(reorder) {
        items.forEach(place);
        if (reorder) items.slice().sort(byPosition).forEach(item => grid.append(item.el));
        A.refresh();
    }

    function addControls(item) {
        item.el.classList.add('adm-tile');
        item.el.append(
            A.el('button', {
                type: 'button', class: 'adm-round adm-round-remove', title: 'Remove picture', 'aria-label': 'Remove picture',
                text: '−',
                onclick: () => removeItem(item)
            }),
            A.el('span', { class: 'adm-resize', title: 'Drag to resize' }));
        item.el.addEventListener('pointerdown', e => startDrag(e, item));
        item.el.querySelector('img').draggable = false;
    }

    function removeItem(item) {
        items = items.filter(other => other !== item);
        if (item.src) removed.push(item.src);
        item.el.remove();
        settle();
        draw(true);
    }

    // ============================================
    // MOVE + RESIZE
    // ============================================
    function metrics() {
        const box = grid.getBoundingClientRect();
        const gap = parseFloat(getComputedStyle(grid).columnGap) || 0;
        const cell = (box.width - gap * (COLS - 1)) / COLS;
        return { left: box.left, top: box.top, pitch: cell + gap };
    }

    function startDrag(event, item) {
        if (event.button !== 0 || event.target.closest('.adm-round')) return;
        event.preventDefault();
        const resizing = event.target.classList.contains('adm-resize');
        const before = items.map(other => ({ item: other, x: other.x, y: other.y }));
        const tile = item.el.getBoundingClientRect();
        const grabX = event.clientX - tile.left, grabY = event.clientY - tile.top;
        const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
        item.el.classList.add(resizing ? 'adm-resizing' : 'adm-moving');

        const move = e => {
            const m = metrics();
            // Start every step from the layout as it was when the drag began
            before.forEach(saved => { saved.item.x = saved.x; saved.item.y = saved.y; });
            if (resizing) {
                const right = Math.round((e.clientX - m.left) / m.pitch);
                const bottom = Math.round((e.clientY - m.top) / m.pitch);
                item.w = clamp(right - item.x, MIN, COLS - item.x);
                item.h = Math.max(MIN, bottom - item.y);
            } else {
                item.x = clamp(Math.round((e.clientX - grabX - m.left) / m.pitch), 0, COLS - item.w);
                item.y = Math.max(0, Math.round((e.clientY - grabY - m.top) / m.pitch));
            }
            settle(item);
            draw(false);
        };
        const stop = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
            item.el.classList.remove('adm-moving', 'adm-resizing');
            draw(true);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
    }

    // ============================================
    // ADDING PICTURES
    // ============================================
    async function addFiles(files) {
        for (const file of files) {
            if (!file.type.startsWith('image/')) {
                A.toast('"' + file.name + '" is not a picture.', 'error');
                continue;
            }
            try {
                const image = await A.prepareImage(file);
                const ratio = image.width / image.height;
                const size = ratio > 1.25 ? [4, 3] : ratio < 0.8 ? [3, 4] : [3, 3];
                const spot = firstFreeSpot(size[0], size[1]);
                const item = Object.assign(spot, {
                    blob: image.blob,
                    name: A.safeName(file.name, image.ext),
                    alt: 'Rice MSA event photo'
                });
                item.el = A.el('div', { class: 'event-image' },
                    A.el('img', { src: URL.createObjectURL(image.blob), alt: item.alt }));
                addControls(item);
                items.push(item);
                grid.append(item.el);
            } catch (error) {
                A.toast(error.message, 'error');
            }
        }
        settle();
        draw(true);
    }

    // ============================================
    // SAVING
    // ============================================
    function sitePath(src) {
        return decodeURIComponent(new URL(src, A.ROOT + PAGE_PATH).href.slice(A.ROOT.length));
    }

    async function plan() {
        const source = await A.repo.read(PAGE_PATH);
        const sorted = items.slice().sort(byPosition);
        const added = sorted.filter(item => item.blob);

        const lines = sorted.map(item => {
            const src = item.src || '../' + IMAGE_DIR + item.name;
            return INDENT + '<div class="event-image' + (item.w >= 7 ? ' wide' : '') + '" style="' +
                '--x:' + (item.x + 1) + '; --y:' + (item.y + 1) + '; --w:' + item.w + '; --h:' + item.h + '">' +
                '<img src="' + A.esc(src) + '" alt="' + A.esc(item.alt) + '" loading="lazy"></div>';
        });

        const kept = new Set(sorted.filter(item => item.src).map(item => item.src));
        const deletes = removed
            .filter(src => !kept.has(src))
            .map(sitePath)
            .filter(path => path.startsWith(IMAGE_DIR))   // only ever delete gallery pictures
            .map(path => ({ path: path }));

        const summary = [];
        if (added.length) summary.push('Add ' + count(added.length) + ' to ' + IMAGE_DIR);
        if (deletes.length) summary.push('Delete ' + count(deletes.length) + ' from ' + IMAGE_DIR);
        summary.push('Update the gallery layout in ' + PAGE_PATH);

        return {
            writes: added.map(item => ({ path: IMAGE_DIR + item.name, data: item.blob }))
                .concat({ path: PAGE_PATH, data: A.replaceRegion(source, 'gallery', lines.join('\n'), INDENT) }),
            deletes: deletes,
            summary: summary
        };
    }

    const count = n => n + (n === 1 ? ' picture' : ' pictures');

    // ============================================
    // START
    // ============================================
    readExisting();
    settle();
    savedSignature = signature();
    items.forEach(addControls);
    grid.classList.add('adm-editing');

    const addButton = A.el('button', {
        type: 'button', class: 'adm-add adm-add-pictures', title: 'Add pictures',
        onclick: () => A.pickFiles('image/*', true).then(addFiles)
    }, A.el('span', { class: 'adm-add-plus', text: '+' }), A.el('span', { text: 'Add pictures' }));
    grid.after(addButton);

    // Pictures can also be dropped straight onto the gallery
    const dropZone = grid.parentElement;
    dropZone.addEventListener('dragover', e => {
        if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
    });
    dropZone.addEventListener('drop', e => {
        if (!e.dataTransfer || !e.dataTransfer.files.length) return;
        e.preventDefault();
        addFiles(Array.from(e.dataTransfer.files));
    });

    A.register({
        isDirty: () => signature() !== savedSignature,
        plan: plan
    });
    draw(true);
})();
