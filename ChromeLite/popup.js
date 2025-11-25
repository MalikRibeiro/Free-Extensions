document.addEventListener('DOMContentLoaded', async () => {
  // Elements
  const btnRecord = document.getElementById('btn-record');
  const btnStop = document.getElementById('btn-stop');
  const btnPlay = document.getElementById('btn-play');
  const btnExport = document.getElementById('btn-export');
  const btnImport = document.getElementById('btn-import');
  const fileInput = document.getElementById('file-input');
  const speedSelect = document.getElementById('speed-select');
  const loopInput = document.getElementById('loop-input');
  const statusText = document.getElementById('status-text');
  const btnPro = document.getElementById('btn-pro');

  // Load initial state
  const { appState, playbackSpeed } = await chrome.storage.local.get(['appState', 'playbackSpeed']);
  if (playbackSpeed && speedSelect) speedSelect.value = playbackSpeed;

  // UI Update Function
  function updateUI(state) {
    if (!statusText) return;

    if (state === 'recording') {
      statusText.textContent = "Recording...";
      statusText.style.color = "#e74c3c";
      if (btnRecord) btnRecord.disabled = true;
      if (btnStop) btnStop.disabled = false;
    } else if (state === 'playing') {
      statusText.textContent = "Playing...";
      statusText.style.color = "#2ecc71";
    } else {
      statusText.textContent = "Ready";
      statusText.style.color = "#a1a1a1";
      if (btnRecord) btnRecord.disabled = false;
      if (btnStop) btnStop.disabled = true;
    }
  }

  // Initial UI Update
  updateUI(appState);

  // --- Communication Helper ---
  function sendCommand(action, data = {}) {
    chrome.runtime.sendMessage({
      target: 'activeTab',
      data: { action, ...data }
    }, (response) => {
      if (chrome.runtime.lastError) {
        if (statusText) statusText.textContent = "Error: " + chrome.runtime.lastError.message;
        return;
      }

      if (response && !response.success) {
        if (statusText) {
          statusText.textContent = response.error || "Unknown Error";
          statusText.style.color = "orange";
        }
        if (action === 'startRecording' && btnRecord) {
          btnRecord.disabled = false;
        }
      } else {
        window.close();
      }
    });
  }

  // --- Event Listeners (Robust Checks) ---

  if (speedSelect) {
    speedSelect.addEventListener('change', () => {
      chrome.storage.local.set({ playbackSpeed: parseFloat(speedSelect.value) });
    });
  }

  if (btnRecord) {
    btnRecord.addEventListener('click', () => {
      if (statusText) statusText.textContent = "Initializing...";
      sendCommand('startRecording');
    });
  }

  if (btnStop) {
    btnStop.addEventListener('click', () => {
      sendCommand('stopRecording');
    });
  }

  if (btnPlay) {
    btnPlay.addEventListener('click', () => {
      const speed = speedSelect ? parseFloat(speedSelect.value) : 1;
      const loops = loopInput ? (parseInt(loopInput.value, 10) || 1) : 1;
      sendCommand('playMacro', { speed, loops });
    });
  }

  // Export Logic
  if (btnExport) {
    btnExport.addEventListener('click', async () => {
      const { macro } = await chrome.storage.local.get('macro');
      if (!macro || macro.length === 0) {
        if (statusText) statusText.textContent = "Nothing to export!";
        return;
      }
      const blob = new Blob([JSON.stringify(macro, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `macro_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    });
  }

  // Import Logic
  if (btnImport && fileInput) {
    btnImport.addEventListener('click', () => {
      fileInput.click();
    });

    fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
        try {
          const json = JSON.parse(event.target.result);
          // Validate structure
          let macroData = null;
          if (json && Array.isArray(json)) {
            macroData = json;
          } else if (json && Array.isArray(json.macro)) {
            macroData = json.macro;
          }

          if (macroData) {
            chrome.storage.local.set({ macro: macroData });
            if (statusText) {
              statusText.textContent = "Imported!";
              statusText.style.color = "#2ecc71";
            }
          } else {
            throw new Error("Invalid JSON format");
          }
        } catch (err) {
          console.error(err);
          if (statusText) {
            statusText.textContent = "Error: Invalid File";
            statusText.style.color = "orange";
          }
        }
      };
      reader.readAsText(file);
    });
  }

  // Pro Button Logic
  if (btnPro) {
    btnPro.addEventListener('click', () => {
      chrome.tabs.create({ url: 'https://malikribeiro.github.io/mouseMacro/' });
    });
  }
});
