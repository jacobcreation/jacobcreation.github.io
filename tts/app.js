const MODEL = 'microsoft/mai-voice-2.1-flash';
const DEFAULT_WORKER_URL = 'https://tts-pollinations-api.b4rjxr9lk.workers.dev';
const scriptInput = document.querySelector('#script');
const workerUrlInput = document.querySelector('#workerUrl');
const voiceInput = document.querySelector('#voice');
const formatInput = document.querySelector('#format');
const count = document.querySelector('#charCount');
const generateButton = document.querySelector('#generate');
const buttonLabel = document.querySelector('.button-label');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const audioPlayer = document.querySelector('#audioPlayer');
const downloadLink = document.querySelector('#downloadLink');
const audioInfo = document.querySelector('#audioInfo');
let currentAudioUrl = null;

workerUrlInput.value = localStorage.getItem('ttsWorkerUrl') ?? DEFAULT_WORKER_URL;

function speechEndpoint() {
  const workerUrl = workerUrlInput.value.trim();
  if (workerUrl) {
    const url = new URL(workerUrl);
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
      throw new Error('Worker URL must use HTTPS.');
    }
    return new URL('/api/speech', url.origin).toString();
  }
  if (location.hostname.endsWith('.workers.dev') || location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    return '/api/speech';
  }
  throw new Error('Paste your deployed Worker URL above, or open the app from its workers.dev address.');
}

function updateCount() {
  count.innerHTML = `${scriptInput.value.length.toLocaleString()} <span>/ 5,000</span>`;
}

function setStatus(message = '', kind = '') {
  status.textContent = message;
  status.className = `status ${kind}`.trim();
}

function explainError(message, code) {
  if (code === 401) return 'That API key was not accepted. Check it and try again.';
  if (code === 402) return 'The API key has no available balance for this request.';
  if (code === 429) return 'Too many requests right now. Wait a moment and try again.';
  if (message) return message.slice(0, 240);
  return 'Speech generation failed. Please try again.';
}

scriptInput.addEventListener('input', updateCount);
document.querySelector('#clearText').addEventListener('click', () => {
  scriptInput.value = '';
  updateCount();
  scriptInput.focus();
});

workerUrlInput.addEventListener('input', () => {
  if (workerUrlInput.value.trim()) localStorage.setItem('ttsWorkerUrl', workerUrlInput.value.trim());
  else localStorage.removeItem('ttsWorkerUrl');
});

generateButton.addEventListener('click', async () => {
  const input = scriptInput.value.trim();
  if (!input) {
    setStatus('Add some text to turn into speech.', 'error');
    scriptInput.focus();
    return;
  }
  let endpoint;
  try {
    endpoint = speechEndpoint();
  } catch (error) {
    setStatus(error.message, 'error');
    workerUrlInput.focus();
    return;
  }
  generateButton.disabled = true;
  buttonLabel.textContent = 'Creating your audio…';
  generateButton.querySelector('.button-arrow').textContent = '◌';
  setStatus('Connecting to Pollinations AI…');
  result.hidden = true;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: MODEL,
        input,
        voice: voiceInput.value,
        response_format: formatInput.value
      })
    });

    if (!response.ok) {
      const body = await response.text();
      let message = body;
      try {
        const parsed = JSON.parse(body);
        message = parsed.error?.message || parsed.message || body;
      } catch { /* Keep the response text for non-JSON errors. */ }
      throw Object.assign(new Error(explainError(message, response.status)), { status: response.status });
    }

    const blob = await response.blob();
    if (!blob.size) throw new Error('The API returned an empty audio file. Please try again.');
    if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
    currentAudioUrl = URL.createObjectURL(blob);
    audioPlayer.src = currentAudioUrl;
    downloadLink.href = currentAudioUrl;
    downloadLink.download = `vox-speech.${formatInput.value}`;
    const sizeMb = blob.size / (1024 * 1024);
    audioInfo.textContent = `${formatInput.value.toUpperCase()} · ${sizeMb < 1 ? `${Math.max(1, Math.round(blob.size / 1024))} KB` : `${sizeMb.toFixed(1)} MB`}`;
    result.hidden = false;
    setStatus('Your speech is ready.', 'success');
    result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    const message = error instanceof TypeError
      ? 'Could not reach Pollinations. Check your connection or try again later.'
      : error.message;
    setStatus(message, 'error');
  } finally {
    generateButton.disabled = false;
    buttonLabel.textContent = 'Generate speech';
    generateButton.querySelector('.button-arrow').textContent = '↗';
  }
});

window.addEventListener('pagehide', () => {
  if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
});

updateCount();
