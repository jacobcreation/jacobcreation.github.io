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
const prepareModelsButton = document.querySelector("#prepareModels");
let currentAudioUrl = null;
let localEngine = null;
let loadedEngineKey = "";
let phononVoiceCatalog = [];
const registeredPhononVoices = new Set();
const PHONON_VOICE_CATALOG_URL = "https://huggingface.co/gradium/phonon-voices/resolve/main/voices.jsonl";
const PHONON_VOICE_BASE_URL = "https://huggingface.co/gradium/phonon-voices/resolve/main/";

const MODEL_INFO = {
	mai: "Cloud speech · English and Spanish voices · MP3, WAV, or Opus.",
	phonon: "Runs on your device · 37 English voices · First use downloads the model and caches it in your browser.",
	kokoro: "Runs on your device · 28 English voices · First use downloads the model and caches it in your browser.",
};
const maiVoiceOptions = [...voiceInput.options].map(({ value, text }) => ({ value, text }));
const kokoroVoices = [
	["af_heart", "Heart", "American English", "Female"],
	["af_alloy", "Alloy", "American English", "Female"],
	["af_aoede", "Aoede", "American English", "Female"],
	["af_bella", "Bella", "American English", "Female"],
	["af_jessica", "Jessica", "American English", "Female"],
	["af_kore", "Kore", "American English", "Female"],
	["af_nicole", "Nicole", "American English", "Female"],
	["af_nova", "Nova", "American English", "Female"],
	["af_river", "River", "American English", "Female"],
	["af_sarah", "Sarah", "American English", "Female"],
	["af_sky", "Sky", "American English", "Female"],
	["am_adam", "Adam", "American English", "Male"],
	["am_echo", "Echo", "American English", "Male"],
	["am_eric", "Eric", "American English", "Male"],
	["am_fenrir", "Fenrir", "American English", "Male"],
	["am_liam", "Liam", "American English", "Male"],
	["am_michael", "Michael", "American English", "Male"],
	["am_onyx", "Onyx", "American English", "Male"],
	["am_puck", "Puck", "American English", "Male"],
	["am_santa", "Santa", "American English", "Male"],
	["bf_alice", "Alice", "British English", "Female"],
	["bf_emma", "Emma", "British English", "Female"],
	["bf_isabella", "Isabella", "British English", "Female"],
	["bf_lily", "Lily", "British English", "Female"],
	["bm_daniel", "Daniel", "British English", "Male"],
	["bm_fable", "Fable", "British English", "Male"],
	["bm_george", "George", "British English", "Male"],
	["bm_lewis", "Lewis", "British English", "Male"],
];

workerUrlInput.value = localStorage.getItem("ttsWorkerUrl") ?? DEFAULT_WORKER_URL;
modelInput.value = localStorage.getItem("ttsModel") || "mai";
deviceInput.value = localStorage.getItem("ttsDevice") || "webgpu";

function updateModelControls() {
	const local = modelInput.value !== "mai";
	deviceField.hidden = !local;
	formatInput.disabled = local;
	voiceInput.disabled = modelInput.value === "phonon" && phononVoiceCatalog.length === 0;
	if (modelInput.value === "mai") {
		voiceInput.replaceChildren(...maiVoiceOptions.map(({ value, text }) => new Option(text, value)));
	} else if (modelInput.value === "kokoro") {
		voiceInput.replaceChildren(
			...kokoroVoices.map(([id, name, language, gender]) => new Option(`${name} · ${language} · ${gender}`, id)),
		);
	} else {
		voiceInput.replaceChildren(
			...(phononVoiceCatalog.length
				? phononVoiceCatalog.map(
						(voice) =>
							new Option(
								`${voice.name} · ${formatPhononLocale(voice.locale)} · ${capitalize(voice.gender)}`,
								voice.name,
							),
					)
				: [new Option("Select Phonon to load its English voices", "")]),
		);
	}
	modelNote.textContent = MODEL_INFO[modelInput.value];
	if (local) modelNote.textContent += " Model files are cached in this browser after download.";
	localStorage.setItem("ttsModel", modelInput.value);
}

modelInput.addEventListener("change", updateModelControls);
deviceInput.addEventListener("change", () => localStorage.setItem("ttsDevice", deviceInput.value));
updateModelControls();

