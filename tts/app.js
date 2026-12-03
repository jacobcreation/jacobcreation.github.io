const MAI_MODEL = "microsoft/mai-voice-2.1-flash";
const DEFAULT_WORKER_URL = "https://tts-pollinations-api.b4rjxr9lk.workers.dev";
const scriptInput = document.querySelector("#script");
const workerUrlInput = document.querySelector("#workerUrl");
const voiceInput = document.querySelector("#voice");
const formatInput = document.querySelector("#format");
const count = document.querySelector("#charCount");
const generateButton = document.querySelector("#generate");
const buttonLabel = document.querySelector(".button-label");
const status = document.querySelector("#status");
const result = document.querySelector("#result");
const audioPlayer = document.querySelector("#audioPlayer");
const downloadLink = document.querySelector("#downloadLink");
const audioInfo = document.querySelector("#audioInfo");
const modelInput = document.querySelector("#model");
const deviceInput = document.querySelector("#device");
const deviceField = document.querySelector("#deviceField");
const modelNote = document.querySelector("#modelNote");
let currentAudioUrl = null;
let localEngine = null;
let loadedEngineKey = "";

const MODEL_INFO = {
	mai: "Cloud speech · English and Spanish voices · MP3, WAV, or Opus.",
	phonon: "Runs on your device · English · First use downloads about 45 MB and caches it in your browser.",
	kokoro: "Runs on your device · 28 English voices · First use downloads the model and caches it in your browser.",
};
const maiVoiceOptions = [...voiceInput.options].map(({ value, text }) => ({ value, text }));
const kokoroVoices = [
	"af_heart",
	"af_alloy",
	"af_aoede",
	"af_bella",
	"af_jessica",
	"af_kore",
	"af_nicole",
	"af_nova",
	"af_river",
	"af_sarah",
	"af_sky",
	"am_adam",
	"am_echo",
	"am_eric",
	"am_fenrir",
	"am_liam",
	"am_michael",
	"am_onyx",
	"am_puck",
	"am_santa",
	"bf_alice",
	"bf_emma",
	"bf_isabella",
	"bf_lily",
	"bm_daniel",
	"bm_fable",
	"bm_george",
	"bm_lewis",
];

workerUrlInput.value = localStorage.getItem("ttsWorkerUrl") ?? DEFAULT_WORKER_URL;
modelInput.value = localStorage.getItem("ttsModel") || "mai";
deviceInput.value = localStorage.getItem("ttsDevice") || "webgpu";

function updateModelControls() {
	const local = modelInput.value !== "mai";
	deviceField.hidden = !local;
	formatInput.disabled = local;
	voiceInput.disabled = modelInput.value === "phonon";
	if (modelInput.value === "mai") {
		voiceInput.replaceChildren(...maiVoiceOptions.map(({ value, text }) => new Option(text, value)));
	} else if (modelInput.value === "kokoro") {
		voiceInput.replaceChildren(...kokoroVoices.map((voice) => new Option(voice, voice)));
	} else {
		voiceInput.replaceChildren(new Option("Default · English", "default"));
	}
	modelNote.textContent = MODEL_INFO[modelInput.value];
	if (modelInput.value === "phonon") modelNote.textContent += " Phonon supports English only.";
	if (modelInput.value === "kokoro") modelNote.textContent += " Your text stays in this browser.";
	localStorage.setItem("ttsModel", modelInput.value);
}

modelInput.addEventListener("change", updateModelControls);
deviceInput.addEventListener("change", () => localStorage.setItem("ttsDevice", deviceInput.value));
updateModelControls();

function speechEndpoint() {
	const workerUrl = workerUrlInput.value.trim();
	if (workerUrl) {
		const url = new URL(workerUrl);
		if (url.protocol !== "https:" && url.hostname !== "localhost") {
			throw new Error("Worker URL must use HTTPS.");
		}
		return new URL("/api/speech", url.origin).toString();
	}
	if (
		location.hostname.endsWith(".workers.dev") ||
		location.hostname === "localhost" ||
		location.hostname === "127.0.0.1"
	) {
		return "/api/speech";
	}
	throw new Error("Paste your deployed Worker URL above, or open the app from its workers.dev address.");
}

function updateCount() {
	count.innerHTML = `${scriptInput.value.length.toLocaleString()} <span>/ 5,000</span>`;
}

function setStatus(message = "", kind = "") {
	status.textContent = message;
	status.className = `status ${kind}`.trim();
}

function explainError(message, code) {
	if (code === 401) return "That API key was not accepted. Check it and try again.";
	if (code === 402) return "The API key has no available balance for this request.";
	if (code === 429) return "Too many requests right now. Wait a moment and try again.";
	if (message) return message.slice(0, 240);
	return "Speech generation failed. Please try again.";
}

scriptInput.addEventListener("input", updateCount);
document.querySelector("#clearText").addEventListener("click", () => {
	scriptInput.value = "";
	updateCount();
	scriptInput.focus();
});

