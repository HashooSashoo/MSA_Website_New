// Rice MSA Website - Administrator tools: Resources page
//
// Lets the administrator add, edit, reorder and remove resource cards. Every
// card opens an article built from the site's article template (the same one
// "A Day of Halal Eats on Campus" uses), edited in place. Each section of an
// article can also carry attachments: PDFs, Word documents, text files,
// spreadsheets, extra pictures, other files, and embedded links.
//
// On confirm this writes:
//   html/resources.html                 (the cards)
//   articles/<name>/index.html          (the article page)
//   articles/<name>/images/, files/     (its pictures and attachments)

(function () {
    'use strict';
    const A = window.MSAAdmin;
    const cardsHost = document.getElementById('resourceCards');
    if (!A || !cardsHost) return;

    const el = A.el, esc = A.esc;
    const PAGE_PATH = 'html/resources.html';
    const PAGE_DIR = 'html/';
    const MAX_FILE_BYTES = 25 * 1024 * 1024;
    const MAMMOTH_URL = 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js';   // Word -> HTML
    const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';   // spreadsheets -> HTML

    // ============================================
    // PATHS + FILE REFERENCES
    // ============================================
    const dirOf = path => path.slice(0, path.lastIndexOf('/') + 1);
    const isExternal = url => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(url);

    // "../articles/x/a.jpg" seen from "html/" -> "articles/x/a.jpg"
    function sitePath(link, fromDir) {
        return decodeURIComponent(new URL(link, 'http://site/' + fromDir).pathname.slice(1));
    }

    // "articles/x/a.jpg" seen from "html/" -> "../articles/x/a.jpg"
    function relativeLink(fromDir, path) {
        const from = fromDir.split('/').filter(Boolean);
        const to = path.split('/');
        while (from.length && to.length > 1 && from[0] === to[0]) { from.shift(); to.shift(); }
        return '../'.repeat(from.length) + to.join('/');
    }

    // A "ref" is one picture or attachment. It is either already on the site
    // ({ path }), newly chosen ({ blob, name }), or hosted elsewhere ({ external }).
    let refCount = 0;
    function refFromLink(link, fromDir) {
        if (!link) return null;
        if (isExternal(link)) return { id: 'r' + (++refCount), external: true, url: link };
        const path = sitePath(link, fromDir);
        return { id: 'r' + (++refCount), path: path, url: A.ROOT + encodeURI(path) };
    }
    function refFromBlob(blob, name) {
        return { id: 'r' + (++refCount), blob: blob, name: name, url: URL.createObjectURL(blob) };
    }

    // ============================================
    // TEXT CLEAN-UP
    // ============================================
    // Whatever was typed or pasted is reduced to paragraphs, lists, bold,
    // italics, underline and links, so the saved page stays tidy.
    function cleanRichText(html) {
        const doc = new DOMParser().parseFromString('<body>' + (html || ''), 'text/html');
        const blocks = [];
        let loose = '';
        const trimBreaks = text => text.replace(/^(?:\s|<br>)+|(?:\s|<br>)+$/g, '');
        const flush = () => {
            const text = trimBreaks(loose);
            if (text) blocks.push('<p>' + text + '</p>');
            loose = '';
        };
        const inline = node => {
            if (node.nodeType === 3) return esc(node.nodeValue.replace(/\u00a0/g, ' '));
            if (node.nodeType !== 1) return '';
            const inner = Array.from(node.childNodes).map(inline).join('');
            switch (node.tagName) {
                case 'B': case 'STRONG': return inner.trim() ? '<strong>' + inner + '</strong>' : inner;
                case 'I': case 'EM': return inner.trim() ? '<em>' + inner + '</em>' : inner;
                case 'U': return inner.trim() ? '<u>' + inner + '</u>' : inner;
                case 'BR': return '<br>';
                case 'A': {
                    const href = node.getAttribute('href') || '';
                    if (!/^(?:https?:|mailto:|\.{0,2}\/|#)/i.test(href)) return inner;
                    return '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + inner + '</a>';
                }
                default: return inner;
            }
        };
        const block = node => {
            const tag = node.nodeType === 1 ? node.tagName : '';
            if (/^(?:P|DIV|H[1-6]|BLOCKQUOTE)$/.test(tag)) {
                flush();
                if (Array.from(node.children).some(child => /^(?:P|DIV|UL|OL)$/.test(child.tagName))) {
                    Array.from(node.childNodes).forEach(block);
                    flush();
                } else {
                    const text = trimBreaks(Array.from(node.childNodes).map(inline).join(''));
                    if (text) blocks.push('<p>' + text + '</p>');
                }
            } else if (tag === 'UL' || tag === 'OL') {
                flush();
                const rows = Array.from(node.children)
                    .map(item => trimBreaks(Array.from(item.childNodes).map(inline).join('')))
                    .filter(Boolean);
                const list = tag.toLowerCase();
                if (rows.length) blocks.push('<' + list + '>' + rows.map(row => '<li>' + row + '</li>').join('') + '</' + list + '>');
            } else {
                loose += inline(node);
            }
        };
        Array.from(doc.body.childNodes).forEach(block);
        flush();
        return blocks.join('');
    }

    // Converted documents keep their own formatting; only active content is removed.
    function stripActiveContent(html) {
        const doc = new DOMParser().parseFromString('<body>' + html, 'text/html');
        doc.querySelectorAll('script, style, iframe, object, embed, link, meta, form').forEach(node => node.remove());
        doc.querySelectorAll('*').forEach(node => {
            Array.from(node.attributes).forEach(attr => {
                const risky = /^on/i.test(attr.name) || (/^(?:href|src)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value));
                if (risky) node.removeAttribute(attr.name);
            });
        });
        return doc.body.innerHTML;
    }

    // ============================================
    // ARTICLE MODEL
    // ============================================
    function blankSection() {
        return { title: '', text: '', image: null, alt: '', reverse: false, embeds: [] };
    }

    function blankArticle() {
        return {
            tag: '', title: '', author: '', published: A.today(), edited: A.today(),
            salam: 'Salam Alaikum!', intro: '',
            sections: [blankSection()],
            closing: '', signoff: 'Warmly, Rice MSA',
            cover: null,
            removed: []     // site files that were taken out of this article
        };
    }

    function copyArticle(article) {
        return Object.assign({}, article, {
            removed: article.removed.slice(),
            sections: article.sections.map(section => Object.assign({}, section, {
                embeds: section.embeds.map(embed => Object.assign({}, embed))
            }))
        });
    }

    // Used to tell whether "Done" actually changed anything
    function fingerprint(article) {
        return JSON.stringify(article, (key, value) => (value && value.id && value.url) ? value.id : value);
    }

    // Reads an article page that follows the template back into a model.
    // Returns null when the page was not built from the template.
    function parseArticle(html, dir) {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        if (!doc.querySelector('.halal-article-hero')) return null;
        const text = (selector, root) => {
            const node = (root || doc).querySelector(selector);
            return node ? node.textContent.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim() : '';
        };
        const paragraphs = selector => cleanRichText(
            Array.from(doc.querySelectorAll(selector)).map(node => node.outerHTML).join(''));
        const dates = /Published:\s*(.*?)\s*·\s*Last edited:\s*(.*)$/i.exec(text('.halal-meta-dates')) || [];

        const article = blankArticle();
        Object.assign(article, {
            tag: text('.halal-article-byline-tag'),
            title: text('.halal-article-hero-title'),
            author: text('.halal-meta-author').replace(/^By\s+/i, ''),
            published: dates[1] || '',
            edited: dates[2] || '',
            salam: text('.halal-salam'),
            intro: paragraphs('.halal-intro > p:not(.halal-salam)'),
            closing: paragraphs('.halal-closing > p'),
            signoff: text('.halal-sign-off'),
            sections: Array.from(doc.querySelectorAll('.halal-meal-section')).map(node => {
                const img = node.querySelector('.halal-meal-image img');
                const body = node.querySelector('.halal-meal-text');
                const content = node.querySelector('.halal-meal-content');
                return {
                    title: text('.halal-meal-title-block h2', node),
                    text: cleanRichText(body ? body.innerHTML : ''),
                    image: img ? refFromLink(img.getAttribute('src'), dir) : null,
                    alt: img ? img.getAttribute('alt') || '' : '',
                    reverse: !!content && content.classList.contains('halal-meal-content-reverse'),
                    embeds: Array.from(node.querySelectorAll('.article-embed')).map(embed => parseEmbed(embed, dir))
                };
            })
        });
        return article;
    }

    // ============================================
    // ATTACHMENTS ("embeds")
    // ============================================
    // kind: pdf | text | doc | sheet | image | file | frame
    //   ref   - the uploaded file (every kind except frame)
    //   html  - converted content shown on the page (text, doc, sheet)
    //   url   - what the frame shows (frame); video = 16:9 player
    function parseEmbed(node, dir) {
        const link = node.querySelector('.article-embed-link');
        const image = node.querySelector('.article-embed-image');
        const frame = node.querySelector('.article-embed-frame');
        const body = node.querySelector('.article-embed-body');
        const title = node.querySelector('.article-embed-title');
        const kind = node.getAttribute('data-embed');
        const embed = { kind: kind, title: title ? title.textContent.trim() : '' };
        if (kind === 'frame') {
            embed.url = frame ? frame.getAttribute('src') : '';
            embed.open = link ? link.getAttribute('href') : embed.url;
            embed.video = !!frame && frame.classList.contains('article-embed-video');
        } else {
            embed.ref = refFromLink(image ? image.getAttribute('src') : link && link.getAttribute('href'), dir);
            if (body) embed.html = body.innerHTML;
        }
        return embed;
    }

    // `link(ref, folder)` turns a file reference into the address to put in the HTML
    function embedHtml(embed, link) {
        const title = esc(embed.title || '');
        const href = embed.ref ? esc(link(embed.ref, embed.kind === 'image' ? 'images' : 'files')) : '';
        const bar = action => '<div class="article-embed-bar"><span class="article-embed-title">' + title + '</span>' + action + '</div>';
        const download = '<a class="article-embed-link" href="' + href + '" download>Download</a>';
        let inner;
        switch (embed.kind) {
            case 'pdf':
                inner = bar(download) + '<iframe class="article-embed-frame" src="' + href + '" title="' + title + '" loading="lazy"></iframe>';
                break;
            case 'text':
                inner = bar(download) + '<pre class="article-embed-body article-embed-text">' + embed.html + '</pre>';
                break;
            case 'doc':
                inner = bar(download) + '<div class="article-embed-body article-embed-doc">' + embed.html + '</div>';
                break;
            case 'sheet':
                inner = bar(download) + '<div class="article-embed-body article-embed-sheet">' + embed.html + '</div>';
                break;
            case 'image':
                inner = '<img class="article-embed-image" src="' + href + '" alt="' + title + '" loading="lazy">' +
                    (title ? '<div class="article-embed-caption"><span class="article-embed-title">' + title + '</span></div>' : '');
                break;
            case 'frame':
                inner = bar('<a class="article-embed-link" href="' + esc(embed.open || embed.url) + '" target="_blank" rel="noopener noreferrer">Open</a>') +
                    '<iframe class="article-embed-frame' + (embed.video ? ' article-embed-video' : '') + '" src="' + esc(embed.url) +
                    '" title="' + title + '" loading="lazy" allowfullscreen></iframe>';
                break;
            default:
                inner = bar(download);
        }
        return '<div class="article-embed" data-embed="' + esc(embed.kind) + '">' + inner + '</div>';
    }

    async function embedFromFile(file) {
        if (file.size > MAX_FILE_BYTES) throw new Error('"' + file.name + '" is larger than 25 MB, which is too big for the website.');
        const ext = A.extOf(file.name);
        const embed = { kind: 'file', title: file.name.replace(/\.[^.]*$/, '') };

        if (file.type.startsWith('image/')) {
            const image = await A.prepareImage(file);
            return { kind: 'image', title: '', ref: refFromBlob(image.blob, A.safeName(file.name, image.ext)) };
        }
        embed.ref = refFromBlob(file, A.safeName(file.name));

        if (ext === 'pdf') {
            embed.kind = 'pdf';
        } else if (['txt', 'md', 'log'].includes(ext) || file.type === 'text/plain') {
            embed.kind = 'text';
            embed.html = esc(await file.text());
        } else if (ext === 'docx') {
            try {
                await A.loadScript(MAMMOTH_URL);
                const result = await window.mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
                embed.kind = 'doc';
                embed.html = stripActiveContent(result.value);
            } catch (error) {
                console.error(error);
                A.toast('Could not show "' + file.name + '" on the page, so it was added as a download.', 'error');
            }
        } else if (['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(ext)) {
            try {
                await A.loadScript(SHEETJS_URL);
                const book = window.XLSX.read(await file.arrayBuffer());
                embed.html = book.SheetNames.map(name => {
                    const table = new DOMParser()
                        .parseFromString(window.XLSX.utils.sheet_to_html(book.Sheets[name]), 'text/html')
                        .querySelector('table');
                    if (!table) return '';
                    // Keep only the table itself: no ids or data attributes
                    table.querySelectorAll('*').forEach(cell => {
                        Array.from(cell.attributes).forEach(attr => {
                            if (!/^(?:colspan|rowspan)$/.test(attr.name)) cell.removeAttribute(attr.name);
                        });
                    });
                    const heading = book.SheetNames.length > 1 ? '<h4>' + esc(name) + '</h4>' : '';
                    return heading + '<table>' + table.innerHTML + '</table>';
                }).join('');
                embed.kind = 'sheet';
            } catch (error) {
                console.error(error);
                A.toast('Could not show "' + file.name + '" on the page, so it was added as a download.', 'error');
            }
        }
        return embed;
    }

    // Turns a pasted share link into the address that works inside a frame
    function embedFromUrl(input, title) {
        let url;
        try { url = new URL(input.trim()); } catch (e) { return null; }
        if (!/^https?:$/.test(url.protocol)) return null;
        const host = url.hostname.replace(/^www\./, '');
        const embed = { kind: 'frame', title: title || host, url: url.href, open: url.href, video: false };
        let match;

        if (host === 'youtu.be' || /(^|\.)youtube\.com$/.test(host)) {
            const id = host === 'youtu.be'
                ? url.pathname.slice(1)
                : url.searchParams.get('v') || (/\/(?:shorts|embed|live)\/([^/?]+)/.exec(url.pathname) || [])[1];
            if (id) { embed.url = 'https://www.youtube.com/embed/' + id; embed.video = true; }
        } else if (host === 'docs.google.com') {
            match = /^\/(document|spreadsheets|presentation)\/d\/([^/]+)/.exec(url.pathname);
            if (match && match[2] !== 'e') {
                embed.url = 'https://docs.google.com/' + match[1] + '/d/' + match[2] + (match[1] === 'presentation' ? '/embed' : '/preview');
                embed.video = match[1] === 'presentation';
            } else if (/^\/forms\//.test(url.pathname)) {
                url.searchParams.set('embedded', 'true');
                embed.url = url.href;
            }
        } else if (host === 'drive.google.com') {
            match = /\/file\/d\/([^/]+)/.exec(url.pathname);
            if (match) embed.url = 'https://drive.google.com/file/d/' + match[1] + '/preview';
        }
        return embed;
    }

    // ============================================
    // BUILDING AN ARTICLE PAGE
    // ============================================
    // The header and footer are taken from the Resources page itself, so new
    // articles always match the rest of the site.
    function pageShell(resourcesSource, articleDir, title) {
        const rebase = html => html
            .replace(/((?:href|src)=")([^"]*)(")/g, (all, before, link, after) => before + move(link) + after)
            .replace(/(location\.href=')([^']*)(')/g, (all, before, link, after) => before + move(link) + after);
        const move = link => (!link || isExternal(link) || /^[#/]/.test(link))
            ? link
            : relativeLink(articleDir, sitePath(link, PAGE_DIR));

        const headerEnd = resourcesSource.indexOf('</header>');
        let footerStart = resourcesSource.indexOf('<!-- Footer -->');
        if (footerStart < 0) footerStart = resourcesSource.indexOf('<footer');
        if (headerEnd < 0 || footerStart < 0) throw new Error('Could not find the header and footer in ' + PAGE_PATH + '.');

        const top = rebase(resourcesSource.slice(0, headerEnd + '</header>'.length))
            .replace(/<title>[\s\S]*?<\/title>/, '<title>' + esc(title) + ' — Rice MSA</title>');
        return { top: top, bottom: rebase(resourcesSource.slice(footerStart)) };
    }

    function articleHtml(resourcesSource, articleDir, article, link) {
        const shell = pageShell(resourcesSource, articleDir, article.title);
        const pad = n => ' '.repeat(n);
        // Put each paragraph / list on its own line
        const lines = (html, indent) => html
            .split(/(?<=<\/p>|<\/ul>|<\/ol>)/).filter(Boolean)
            .map(line => pad(indent) + line).join('\n');
        const out = [];

        out.push('',
            pad(4) + '<!-- Article Hero -->',
            pad(4) + '<div class="halal-article-hero">');
        if (article.tag) out.push(pad(8) + '<div class="halal-article-byline-tag">' + esc(article.tag) + '</div>');
        out.push(
            pad(8) + '<h1 class="halal-article-hero-title">' + esc(article.title) + '</h1>',
            pad(8) + '<div class="halal-article-hero-meta">',
            pad(12) + '<span class="halal-meta-author">By ' + esc(article.author) + '</span>',
            pad(12) + '<span class="halal-meta-dates">Published: ' + esc(article.published) +
                ' &nbsp;&middot;&nbsp; Last edited: ' + esc(article.edited) + '</span>',
            pad(8) + '</div>',
            pad(8) + '<div class="halal-article-divider">',
            pad(12) + '<span></span><div class="halal-article-dot"></div><span></span>',
            pad(8) + '</div>',
            pad(4) + '</div>',
            '',
            pad(4) + '<!-- Article Body -->',
            pad(4) + '<section class="halal-article-section">',
            '',
            pad(8) + '<!-- Back link -->',
            pad(8) + '<a href="' + relativeLink(articleDir, PAGE_PATH) + '" class="article-back-link">&larr; Back to Resources</a>',
            '');

        if (article.salam || article.intro) {
            out.push(pad(8) + '<!-- Intro -->', pad(8) + '<div class="halal-intro">');
            if (article.salam) out.push(pad(12) + '<p class="halal-salam">' + esc(article.salam) + '</p>');
            if (article.intro) out.push(lines(article.intro, 12));
            out.push(pad(8) + '</div>', '');
        }

        article.sections.forEach((section, index) => {
            if (index > 0) out.push(pad(8) + '<div class="halal-section-sep"><hr></div>', '');
            const layout = !section.image ? ' halal-meal-content-full' : section.reverse ? ' halal-meal-content-reverse' : '';
            out.push(
                pad(8) + '<!-- ' + (section.title || 'Section ' + (index + 1)).replace(/--+/g, '-') + ' -->',
                pad(8) + '<div class="halal-meal-section">',
                pad(12) + '<div class="halal-meal-header">',
                pad(16) + '<div class="halal-meal-number">' + String(index + 1).padStart(2, '0') + '</div>',
                pad(16) + '<div class="halal-meal-title-block">',
                pad(20) + '<h2>' + esc(section.title) + '</h2>',
                pad(20) + '<div class="halal-meal-line"></div>',
                pad(16) + '</div>',
                pad(12) + '</div>');
            if (section.text || section.image) {
                out.push(pad(12) + '<div class="halal-meal-content' + layout + '">');
                out.push(pad(16) + '<div class="halal-meal-text">');
                if (section.text) out.push(lines(section.text, 20));
                out.push(pad(16) + '</div>');
                if (section.image) {
                    out.push(
                        pad(16) + '<div class="halal-meal-image">',
                        pad(20) + '<img src="' + esc(link(section.image, 'images')) + '" alt="' + esc(section.alt || section.title) + '">',
                        pad(16) + '</div>');
                }
                out.push(pad(12) + '</div>');
            }
            if (section.embeds.length) {
                out.push(pad(12) + '<div class="halal-meal-embeds">');
                section.embeds.forEach(embed => out.push(pad(16) + embedHtml(embed, link)));
                out.push(pad(12) + '</div>');
            }
            out.push(pad(8) + '</div>', '');
        });

        if (article.closing || article.signoff) {
            out.push(pad(8) + '<!-- Closing -->', pad(8) + '<div class="halal-closing">');
            if (article.closing) out.push(lines(article.closing, 12));
            if (article.signoff) out.push(pad(12) + '<div class="halal-sign-off">' + esc(article.signoff) + '</div>');
            out.push(pad(8) + '</div>', '');
        }
        out.push(pad(4) + '</section>', '', pad(4));

        return shell.top + '\n' + out.join('\n') + shell.bottom;
    }

    // Site files an article still uses (so "removed" files are only deleted when truly unused)
    function filesInUse(article) {
        const used = new Set();
        const add = ref => { if (ref && ref.path) used.add(ref.path); };
        add(article.cover);
        article.sections.forEach(section => {
            add(section.image);
            section.embeds.forEach(embed => add(embed.ref));
        });
        return used;
    }

    // ============================================
    // CARDS
    // ============================================
    // { el, file, title, updated, author, cover, article, isNew, changed }
    let cards = [];
    const removedCards = [];
    let savedOrder = '';

    function readCards() {
        cards = Array.from(cardsHost.querySelectorAll('a.resource-card')).map(node => {
            const img = node.querySelector('.resource-card-image img');
            const info = node.querySelector('.resource-card-description');
            const rows = (info ? info.innerHTML : '').split(/<br\s*\/?>/i)
                .map(row => row.replace(/<[^>]*>/g, '').replace(/^[^:]*:\s*/, '').trim());
            const href = node.getAttribute('href') || '';
            const title = node.querySelector('.resource-card-title');
            return {
                el: node,
                file: href && !isExternal(href) ? sitePath(href, PAGE_DIR) : '',
                href: href,
                title: title ? title.textContent.trim() : '',
                updated: decodeEntities(rows[0] || ''),
                author: decodeEntities(rows[1] || ''),
                cover: img ? refFromLink(img.getAttribute('src'), PAGE_DIR) : null,
                article: null, isNew: false, changed: false
            };
        });
    }

    function decodeEntities(text) {
        return new DOMParser().parseFromString(text, 'text/html').body.textContent;
    }

    const orderSignature = () => cards.map(card => card.file || card.href).join('|');
    const cardsDirty = () => removedCards.length > 0 || orderSignature() !== savedOrder ||
        cards.some(card => card.isNew || card.changed);

    function cardMarkup(card, coverLink, href, indent) {
        const pad = ' '.repeat(indent);
        const image = coverLink
            ? '<img src="' + esc(coverLink) + '" alt="' + esc(card.title) + '">'
            : '<span class="placeholder-text">Image Placeholder</span>';
        return [
            pad + '<a class="resource-card" href="' + esc(href) + '">',
            pad + '    <div class="resource-card-image">',
            pad + '        ' + image,
            pad + '    </div>',
            pad + '    <div class="resource-card-content">',
            pad + '        <h3 class="resource-card-title">' + esc(card.title) + '</h3>',
            pad + '        <p class="resource-card-description">Last Updated: ' + esc(card.updated) + '<br>Author: ' + esc(card.author) + '</p>',
            pad + '    </div>',
            pad + '</a>'
        ].join('\n');
    }

    function drawCards() {
        cardsHost.querySelectorAll('.resource-card, .adm-add-card').forEach(node => node.remove());
        cards.forEach((card, index) => {
            // Cards that were added or edited are redrawn from their new details
            if (card.isNew || card.changed || !card.el) {
                const holder = el('div', { html: cardMarkup(card, card.cover && card.cover.url, card.href || '#', 0) });
                card.el = holder.firstElementChild;
            }
            card.el.querySelectorAll('.adm-card-tools, .adm-card-flag').forEach(node => node.remove());
            const tool = (label, title, run, extra) => el('button', {
                type: 'button', class: 'adm-round' + (extra || ''), title: title, 'aria-label': title, text: label,
                onclick: e => { e.preventDefault(); e.stopPropagation(); run(); }
            });
            card.el.append(el('div', { class: 'adm-card-tools' },
                index > 0 ? tool('‹', 'Move earlier', () => moveCard(index, -1)) : null,
                index < cards.length - 1 ? tool('›', 'Move later', () => moveCard(index, 1)) : null,
                tool('✎', 'Edit this resource', () => editCard(card)),
                tool('−', 'Remove this resource', () => removeCard(card), ' adm-round-remove')));
            if (card.isNew || card.changed) {
                card.el.append(el('span', { class: 'adm-card-flag', text: card.isNew ? 'New — not saved yet' : 'Edited — not saved yet' }));
            }
            // A card whose page does not exist yet opens the editor instead
            card.el.onclick = card.isNew ? e => { e.preventDefault(); editCard(card); } : null;
            cardsHost.append(card.el);
        });
        cardsHost.append(el('button', { type: 'button', class: 'adm-add adm-add-card', title: 'Add a resource', onclick: addCard },
            el('span', { class: 'adm-add-plus', text: '+' }), el('span', { text: 'Add a resource' })));
        A.refresh();
    }

    function moveCard(index, step) {
        const moved = cards.splice(index, 1)[0];
        cards.splice(index + step, 0, moved);
        drawCards();
    }

    function removeCard(card) {
        cards = cards.filter(other => other !== card);
        if (!card.isNew) removedCards.push(card);
        drawCards();
    }

    async function addCard() {
        const card = { el: null, file: '', href: '', title: '', updated: '', author: '', cover: null, article: blankArticle(), isNew: true, changed: false };
        if (await openEditor(card)) {
            cards.push(card);
            drawCards();
        }
    }

    async function editCard(card) {
        try {
            if (!card.article) {
                if (!card.file) throw new Error('This card links to another website, so there is no article to edit.');
                let source;
                try {
                    source = await A.repo.read(card.file);
                } catch (error) {
                    throw new Error('Could not open ' + card.file + '. Connect the website folder first (button in the bar below).');
                }
                card.article = parseArticle(source, dirOf(card.file));
                if (!card.article) {
                    // An older page that does not use the template: start it fresh with the card's details
                    card.article = Object.assign(blankArticle(), { title: card.title, author: card.author, edited: card.updated });
                    A.toast('This page was not made with the article template. Saving it will rebuild the page from the template.');
                }
                card.article.cover = card.cover;
            }
            if (await openEditor(card)) {
                if (!card.isNew) card.changed = true;
                drawCards();
            }
        } catch (error) {
            A.alertError(error);
        }
    }

    // ============================================
    // THE ARTICLE EDITOR
    // ============================================
    // Shows the article exactly as the template renders it, with every piece of
    // text editable in place. Resolves true when "Done" changed the card.
    function openEditor(card) {
        return new Promise(resolve => {
            const original = card.article;
            const draft = copyArticle(original);
            const before = fingerprint(original);
            const editedBefore = original.edited;

            // --- editable pieces ---
            const plainMode = (() => {
                const probe = document.createElement('div');
                try { probe.contentEditable = 'plaintext-only'; } catch (e) { return 'true'; }
                return probe.contentEditable === 'plaintext-only' ? 'plaintext-only' : 'true';
            })();
            const line = (tag, cls, value, hint) =>
                el(tag, { class: cls + ' adm-line', contenteditable: plainMode, 'data-hint': hint, spellcheck: 'true', text: value });
            const rich = (cls, html, hint) => {
                const box = el('div', { class: cls + ' adm-rich', contenteditable: 'true', 'data-hint': hint, spellcheck: 'true', html: html || '<p><br></p>' });
                const mark = () => {
                    if (!box.firstElementChild) box.innerHTML = '<p><br></p>';
                    box.classList.toggle('adm-empty', !box.textContent.trim() && box.children.length === 1);
                };
                box.addEventListener('input', mark);
                mark();
                return box;
            };
            const say = node => node.textContent.replace(/\s+/g, ' ').trim();
            const button = (label, run, extra) =>
                el('button', { type: 'button', class: 'adm-btn adm-btn-small' + (extra || ''), text: label, onclick: run });

            // --- hero ---
            const tag = line('div', 'halal-article-byline-tag', draft.tag, 'Category');
            const title = line('h1', 'halal-article-hero-title', draft.title, 'Title of the resource');
            const author = line('span', '', draft.author, 'Author name');
            const published = line('span', '', draft.published, 'date');
            const edited = line('span', '', draft.edited, 'date');
            const hero = el('div', { class: 'halal-article-hero' },
                tag, title,
                el('div', { class: 'halal-article-hero-meta' },
                    el('span', { class: 'halal-meta-author' }, 'By ', author),
                    el('span', { class: 'halal-meta-dates' }, 'Published: ', published, ' \u00a0·\u00a0 Last edited: ', edited)),
                el('div', { class: 'halal-article-divider' }, el('span'), el('div', { class: 'halal-article-dot' }), el('span')));

            // --- intro + closing ---
            const salam = line('p', 'halal-salam', draft.salam, 'Greeting (optional)');
            const intro = rich('', draft.intro, 'Introduction (optional)');
            const closing = rich('', draft.closing, 'Closing words (optional)');
            const signoff = line('div', 'halal-sign-off', draft.signoff, 'Sign-off (optional)');

            // --- sections ---
            const sectionsHost = el('div', { class: 'adm-sections' });
            let sectionFields = [];   // [{ title, text }] matching draft.sections

            // Copy what is typed on screen back into the draft
            function collect() {
                draft.tag = say(tag);
                draft.title = say(title);
                draft.author = say(author);
                draft.published = say(published);
                draft.edited = say(edited);
                draft.salam = say(salam);
                draft.intro = cleanRichText(intro.innerHTML);
                draft.closing = cleanRichText(closing.innerHTML);
                draft.signoff = say(signoff);
                sectionFields.forEach((fields, index) => {
                    draft.sections[index].title = say(fields.title);
                    draft.sections[index].text = cleanRichText(fields.text.innerHTML);
                });
            }

            // Structural edits: save the text, change the draft, redraw the sections
            function change(run) {
                return async () => {
                    collect();
                    try { await run(); } catch (error) { A.toast(error.message, 'error'); }
                    drawSections();
                };
            }

            const forget = ref => { if (ref && ref.path) draft.removed.push(ref.path); };

            async function pickImage() {
                const files = await A.pickFiles('image/*', false);
                if (!files.length) return null;
                const image = await A.prepareImage(files[0]);
                return refFromBlob(image.blob, A.safeName(files[0].name, image.ext));
            }

            function drawSections() {
                sectionFields = [];
                sectionsHost.replaceChildren();
                draft.sections.forEach((section, index) => {
                    const fields = {
                        title: line('h2', '', section.title, 'Section heading'),
                        text: rich('halal-meal-text', section.text, 'Write this section here…')
                    };
                    sectionFields.push(fields);

                    const setImage = change(async () => {
                        const ref = await pickImage();
                        if (ref) { forget(section.image); section.image = ref; }
                    });
                    const picture = section.image
                        ? el('div', { class: 'halal-meal-image adm-picture' },
                            el('img', { src: section.image.url, alt: '' }),
                            el('div', { class: 'adm-picture-tools' },
                                button('Replace', setImage),
                                button('Remove', change(() => { forget(section.image); section.image = null; }))))
                        : el('button', { type: 'button', class: 'adm-add adm-add-image', onclick: setImage },
                            el('span', { class: 'adm-add-plus', text: '+' }), el('span', { text: 'Add a picture' }));

                    const embeds = el('div', { class: 'halal-meal-embeds' }, section.embeds.map((embed, at) => {
                        const tools = el('div', { class: 'adm-embed-tools' },
                            button('Rename', change(async () => {
                                const input = el('input', { type: 'text', class: 'adm-input', value: embed.title });
                                if (await A.modal({
                                    title: 'Title shown above this attachment', body: input,
                                    actions: [{ label: 'Cancel', value: null }, { label: 'Save', value: true, kind: 'primary' }]
                                })) embed.title = input.value.trim();
                            })),
                            at > 0 ? button('↑', change(() => { section.embeds.splice(at - 1, 0, section.embeds.splice(at, 1)[0]); })) : null,
                            at < section.embeds.length - 1 ? button('↓', change(() => { section.embeds.splice(at + 1, 0, section.embeds.splice(at, 1)[0]); })) : null,
                            button('Remove', change(() => { forget(embed.ref); section.embeds.splice(at, 1); })));
                        return el('div', { class: 'adm-embed' }, tools, el('div', { html: embedHtml(embed, ref => ref.url) }));
                    }));

                    const tools = el('div', { class: 'adm-section-tools' },
                        index > 0 ? button('↑ Move up', change(() => { draft.sections.splice(index - 1, 0, draft.sections.splice(index, 1)[0]); })) : null,
                        index < draft.sections.length - 1 ? button('↓ Move down', change(() => { draft.sections.splice(index + 1, 0, draft.sections.splice(index, 1)[0]); })) : null,
                        section.image ? button('Picture on other side', change(() => { section.reverse = !section.reverse; })) : null,
                        button('+ Attach file', change(async () => {
                            const files = await A.pickFiles('', true);
                            for (const file of files) section.embeds.push(await embedFromFile(file));
                        })),
                        button('+ Embed link', change(async () => {
                            const embed = await askForLink();
                            if (embed) section.embeds.push(embed);
                        })),
                        button('Delete section', change(() => {
                            forget(section.image);
                            section.embeds.forEach(embed => forget(embed.ref));
                            draft.sections.splice(index, 1);
                        }), ' adm-btn-danger'));

                    if (index > 0) sectionsHost.append(el('div', { class: 'halal-section-sep' }, el('hr')));
                    sectionsHost.append(el('div', { class: 'halal-meal-section adm-section' },
                        tools,
                        el('div', { class: 'halal-meal-header' },
                            el('div', { class: 'halal-meal-number', text: String(index + 1).padStart(2, '0') }),
                            el('div', { class: 'halal-meal-title-block' }, fields.title, el('div', { class: 'halal-meal-line' }))),
                        el('div', { class: 'halal-meal-content' + (section.reverse && section.image ? ' halal-meal-content-reverse' : '') },
                            fields.text, picture),
                        embeds));
                });
            }

            async function askForLink() {
                const url = el('input', { type: 'url', class: 'adm-input', placeholder: 'https://…' });
                const name = el('input', { type: 'text', class: 'adm-input', placeholder: 'Title (optional)' });
                let embed = null;
                const ok = await A.modal({
                    title: 'Embed a link',
                    body: el('div', { class: 'adm-form' },
                        el('p', { text: 'Paste a link to a Google Sheet, Doc, Slides, Form or Drive file, a YouTube video, a map, or another web page. ' +
                            'Google files must be shared as "Anyone with the link". Some websites do not allow being shown inside another page; ' +
                            'visitors always get an "Open" link too.' }),
                        url, name),
                    actions: [{ label: 'Cancel', value: null }, { label: 'Embed', value: true, kind: 'primary' }],
                    check: () => {
                        embed = embedFromUrl(url.value, name.value.trim());
                        if (!embed) { url.classList.add('adm-input-bad'); url.focus(); return false; }
                    }
                });
                return ok ? embed : null;
            }

            // --- cover picture (shown on the card) ---
            const coverThumb = el('span', { class: 'adm-cover-thumb' });
            const drawCover = () => {
                coverThumb.replaceChildren(draft.cover ? el('img', { src: draft.cover.url, alt: '' }) : el('span', { text: 'none' }));
            };
            const chooseCover = async () => {
                try {
                    const ref = await pickImage();
                    if (ref) { forget(draft.cover); draft.cover = ref; drawCover(); }
                } catch (error) { A.toast(error.message, 'error'); }
            };

            // --- text formatting ---
            const format = (label, title, run, cls) => el('button', {
                type: 'button', class: 'adm-btn adm-btn-small adm-format' + (cls || ''), title: title, text: label,
                onmousedown: e => e.preventDefault(),     // keep the text selection
                onclick: run
            });
            const formatting = [
                format('B', 'Bold', () => document.execCommand('bold'), ' adm-format-b'),
                format('I', 'Italic', () => document.execCommand('italic'), ' adm-format-i'),
                format('List', 'Bulleted list', () => document.execCommand('insertUnorderedList')),
                format('Link', 'Turn the selected text into a link', async () => {
                    const selection = window.getSelection();
                    if (!selection.rangeCount || selection.isCollapsed) { A.toast('Select the words to turn into a link first.'); return; }
                    const range = selection.getRangeAt(0);
                    const input = el('input', { type: 'url', class: 'adm-input', placeholder: 'https://…' });
                    const ok = await A.modal({
                        title: 'Link address', body: input,
                        actions: [{ label: 'Cancel', value: null }, { label: 'Add link', value: true, kind: 'primary' }]
                    });
                    if (!ok || !input.value.trim()) return;
                    selection.removeAllRanges();
                    selection.addRange(range);
                    document.execCommand('createLink', false, input.value.trim());
                })
            ];

            // --- finish ---
            const finish = changed => {
                document.removeEventListener('keydown', onKey);
                document.body.classList.remove('adm-editor-open');
                overlay.remove();
                resolve(changed);
            };
            const cancel = async () => {
                collect();
                if (fingerprint(draft) !== before) {
                    const ok = await A.modal({
                        title: 'Close without keeping your edits?',
                        body: 'The changes you made to this resource will be lost.',
                        actions: [{ label: 'Keep editing', value: null }, { label: 'Close', value: true, kind: 'danger' }]
                    });
                    if (!ok) return;
                }
                finish(false);
            };
            const done = () => {
                collect();
                if (!draft.title) { A.toast('Give the resource a title first.', 'error'); title.focus(); return; }
                if (!draft.cover) {
                    // No cover chosen: use the first picture in the article
                    const withPicture = draft.sections.find(section => section.image);
                    if (withPicture) draft.cover = withPicture.image;
                }
                if (fingerprint(draft) === before && !card.isNew) return finish(false);
                // Editing an existing article moves its "Last edited" date to today,
                // unless the administrator typed a date themselves.
                if (!card.isNew && draft.edited === editedBefore) draft.edited = A.today();
                card.article = draft;
                card.title = draft.title;
                card.author = draft.author;
                card.updated = draft.edited;
                card.cover = draft.cover;
                finish(true);
            };
            const onKey = e => {
                if (e.key === 'Escape' && !document.querySelector('.adm-backdrop')) cancel();
            };

            const overlay = el('div', { class: 'adm-editor' },
                el('div', { class: 'adm-editor-bar' },
                    el('span', { class: 'adm-editor-name', text: card.isNew ? 'New resource' : 'Editing resource' }),
                    el('span', { class: 'adm-editor-group' }, formatting),
                    el('span', { class: 'adm-editor-group' }, el('span', { text: 'Card picture' }), coverThumb, button('Choose…', chooseCover)),
                    el('span', { class: 'adm-editor-group adm-editor-end' }, button('Cancel', cancel), button('Done', done, ' adm-btn-primary'))),
                el('div', { class: 'adm-editor-page' },
                    hero,
                    el('section', { class: 'halal-article-section' },
                        el('div', { class: 'halal-intro' }, salam, intro),
                        sectionsHost,
                        el('button', {
                            type: 'button', class: 'adm-add adm-add-section',
                            onclick: change(() => { draft.sections.push(blankSection()); })
                        }, el('span', { class: 'adm-add-plus', text: '+' }), el('span', { text: 'Add a section' })),
                        el('div', { class: 'halal-closing' }, closing, signoff))));

            // Single-line fields never take a line break
            overlay.addEventListener('keydown', e => {
                if (e.key === 'Enter' && e.target.closest('.adm-line')) e.preventDefault();
            });
            // Pasting brings in plain text only, so foreign styling never reaches the page
            overlay.addEventListener('paste', e => {
                const target = e.target.closest ? e.target.closest('[contenteditable]') : null;
                if (!target) return;
                e.preventDefault();
                let text = e.clipboardData.getData('text/plain');
                if (target.classList.contains('adm-line')) text = text.replace(/\s+/g, ' ');
                document.execCommand('insertText', false, text);
            });
            document.addEventListener('keydown', onKey);

            drawSections();
            drawCover();
            document.execCommand('defaultParagraphSeparator', false, 'p');
            document.body.classList.add('adm-editor-open');
            document.body.append(overlay);
            if (card.isNew && !draft.title) title.focus();
        });
    }

    // ============================================
    // SAVING
    // ============================================
    async function plan() {
        const source = await A.repo.read(PAGE_PATH);
        const writes = [], deletes = [], summary = [];
        const taken = new Set(cards.concat(removedCards)
            .filter(card => card.file.startsWith('articles/'))
            .map(card => card.file.split('/')[1]));

        async function newFolder(titleText) {
            const base = A.slugify(titleText).slice(0, 50) || 'resource';
            for (let n = 1; ; n++) {
                const name = n === 1 ? base : base + '-' + n;
                if (!taken.has(name) && !(await A.repo.exists('articles/' + name))) { taken.add(name); return name; }
            }
        }

        const markup = [];
        for (const card of cards) {
            let file = card.file;
            let coverLink = card.cover ? (card.cover.external ? card.cover.url : card.cover.path && relativeLink(PAGE_DIR, card.cover.path)) : null;

            if (card.isNew || card.changed) {
                if (!file) file = 'articles/' + (await newFolder(card.title)) + '/index.html';
                const dir = dirOf(file);
                const assigned = new Map();     // new file -> where it will be written
                const pathFor = (ref, folder) => {
                    if (ref.path) return ref.path;
                    if (!assigned.has(ref)) {
                        assigned.set(ref, dir + folder + '/' + ref.name);
                        writes.push({ path: assigned.get(ref), data: ref.blob });
                    }
                    return assigned.get(ref);
                };
                const link = (ref, folder) => ref.external ? ref.url : relativeLink(dir, pathFor(ref, folder));

                writes.push({ path: file, data: articleHtml(source, dir, card.article, link) });
                if (card.cover && !card.cover.external) coverLink = relativeLink(PAGE_DIR, pathFor(card.cover, 'images'));

                const used = filesInUse(card.article);
                Array.from(new Set(card.article.removed))
                    .filter(path => path.startsWith(dir) && !used.has(path))
                    .forEach(path => deletes.push({ path: path }));

                summary.push((card.isNew ? 'New resource "' : 'Update resource "') + card.title + '" → ' + file);
            }
            markup.push(cardMarkup(card, coverLink, card.file ? card.href : relativeLink(PAGE_DIR, file), 16));
        }

        removedCards.forEach(card => {
            summary.push('Remove resource "' + card.title + '"');
            if (!card.file.startsWith('articles/')) return;
            const folder = 'articles/' + card.file.split('/')[1];
            const shared = cards.some(other => other.file.startsWith(folder + '/'));
            if (!shared) {
                deletes.push({ path: folder, recursive: true });
                summary.push('Delete the folder ' + folder + '/ (its article page, pictures and files)');
            }
        });

        if (!summary.length) summary.push('Reorder the resource cards');
        summary.push('Update the cards in ' + PAGE_PATH);
        writes.push({ path: PAGE_PATH, data: A.replaceRegion(source, 'cards', markup.join('\n\n'), ' '.repeat(16)) });
        return { writes: writes, deletes: deletes, summary: summary };
    }

    // ============================================
    // START
    // ============================================
    readCards();
    savedOrder = orderSignature();
    cardsHost.classList.add('adm-editing');
    drawCards();
    A.register({ isDirty: cardsDirty, plan: plan });

    // "Edit this article" on an article page lands here with #edit=<article file>
    const wanted = /^#edit=(.+)$/.exec(location.hash);
    if (wanted) {
        history.replaceState(null, '', location.pathname + location.search);
        const target = cards.find(card => card.file === decodeURIComponent(wanted[1]));
        if (target) editCard(target);
    }
})();