prepareModelsButton.addEventListener("click", async () => {
	const device = deviceInput.value;
	const previousLabel = prepareModelsButton.textContent;
	prepareModelsButton.disabled = true;
	generateButton.disabled = true;
	prepareModelsButton.textContent = "Preparing models…";
	try {
		if (device === "webgpu" && !navigator.gpu) {
			throw new Error("WebGPU is not available in this browser. Select CPU or use a WebGPU-enabled browser.");
		}
		setStatus("Downloading Phonon 31M and its English voice catalog…");
		await ensureOnDeviceEngine("phonon", device);
		const preferredVoice =
			phononVoiceCatalog.find(({ name }) => name === localStorage.getItem("ttsPhononVoice")) || phononVoiceCatalog[0];
		if (preferredVoice) await registerPhononVoice(preferredVoice);

		setStatus("Downloading Kokoro 82M and its English voices…");
		await ensureOnDeviceEngine("kokoro", device);
		if (localEngine?.dispose) await localEngine.dispose();
		else if (localEngine?.close) await localEngine.close();
		localEngine = null;
		loadedEngineKey = "";
		registeredPhononVoices.clear();
		setStatus("Both models are cached in this browser for the selected backend.", "success");
	} catch (error) {
		setStatus(
			error instanceof TypeError
				? "Could not download the models. Check your connection and try again."
				: error.message,
			"error",
		);
	} finally {
		prepareModelsButton.disabled = false;
		generateButton.disabled = false;
		prepareModelsButton.textContent = previousLabel;
	}
});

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
	await ensureOnDeviceEngine(model, device);
	setStatus(
		`Generating with ${model === "phonon" ? "Phonon 31M" : "Kokoro 82M"} on ${device === "webgpu" ? "WebGPU" : "CPU"}…`,
	);
	if (model === "phonon") {
		const voice = phononVoiceCatalog.find(({ name }) => name === voiceInput.value);
		if (!voice) throw new Error("Choose a Phonon voice before generating speech.");
		await registerPhononVoice(voice);
		return localEngine.synthWav(input, { voice: voice.name });
	}
	const audio = await localEngine.generate(input, { voice: voiceInput.value || "af_heart" });
	return audio.toBlob();
}

async function ensureOnDeviceEngine(model, device) {
	const engineKey = `${model}:${device}`;
	if (loadedEngineKey === engineKey) return;
	if (localEngine?.dispose) await localEngine.dispose();
	else if (localEngine?.close) await localEngine.close();
	localEngine = null;
	loadedEngineKey = "";
	registeredPhononVoices.clear();
	try {
		if (device === "webgpu" && !navigator.gpu)
			throw new Error("WebGPU is not available in this browser. Select CPU or use a WebGPU-enabled browser.");
		if (model === "phonon") {
			setStatus("Loading Phonon 31M…");
			const { PhononTTS } = await import("https://esm.sh/phonon-tts@0.7.0");
			localEngine = await PhononTTS.load({ lang: "en", device });
			setStatus("Loading Phonon English voice list…");
			phononVoiceCatalog = await loadPhononVoiceCatalog();
			updateModelControls();
			const savedVoice = localStorage.getItem("ttsPhononVoice");
			if (phononVoiceCatalog.some((voice) => voice.name === savedVoice)) voiceInput.value = savedVoice;
		} else {
			setStatus("Loading Kokoro 82M…");
			const { KokoroTTS } = await import("https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js");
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

async function registerPhononVoice(voice) {
	if (!registeredPhononVoices.has(voice.name)) {
		await localEngine.addVoice(voice.name, new URL(voice.filename, PHONON_VOICE_BASE_URL).toString());
		registeredPhononVoices.add(voice.name);
	}
}

async function loadPhononVoiceCatalog() {
	const response = await fetch(PHONON_VOICE_CATALOG_URL);
	if (!response.ok) throw new Error("Could not load Phonon voices. Check your connection and try again.");
	const rows = (await response.text())
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line));
	return rows.filter((voice) => voice.language === "en" && voice.filename && voice.name);
}

function formatPhononLocale(locale = "en") {
	return { "en-us": "US English", "en-gb": "UK English" }[locale.toLowerCase()] || "English";
}

function capitalize(value = "") {
	return value ? value[0].toUpperCase() + value.slice(1) : "Voice";
}

voiceInput.addEventListener("change", () => {
	if (modelInput.value === "phonon" && voiceInput.value) localStorage.setItem("ttsPhononVoice", voiceInput.value);
});

window.addEventListener("pagehide", () => {
	if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
});

updateCount();