workerUrlInput.addEventListener("input", () => {
	if (workerUrlInput.value.trim()) localStorage.setItem("ttsWorkerUrl", workerUrlInput.value.trim());
	else localStorage.removeItem("ttsWorkerUrl");
});

generateButton.addEventListener("click", async () => {
	const input = scriptInput.value.trim();
	if (!input) {
		setStatus("Add some text to turn into speech.", "error");
		scriptInput.focus();
		return;
	}
	const selectedModel = modelInput.value;
	let endpoint;
	if (selectedModel === "mai") {
		try {
			endpoint = speechEndpoint();
		} catch (error) {
			setStatus(error.message, "error");
			workerUrlInput.focus();
			return;
		}
	}
	generateButton.disabled = true;
	buttonLabel.textContent = "Creating your audio…";
	generateButton.querySelector(".button-arrow").textContent = "◌";
	setStatus(
		selectedModel === "mai"
			? "Connecting to Pollinations AI…"
			: "Loading on-device speech model… first use may take a little while.",
	);
	result.hidden = true;

	try {
		let blob;
		if (selectedModel === "mai") {
			const response = await fetch(endpoint, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ model: MAI_MODEL, input, voice: voiceInput.value, response_format: formatInput.value }),
			});
			if (!response.ok) {
				const body = await response.text();
				let message = body;
				try {
					const parsed = JSON.parse(body);
					message = parsed.error?.message || parsed.message || body;
				} catch {
					/* Keep the response text for non-JSON errors. */
				}
				throw Object.assign(new Error(explainError(message, response.status)), { status: response.status });
			}
			blob = await response.blob();
		} else {
			blob = await generateOnDevice(selectedModel, input, deviceInput.value);
		}
		if (!blob.size) throw new Error("The API returned an empty audio file. Please try again.");
		if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
		currentAudioUrl = URL.createObjectURL(blob);
		audioPlayer.src = currentAudioUrl;
		downloadLink.href = currentAudioUrl;
		const extension = selectedModel === "mai" ? formatInput.value : "wav";
		downloadLink.download = `vox-speech.${extension}`;
		const sizeMb = blob.size / (1024 * 1024);
		audioInfo.textContent = `${extension.toUpperCase()} · ${selectedModel === "mai" ? "Pollinations" : `${selectedModel === "phonon" ? "Phonon" : "Kokoro"} · ${deviceInput.value === "webgpu" ? "WebGPU" : "CPU"}`} · ${sizeMb < 1 ? `${Math.max(1, Math.round(blob.size / 1024))} KB` : `${sizeMb.toFixed(1)} MB`}`;
		result.hidden = false;
		setStatus("Your speech is ready.", "success");
		result.scrollIntoView({ behavior: "smooth", block: "nearest" });
	} catch (error) {
		const message =
			error instanceof TypeError
				? selectedModel === "mai"
					? "Could not reach Pollinations. Check your connection or try again later."
					: "Could not load the on-device model. Check your connection and try again; model files download on first use."
				: error.message;
		setStatus(message, "error");
	} finally {
		generateButton.disabled = false;
		buttonLabel.textContent = "Generate speech";
		generateButton.querySelector(".button-arrow").textContent = "↗";
	}
});

async function generateOnDevice(model, input, device) {
	const engineKey = `${model}:${device}`;
	if (loadedEngineKey !== engineKey) {
		if (localEngine?.dispose) localEngine.dispose();
		if (localEngine?.close) localEngine.close();
		localEngine = null;
		loadedEngineKey = "";
		try {
			if (device === "webgpu" && !navigator.gpu)
				throw new Error("WebGPU is not available in this browser. Select CPU or use a WebGPU-enabled browser.");
			if (model === "phonon") {
				setStatus("Loading Phonon 31M… model files are cached after the first download.");
				const { PhononTTS } = await import("https://esm.sh/phonon-tts@0.7.0");
				localEngine = await PhononTTS.load({ lang: "en", device });
				if (localEngine.voices?.length) {
					voiceInput.replaceChildren(...localEngine.voices.map((voice) => new Option(voice, voice)));
					voiceInput.disabled = false;
				}
			} else {
				setStatus("Loading Kokoro 82M… model files are cached after the first download.");
				const { KokoroTTS } = await import("https://esm.sh/kokoro-js@1.2.1");
				localEngine = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", {
					dtype: device === "webgpu" ? "fp32" : "q8",
					device: device === "webgpu" ? "webgpu" : "wasm",
				});
			}
			loadedEngineKey = engineKey;
		} catch (error) {
			localEngine = null;
			throw error;
		}
	}
	setStatus(
		`Generating with ${model === "phonon" ? "Phonon 31M" : "Kokoro 82M"} on ${device === "webgpu" ? "WebGPU" : "CPU"}…`,
	);
	if (model === "phonon") return localEngine.synthWav(input);
	const audio = await localEngine.generate(input, { voice: voiceInput.value || "af_heart" });
	return audio.toBlob();
}

window.addEventListener("pagehide", () => {
	if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
});

updateCount();
