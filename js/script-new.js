// Rice MSA Website - Main JavaScript
// Dark Mode Toggle & Mobile Menu Functionality

// Where this script lives, so the administrator tools can be found from any page
const SITE_ROOT_URL = new URL('../', document.currentScript.src).href;

document.addEventListener('DOMContentLoaded', function() {
    // ============================================
    // DARK MODE TOGGLE
    // ============================================
    const darkModeToggle = document.getElementById('darkModeToggle');
    const body = document.body;

    // Check for saved theme preference or default to 'light'
    const currentTheme = localStorage.getItem('theme') || 'light';
    body.setAttribute('data-theme', currentTheme);

    // Update toggle state based on current theme
    if (currentTheme === 'dark') {
        darkModeToggle.classList.add('active');
    }

    // Dark mode toggle click handler
    darkModeToggle.addEventListener('click', function() {
        let theme = body.getAttribute('data-theme');

        if (theme === 'light') {
            body.setAttribute('data-theme', 'dark');
            darkModeToggle.classList.add('active');
            localStorage.setItem('theme', 'dark');
        } else {
            body.setAttribute('data-theme', 'light');
            darkModeToggle.classList.remove('active');
            localStorage.setItem('theme', 'light');
        }
    });

    // ============================================
    // MOBILE MENU TOGGLE
    // ============================================
    const menuIcon = document.getElementById('menuIcon');
    const navLinks = document.getElementById('navLinks');

    if (menuIcon && navLinks) {
        menuIcon.addEventListener('click', function() {
            navLinks.classList.toggle('active');
        });

        // Close menu when clicking outside
        document.addEventListener('click', function(event) {
            const isClickInsideMenu = navLinks.contains(event.target);
            const isClickOnMenuIcon = menuIcon.contains(event.target);

            if (!isClickInsideMenu && !isClickOnMenuIcon && navLinks.classList.contains('active')) {
                navLinks.classList.remove('active');
            }
        });
    }

    // ============================================

    // ============================================
    // SMOOTH SCROLLING FOR ANCHOR LINKS
    // ============================================
    document.querySelectorAll('a[href^="#"]').forEach(anchor => {
        anchor.addEventListener('click', function(e) {
            const href = this.getAttribute('href');
            if (href !== '#') {
                e.preventDefault();
                const target = document.querySelector(href);
                if (target) {
                    target.scrollIntoView({
                        behavior: 'smooth',
                        block: 'start'
                    });
                }
            }
        });
    });

    // ============================================
    // KEYBOARD ACCESSIBILITY FOR DARK MODE
    // ============================================
    darkModeToggle.setAttribute('role', 'button');
    darkModeToggle.setAttribute('aria-label', 'Toggle dark mode');
    darkModeToggle.setAttribute('tabindex', '0');

    darkModeToggle.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            darkModeToggle.click();
        }
    });

    // ============================================
    // CONSOLE MESSAGE
    // ============================================
    console.log('%c🌙 Rice MSA Website', 'font-size: 20px; font-weight: bold; color: #93CBF8;');
    console.log('%c✨ Built with Jeju Myeongjo font and love', 'font-size: 12px; color: #666;');
    console.log('%cDark mode is ' + (currentTheme === 'dark' ? 'enabled' : 'disabled'), 'font-size: 12px;');

    // ============================================
    // ADMIN LOGIN
    // ============================================

    // Inject overlay and label into the page
    document.body.insertAdjacentHTML('beforeend', `
        <div id="adminOverlay">
            <div id="adminLoginBox">
                <input type="text" id="adminUsername" placeholder="Username" autocomplete="off">
                <div id="adminPasswordWrapper">
                    <input type="password" id="adminPassword" placeholder="Password" autocomplete="off">
                    <button type="button" id="adminPasswordToggle" aria-label="Toggle password visibility">Show</button>
                </div>
                <div id="adminLoginError"></div>
                <button id="adminLoginBtn">Login</button>
            </div>
        </div>
        <div id="adminLabel">administrator</div>
    `);

    const adminOverlay = document.getElementById('adminOverlay');
    const adminLabel = document.getElementById('adminLabel');
    const adminLoginBtn = document.getElementById('adminLoginBtn');
    const adminLoginError = document.getElementById('adminLoginError');

    // The editing tools (js/admin/) are only downloaded for administrators
    function loadAdminTools() {
        if (window.MSA_SITE_ROOT) return;
        window.MSA_SITE_ROOT = SITE_ROOT_URL;

        const styles = document.createElement('link');
        styles.rel = 'stylesheet';
        styles.href = SITE_ROOT_URL + 'css/admin.css';
        document.head.appendChild(styles);

        const files = ['core.js'];
        if (document.getElementById('eventImages')) files.push('gallery.js');
        if (document.getElementById('resourceCards')) files.push('resources.js');
        (function next() {
            if (!files.length) return;
            const script = document.createElement('script');
            script.src = SITE_ROOT_URL + 'js/admin/' + files.shift();
            script.onload = next;
            document.body.appendChild(script);
        })();
    }

    // Restore session if already logged in
    if (sessionStorage.getItem('msaAdmin') === 'true') {
        adminLabel.classList.add('active');
        loadAdminTools();
    }

    // MSA held for 5 seconds logic
    const REQUIRED_KEYS = new Set(['m', 's', 'a']);
    const heldKeys = new Set();
    let adminTimer = null;

    document.addEventListener('keydown', function (e) {
        const key = e.key.toLowerCase();
        if (!REQUIRED_KEYS.has(key)) return;
        if (sessionStorage.getItem('msaAdmin') === 'true') return;   // already logged in
        heldKeys.add(key);

        if (heldKeys.size === 3 && !adminTimer) {
            adminTimer = setTimeout(function () {
                if (heldKeys.size === 3) {
                    adminOverlay.classList.add('active');
                    document.getElementById('adminUsername').focus();
                }
            }, 5000);
        }
    });

    document.addEventListener('keyup', function (e) {
        const key = e.key.toLowerCase();
        if (REQUIRED_KEYS.has(key)) {
            heldKeys.delete(key);
            if (adminTimer) {
                clearTimeout(adminTimer);
                adminTimer = null;
            }
        }
    });

    // Login button handler
    const ADMIN_HASH = '8b0b97932c748a27cad9c45084fc1a1a692e8e33229d74319edeea91cb2e85b6';

    async function hashPassword(password) {
        const encoder = new TextEncoder();
        const data = encoder.encode(password);
        const hashBuffer = await crypto.subtle.digest('SHA-256', data);
        return Array.from(new Uint8Array(hashBuffer))
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
    }

    adminLoginBtn.addEventListener('click', async function () {
        const password = document.getElementById('adminPassword').value;
        const hash = await hashPassword(password);
        if (hash === ADMIN_HASH) {
            sessionStorage.setItem('msaAdmin', 'true');
            adminOverlay.classList.remove('active');
            adminLabel.classList.add('active');
            adminLoginError.textContent = '';
            document.getElementById('adminPassword').value = '';
            document.getElementById('adminUsername').value = '';
            loadAdminTools();
        } else {
            adminLoginError.textContent = 'Incorrect password.';
            document.getElementById('adminPassword').value = '';
        }
    });

    // Allow pressing Enter to submit
    document.getElementById('adminPassword').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') adminLoginBtn.click();
    });

    // Toggle password visibility
    document.getElementById('adminPasswordToggle').addEventListener('click', function () {
        const pwInput = document.getElementById('adminPassword');
        const isHidden = pwInput.type === 'password';
        pwInput.type = isHidden ? 'text' : 'password';
        this.textContent = isHidden ? 'Hide' : 'Show';
    });

    // Logging out is done from the administrator bar (js/admin/core.js)
});
