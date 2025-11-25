// Background Service Worker - The Central Orchestrator

// Helper: Check if URL is restricted
function isRestrictedUrl(url) {
    if (!url) return true;
    const restricted = ['chrome://', 'edge://', 'about:', 'chrome.google.com/webstore', 'microsoftedge.microsoft.com/addons'];
    return restricted.some(r => url.startsWith(r));
}

// Helper: Ensure content script is loaded before sending message
async function sendMessageToActiveTab(message) {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        if (!tab) {
            return { success: false, error: "No active tab found." };
        }

        if (isRestrictedUrl(tab.url)) {
            return { success: false, error: "Cannot record on system pages or Web Store." };
        }

        // Try sending immediately first (fast path)
        try {
            await chrome.tabs.sendMessage(tab.id, { action: 'ping' });
        } catch (pingErr) {
            // If ping fails, script is likely not loaded. Inject it.
            console.log("Content script not ready, injecting...", pingErr);

            try {
                await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    files: ['content_script.js']
                });

                // Wait for script to initialize
                await new Promise(r => setTimeout(r, 200));
            } catch (injectErr) {
                // Ignore error if script is already injected (rare race condition)
                if (!injectErr.message.includes("already")) {
                    console.error("Injection failed:", injectErr);
                    return { success: false, error: "Failed to inject script. Refresh the page." };
                }
            }
        }

        // Send the actual message
        await chrome.tabs.sendMessage(tab.id, message);
        return { success: true };

    } catch (err) {
        console.error("Orchestrator Error:", err);
        return { success: false, error: err.message };
    }
}

// Listen for keyboard shortcuts
chrome.commands.onCommand.addListener(async (command) => {
    console.log(`Command received: ${command}`);

    let action = '';
    if (command === 'toggle-record') {
        const { appState } = await chrome.storage.local.get('appState');
        action = (appState === 'recording') ? 'stopRecording' : 'startRecording';
    } else if (command === 'stop-all') {
        action = 'stopRecording';
    } else if (command === 'play-macro') {
        action = 'playMacro';
    }

    if (action) {
        await sendMessageToActiveTab({ action });
    }
});

// Listen for messages from Popup and Content Script
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    // Handle Badge Updates
    if (request.action === 'updateBadge') {
        const text = request.text || '';
        const color = request.color || '#000000';
        chrome.action.setBadgeText({ text: text });
        chrome.action.setBadgeBackgroundColor({ color: color });
        sendResponse({ success: true });
        return;
    }

    // Forwarding commands from Popup to Active Tab
    if (request.target === 'activeTab') {
        sendMessageToActiveTab(request.data).then((result) => {
            sendResponse(result);
        });
        return true; // Async response
    }
});

// Restore Badge State on Tab Update (Navigation)
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' && tab.active) {
        const { appState } = await chrome.storage.local.get('appState');
        if (appState === 'recording') {
            chrome.action.setBadgeText({ text: 'REC' });
            chrome.action.setBadgeBackgroundColor({ color: '#e74c3c' });
        } else if (appState === 'playing') {
            chrome.action.setBadgeText({ text: 'PLAY' });
            chrome.action.setBadgeBackgroundColor({ color: '#2ecc71' });
        } else {
            chrome.action.setBadgeText({ text: '' });
        }
    }
});
