/**
 * AI Video Generator - Cloudflare Worker
 * Uses Agnes Video API for video generation.
 */

const CORS_HEADERS = {
	"Access-Control-Allow-Origin": "*",
	"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type",
};

const AGNES_VIDEO_URL = "https://apihub.agnes-ai.com/v1/videos";
const AGNES_STATUS_URL = "https://apihub.agnes-ai.com/agnesapi";
const AGNES_MODEL = "agnes-video-2.5-flash";

function getDailyKey(ip, dateStr) {
	return `daily_video:${ip}:${dateStr}`;
}
function todayStr() {
	const d = new Date();
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}
function secondsUntilMidnightUTC() {
	const now = Date.now();
	const midnight = new Date();
	midnight.setUTCHours(24, 0, 0, 0);
	return Math.floor((midnight.getTime() - now) / 1000);
}

class ClientVisibleError extends Error {
	constructor(
		message,
		status = 500,
		code = "provider_error",
		details = message,
	) {
		super(message);
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

function parseErrorMessage(text) {
	try {
		const parsed = JSON.parse(text);
		return (
			parsed.detail ||
			parsed.message ||
			parsed.error?.message ||
			parsed.error ||
			text
		);
	} catch {
		return text;
	}
}

async function requireJsonOk(response, label) {
	const text = await response.text();
	if (!response.ok)
		throw new Error(`${label} failed: ${parseErrorMessage(text)}`);
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(`${label} returned invalid JSON.`);
	}
}

function agnesHeaders(apiKey) {
	return {
		"Content-Type": "application/json",
		Authorization: `Bearer ${apiKey}`,
	};
}

async function createAgnesVideo(prompt, apiKey, seed) {
	if (!apiKey)
		throw new Error("Agnes API key is missing from the Worker secrets.");

	const submitted = await requireJsonOk(await fetch(AGNES_VIDEO_URL, {
			method: "POST",
			headers: agnesHeaders(apiKey),
			body: JSON.stringify({
				model: AGNES_MODEL,
				prompt,
				mode: "text",
				seconds: "5",
				size: "720P",
				aspect_ratio: "16:9",
				n: 1,
				...(Number.isInteger(seed) ? { seed } : {}),
			}),
		}), "Agnes video generation");
	const videoId = submitted.video_id || submitted.id || submitted.task_id;
	if (!videoId) throw new Error(`Agnes returned no video_id: ${JSON.stringify(submitted).slice(0, 700)}`);
	return videoId;
}

async function getAgnesVideo(videoId, apiKey) {
	if (!apiKey) throw new Error("Agnes API key is missing from the Worker secrets.");
	const url = new URL(AGNES_STATUS_URL);
	url.searchParams.set("video_id", videoId);
	url.searchParams.set("model_name", AGNES_MODEL);
	return requireJsonOk(await fetch(url, { headers: agnesHeaders(apiKey) }), "Agnes video status");
}

export default {
	async fetch(request, env, ctx) {
		if (request.method === "OPTIONS")
			return new Response(null, { headers: CORS_HEADERS });
		const url = new URL(request.url);
		if (request.method === "GET" && url.pathname.endsWith("/status")) {
			try {
				const videoId = url.searchParams.get("video_id");
				if (!videoId) return jsonResponse({ error: "video_id is required" }, 400);
				const result = await getAgnesVideo(videoId, env.AGNES_API_KEY);
				if (result.status === "failed") return jsonResponse({ error: result.error || result.message || "Agnes video generation failed.", status: "failed" }, 502);
				if (result.status !== "completed") return jsonResponse({ status: result.status || "processing" });
				if (!result.url) return jsonResponse({ error: "Agnes completed the video but returned no URL." }, 502);
				const videoResponse = await fetch(result.url);
				if (!videoResponse.ok) return jsonResponse({ error: `Agnes video download failed with status ${videoResponse.status}.` }, 502);
				return new Response(videoResponse.body, { headers: { "Content-Type": videoResponse.headers.get("Content-Type") || "video/mp4", "X-Video-Pipeline": "agnes-video-2.5-flash", ...CORS_HEADERS } });
			} catch (err) {
				return jsonResponse({ error: err.message || String(err) }, 502);
			}
		}
		if (request.method !== "POST")
			return new Response(
				JSON.stringify({ error: "Only POST method allowed" }),
				{
					status: 405,
					headers: { "Content-Type": "application/json", ...CORS_HEADERS },
				},
			);

		try {
			const { prompt, seed } = await request.json();
			if (!prompt?.trim())
				return new Response(JSON.stringify({ error: "Prompt is required" }), {
					status: 400,
					headers: { "Content-Type": "application/json", ...CORS_HEADERS },
				});

			const clientIP = request.headers.get("CF-Connecting-IP") || "unknown";
			const date = todayStr();
			const key = getDailyKey(clientIP, date);
			const limit = parseInt(env.DAILY_LIMIT || "15", 10);
			let usage = 0;
			if (env.RATE_LIMIT) {
				const stored = await env.RATE_LIMIT.get(key);
				if (stored !== null) usage = parseInt(stored, 10);
				if (usage >= limit)
					return new Response(
						JSON.stringify({
							error: `Daily limit reached (${limit} videos). Come back tomorrow!`,
						}),
						{
							status: 429,
							headers: { "Content-Type": "application/json", ...CORS_HEADERS },
						},
					);
			}

			const videoPrompt = prompt.trim().substring(0, 500);
			const videoId = await createAgnesVideo(videoPrompt, env.AGNES_API_KEY, seed);
			if (env.RATE_LIMIT)
				ctx.waitUntil(
					env.RATE_LIMIT.put(key, String(usage + 1), {
						expirationTtl: secondsUntilMidnightUTC(),
					}),
				);
			return jsonResponse({ video_id: videoId, status: "processing" }, 202);
		} catch (err) {
			console.error("Unhandled error:", err.message);
			const clientError =
				err instanceof ClientVisibleError
					? err
					: new ClientVisibleError(err.message || String(err));
			return new Response(
				JSON.stringify({
					error: clientError.message,
					code: clientError.code,
					details: clientError.details,
				}),
				{
					status: clientError.status,
					headers: { "Content-Type": "application/json", ...CORS_HEADERS },
				},
			);
		}
	},
};

function jsonResponse(data, status = 200) {
	return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
}
