// Prevent re-declaration errors if injected multiple times
if (typeof window.mouseMacroInitialized === 'undefined') {
    window.mouseMacroInitialized = true;

    let isRecording = false;
    let isPlaying = false;
    let playbackAborter = null;

    // --- Message Listener (Ping) ---
    chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
        if (request.action === 'ping') {
            sendResponse({ status: 'pong' });
        } else if (request.action === 'startRecording') {
            startRecording();
        } else if (request.action === 'stopRecording') {
            stopRecording();
        } else if (request.action === 'playMacro') {
            playMacro(request);
        }
    });

    // --- Smart CSS Selector Generator ---
    function getSmartSelector(el) {
        if (!(el instanceof Element)) return;

        // 1. Stable Attributes (QA/Testing friendly) - Highest Priority
        const attributes = ['data-testid', 'data-cy', 'aria-label', 'name', 'placeholder', 'title', 'alt', 'role'];
        for (const attr of attributes) {
            if (el.hasAttribute(attr)) {
                const val = el.getAttribute(attr);
                if (val) {
                    const selector = `[${attr}="${CSS.escape(val)}"]`;
                    if (document.querySelectorAll(selector).length === 1) {
                        return selector;
                    }
                    const tagSelector = `${el.tagName.toLowerCase()}${selector}`;
                    if (document.querySelectorAll(tagSelector).length === 1) {
                        return tagSelector;
                    }
                }
            }
        }

        // 2. ID (If it looks stable)
        if (el.id) {
            // Avoid IDs that look generated (e.g., containing long numbers)
            if (!/\d{5,}/.test(el.id)) {
                const idSelector = '#' + CSS.escape(el.id);
                if (document.querySelectorAll(idSelector).length === 1) {
                    return idSelector;
                }
            }
        }

        // 3. Class Combinations (Heuristic)
        if (el.className && typeof el.className === 'string') {
            const classes = el.className.split(/\s+/).filter(c => c.length > 2 && !c.match(/active|hover|focus|selected|ng-|react-/));
            if (classes.length > 0) {
                // Try single classes
                for (const cls of classes) {
                    const selector = '.' + CSS.escape(cls);
                    if (document.querySelectorAll(selector).length === 1) return selector;
                }
                // Try multi-class
                const multiClass = '.' + classes.map(c => CSS.escape(c)).join('.');
                if (document.querySelectorAll(multiClass).length === 1) return multiClass;
            }
        }

        // 4. Fallback: Hierarchical Path
        const path = [];
        while (el.nodeType === Node.ELEMENT_NODE) {
            let selector = el.nodeName.toLowerCase();
            if (el.id && !/\d{5,}/.test(el.id)) {
                selector += '#' + CSS.escape(el.id);
                path.unshift(selector);
                break;
            } else {
                let sib = el, nth = 1;
                while (sib = sib.previousElementSibling) {
                    if (sib.nodeName.toLowerCase() == selector) nth++;
                }
                if (nth != 1) selector += ":nth-of-type(" + nth + ")";
            }
            path.unshift(selector);
            el = el.parentNode;
        }
        return path.join(" > ");
    }

    // --- UI: Floating Overlays ---
    function createOverlay(type, text) {
        if (window.self !== window.top) return;

        const id = type === 'record' ? 'mm-recording-overlay' : 'mm-playing-overlay';
        if (document.getElementById(id)) return;

        const color = type === 'record' ? '#e74c3c' : '#2ecc71';
        const overlay = document.createElement('div');
        overlay.id = id;
        overlay.style.cssText = `
      position: fixed; bottom: 20px; left: 20px; z-index: 2147483647;
      background: #1e1e1e; color: white; padding: 12px 20px;
      border-radius: 50px; box-shadow: 0 4px 20px rgba(0,0,0,0.4);
      display: flex; align-items: center; gap: 15px;
      font-family: 'Segoe UI', sans-serif; border: 1px solid ${color};
      animation: slideIn 0.3s ease-out;
    `;

        const style = document.createElement('style');
        style.textContent = `
      @keyframes blink { 0% { opacity: 1; } 50% { opacity: 0.4; } 100% { opacity: 1; } }
      @keyframes slideIn { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
    `;
        document.head.appendChild(style);

        overlay.innerHTML = `
      <div style="width: 12px; height: 12px; background-color: ${color}; border-radius: 50%; ${type === 'record' ? 'animation: blink 1.5s infinite;' : ''}"></div>
      <span id="mm-status-text" style="font-weight: 600; font-size: 14px; letter-spacing: 0.5px;">${text}</span>
      <button id="mm-stop-btn-${type}" style="background: #333; border: 1px solid #555; color: #ccc; padding: 5px 12px; border-radius: 20px; cursor: pointer; font-size: 12px;">Stop</button>
    `;

        document.body.appendChild(overlay);
        document.getElementById(`mm-stop-btn-${type}`).addEventListener('click', stopRecording);
    }

    function removeOverlays() {
        if (window.self !== window.top) return;
        ['mm-recording-overlay', 'mm-playing-overlay'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.remove();
        });
    }

    function showToast(message) {
        if (window.self !== window.top) return;
        const toast = document.createElement('div');
        toast.style.cssText = `
      position: fixed; top: 20px; left: 50%; transform: translateX(-50%);
      background: rgba(0,0,0,0.8); color: white; padding: 10px 20px;
      border-radius: 5px; font-family: sans-serif; font-size: 14px;
      z-index: 2147483647; pointer-events: none; animation: fadeIn 0.5s;
    `;
        toast.textContent = message;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 3000);
    }

    // --- Event Handlers (Real-time Persistence) ---
    function handleInteraction(e) {
        if (!isRecording) return;
        if (e.target.closest('[id^="mm-"]')) return;

        if (e.type === 'keydown') {
            const tag = e.target.tagName.toLowerCase();
            if (tag === 'input' || tag === 'textarea') return;
        }

        const eventData = {
            type: e.type,
            selector: getSmartSelector(e.target),
            timestamp: Date.now(), // Absolute time, normalized later if needed
            value: e.target.value || '',
        };

        if (e.type === 'keydown') {
            eventData.key = e.key;
            eventData.code = e.code;
            eventData.ctrlKey = e.ctrlKey;
            eventData.shiftKey = e.shiftKey;
            eventData.altKey = e.altKey;
            eventData.metaKey = e.metaKey;
        }

        // Real-time Save
        chrome.storage.local.get(['macro'], (result) => {
            const macro = result.macro || [];
            // Normalize timestamp relative to first event if needed, 
            // but for simplicity we store absolute and player handles delays.
            // Actually, let's store relative to start to match previous logic, 
            // but we need 'startTime' persisted too. 
            // Simplified: Store absolute, Player calculates diffs.
            macro.push(eventData);
            chrome.storage.local.set({ macro });
        });

        if (e.type === 'click' || e.type === 'change') {
            const el = e.target;
            const originalOutline = el.style.outline;
            el.style.outline = "2px solid #e74c3c";
            setTimeout(() => el.style.outline = originalOutline, 300);
        }
    }

    function debounce(func, wait) {
        let timeout;
        return function (...args) {
            clearTimeout(timeout);
            timeout = setTimeout(() => func.apply(this, args), wait);
        };
    }

    const handleScroll = debounce((e) => {
        if (!isRecording) return;
        if (window.self !== window.top) return;

        const eventData = {
            type: 'scroll',
            scrollX: window.scrollX,
            scrollY: window.scrollY,
            timestamp: Date.now()
        };

        chrome.storage.local.get(['macro'], (result) => {
            const macro = result.macro || [];
            macro.push(eventData);
            chrome.storage.local.set({ macro });
        });
    }, 200);

    // --- Core Logic ---
    function startRecording() {
        if (isRecording) return;
        isRecording = true;

        // Clear storage on start
        chrome.storage.local.set({ macro: [], appState: 'recording' });
        chrome.runtime.sendMessage({ action: 'updateBadge', text: 'REC', color: '#e74c3c' });

        document.addEventListener('click', handleInteraction, true);
        document.addEventListener('input', handleInteraction, true);
        document.addEventListener('change', handleInteraction, true);
        document.addEventListener('keydown', handleInteraction, true);
        document.addEventListener('scroll', handleScroll, true);

        createOverlay('record', 'RECORDING...');
        showToast("Recording started");
    }

    function stopRecording() {
        if (isRecording) {
            isRecording = false;
            document.removeEventListener('click', handleInteraction, true);
            document.removeEventListener('input', handleInteraction, true);
            document.removeEventListener('change', handleInteraction, true);
            document.removeEventListener('keydown', handleInteraction, true);
            document.removeEventListener('scroll', handleScroll, true);

            chrome.storage.local.set({ appState: 'idle' });
            chrome.runtime.sendMessage({ action: 'recordingStopped' });
        }

        if (isPlaying) {
            isPlaying = false;
            if (playbackAborter) playbackAborter.abort();
            chrome.runtime.sendMessage({ action: 'playbackFinished' });
        }

        removeOverlays();
        chrome.storage.local.set({ appState: 'idle' });
        chrome.runtime.sendMessage({ action: 'updateBadge', text: '' });
    }

    // --- Playback Logic ---
    async function waitForElement(selector, timeout = 5000, signal) {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            if (signal?.aborted) throw new Error("Aborted");

            const el = document.querySelector(selector);
            if (el) {
                // Check visibility
                const rect = el.getBoundingClientRect();
                const isVisible = rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden';
                if (isVisible) return el;
            }
            await new Promise(r => setTimeout(r, 200));
        }
        return null;
    }

    async function playMacro(options = {}) {
        if (isPlaying || isRecording) return;

        let speedFactor = options.speed;
        if (!speedFactor) {
            const data = await chrome.storage.local.get('playbackSpeed');
            speedFactor = data.playbackSpeed || 1;
        }

        const loops = options.loops || 1;
        const data = await chrome.storage.local.get('macro');
        const events = data.macro || [];

        if (events.length === 0) {
            if (window.self === window.top) alert("No macro recorded!");
            return;
        }

        isPlaying = true;
        playbackAborter = new AbortController();
        const signal = playbackAborter.signal;

        createOverlay('play', 'PLAYING...');
        chrome.storage.local.set({ appState: 'playing' });
        chrome.runtime.sendMessage({ action: 'updateBadge', text: 'PLAY', color: '#2ecc71' });

        try {
            for (let currentLoop = 1; currentLoop <= loops; currentLoop++) {
                if (signal.aborted) break;

                let lastTime = events[0].timestamp;

                for (let i = 0; i < events.length; i++) {
                    if (signal.aborted) break;
                    const event = events[i];

                    // Update Overlay
                    const statusText = document.getElementById('mm-status-text');
                    if (statusText) statusText.textContent = `Loop ${currentLoop}/${loops} - Action ${i + 1}/${events.length}`;

                    // Timing
                    const delay = Math.max(0, event.timestamp - lastTime);
                    await new Promise(r => setTimeout(r, delay * (1 / speedFactor))); // Inverse speed factor for delay
                    lastTime = event.timestamp;

                    if (event.type === 'scroll') {
                        window.scrollTo({ top: event.scrollY, left: event.scrollX, behavior: 'smooth' });
                        continue;
                    }

                    // Find Element
                    const element = await waitForElement(event.selector, 3000, signal);

                    if (element) {
                        element.scrollIntoView({ behavior: 'smooth', block: 'center' });

                        // Visual Feedback
                        const originalBoxShadow = element.style.boxShadow;
                        element.style.boxShadow = "0 0 15px #2ecc71";
                        await new Promise(r => setTimeout(r, 200)); // Short visual cue

                        if (signal.aborted) {
                            element.style.boxShadow = originalBoxShadow;
                            break;
                        }

                        // Execute Action
                        try {
                            if (event.type === 'click') {
                                element.focus();
                                const opts = { bubbles: true, cancelable: true, view: window, composed: true, buttons: 1 };
                                element.dispatchEvent(new PointerEvent('pointerdown', opts));
                                element.dispatchEvent(new MouseEvent('mousedown', opts));
                                element.dispatchEvent(new PointerEvent('pointerup', opts));
                                element.dispatchEvent(new MouseEvent('mouseup', opts));
                                element.click();
                            } else if (event.type === 'input' || event.type === 'change') {
                                element.focus();

                                // Prototype Hack for React/Angular
                                let prototype = window.HTMLInputElement.prototype;
                                if (element instanceof HTMLTextAreaElement) prototype = window.HTMLTextAreaElement.prototype;
                                else if (element instanceof HTMLSelectElement) prototype = window.HTMLSelectElement.prototype;

                                const nativeSetter = Object.getOwnPropertyDescriptor(prototype, "value").set;
                                if (nativeSetter) nativeSetter.call(element, event.value);
                                else element.value = event.value;

                                element.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: event.value }));
                                element.dispatchEvent(new Event('change', { bubbles: true }));
                            } else if (event.type === 'keydown') {
                                element.focus();
                                element.dispatchEvent(new KeyboardEvent('keydown', {
                                    key: event.key, code: event.code,
                                    ctrlKey: event.ctrlKey, shiftKey: event.shiftKey,
                                    altKey: event.altKey, metaKey: event.metaKey,
                                    bubbles: true,
                                    cancelable: true,
                                    view: window,
                                    composed: true
                                }));
                            }
                        } catch (err) {
                            console.error("Action failed", err);
                        }
                        element.style.boxShadow = originalBoxShadow;
                    }
                }

                if (currentLoop < loops) await new Promise(r => setTimeout(r, 1000));
            }
        } catch (e) {
            if (e.message !== 'Aborted') {
                console.error("Playback error", e);
            }
        } finally {
            isPlaying = false;
            removeOverlays();
            chrome.storage.local.set({ appState: 'idle' });
            chrome.runtime.sendMessage({ action: 'playbackFinished' });
            chrome.runtime.sendMessage({ action: 'updateBadge', text: '' });
        }
    }

    // Check initial state on load (handle navigation during recording)
    chrome.storage.local.get(['appState'], (result) => {
        if (result.appState === 'recording') {
            startRecording();
        }
    });
}
