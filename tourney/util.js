const YOUTUBE = "https://www.youtube.com";
const SPOTIFY = "https://open.spotify.com";

export const TIERS = ["S", "A", "B", "C", "D", "F"];
export const DEFAULT_TITLE = "LIST";
const URL_RE = /https?:\/\/\S+/i;

export function readJSON(key) {
	try {
		return JSON.parse(localStorage.getItem(key));
	} catch {
		return null;
	}
}

export function writeJSON(key, value) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {}
}

export function hostnameOf(url) {
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return url;
	}
}

export function initials(text) {
	const words = text.trim().split(/\s+/).filter(Boolean);
	const letters = words.length >= 2 ? words[0][0] + words[1][0] : (words[0] || "").slice(0, 2);
	return letters.toUpperCase();
}

export function el(tag, className, text) {
	const e = document.createElement(tag);
	if (className) e.className = className;
	if (text != null) e.textContent = text;
	return e;
}

export function button(label, className, onClick, title) {
	const b = el("button", className, label);
	b.type = "button";
	if (title) b.title = title;
	b.addEventListener("click", () => onClick());
	return b;
}

// Every card on the rank screen: ranked and unranked
export const rankCards = () => [...document.querySelectorAll("#tiers .card, #pool .card")];

// "1 card", "3 cards"
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const withHttps = (link) => (/^https?:\/\//i.test(link) ? link : "https://" + link);

// The tournament's copy of a card
export const seedItem = (tournament, seed) => tournament.seeds.find((s) => s.seed === seed);

// "Seed 3 · S tier"
export const seedTitle = ({ seed, tier }) => `Seed ${seed} · ${tier === "U" ? "unranked" : `${tier} tier`}`;

export function parseInput(text) {
	function parseRow(line) {
		const cols = line.split("\t").map((s) => s.trim());

		if (cols.length === 1) {
			const match = cols[0].match(URL_RE);
			if (match) {
				return { name: cols[0].slice(0, match.index).trim(), subtitle: "", link: match[0] };
			}
			return { name: cols[0], subtitle: "", link: "" };
		}

		if (cols.length === 2 && URL_RE.test(cols[1])) {
			return { name: cols[0], subtitle: "", link: cols[1] };
		}

		return {
			name: cols[0],
			subtitle: cols[1] || "",
			link: cols[2] || "",
			list: cols[3] ? cols[3].toUpperCase() : undefined, // list names are always in capitals
			rank: (cols[4] || "").toUpperCase(),
			order: parseInt(cols[5], 10) || 0, // place in its tier (1 = leftmost); 0 = not given
		};
	}

	const rows = text
		.split(/\r?\n/)
		.filter((line) => line.trim())
		.map(parseRow)
		.filter((row) => row.name || row.link);

	if (rows.length) {
		const row = rows[0];

		if (
			/^(team|name)$/i.test(row.name) ||
			/^(subtitle|stadium)\b/i.test(row.subtitle) ||
			/optional/i.test(row.subtitle) || 
			/^(subtitle\s*\/\s*)?link$/i.test(row.link) ||
			/optional/i.test(row.name)
		) {
			rows.shift();
		}
	}

	return rows.map((row) => ({
		...row,
		name: row.name || hostnameOf(row.link),
		link: row.link && URL_RE.test(row.link) ? row.link : "",
	}));
}

// Share links shorten YouTube links to "~ID", or "~ID@90" to start 90 seconds in (older ones "yt:ID")
const shortYouTube = (link) => /^(?:~|yt:)([\w-]{11})(?:@(\d+))?$/.exec(link || "");

// The full link again; any other link stays as it is
export function expandLink(link) {
	const [, id, start] = shortYouTube(link) || [];
	return id ? `${YOUTUBE}/watch?v=${id}${start ? `&t=${start}` : ""}` : link;
}

export function getYouTubeId(url) {
	const short = shortYouTube(url);
	if (short) return short[1];
	try {
		const u = new URL(/^[a-z][\w+.-]*:/i.test(url) ? url : "https://" + url); // "youtube.com/…" with no https://
		const host = u.hostname.replace(/^(www|m|music)\./, "");
		let id = null;
		if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
		else if (host === "youtube.com" || host === "youtube-nocookie.com") id = u.searchParams.get("v") || (u.pathname.match(/^\/(shorts|embed|live|v)\/([^/?#]+)/) || [])[2];
		return /^[\w-]{11}$/.test(id || "") ? id : null;
	} catch {
		return null;
	}
}

// Where a YouTube link starts, in seconds: ?t=90, ?t=90s, ?t=1m30s or ?start=90. 0: from the beginning
export function getYouTubeStart(url) {
	try {
		const params = new URL(withHttps(url)).searchParams;
		const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i.exec(params.get("t") || params.get("start") || "") || [];
		return (h || 0) * 3600 + (m || 0) * 60 + Number(s || 0);
	} catch {
		return 0;
	}
}

// { type, id } of a Spotify link: a track, album, playlist, artist, podcast or episode
export function getSpotify(url) {
	try {
		const u = new URL(withHttps(url));
		if (u.hostname !== "open.spotify.com" && u.hostname !== "play.spotify.com") return null;
		const m = u.pathname.match(/^\/(?:intl-[\w-]+\/)?(?:embed\/)?(?:user\/[^/]+\/)?(track|album|playlist|artist|show|episode)\/([A-Za-z0-9]{22})\/?$/);
		return m && { type: m[1], id: m[2] };
	} catch {
		return null;
	}
}

// What a link plays inside the page: { ytId, start } or { spotify: { type, id } }. null: nothing, it opens in a new tab
export function getMedia(link) {
	if (!link) return null;
	const ytId = getYouTubeId(link);
	if (ytId) return { ytId, start: getYouTubeStart(link) };
	const spotify = getSpotify(link);
	return spotify && { spotify };
}

export function linkKey(link) {
	if (!link) return "";
	const url = withHttps(link);
	const ytId = getYouTubeId(url);
	if (ytId) return "youtube:" + ytId;
	const spotify = getSpotify(url); // without the ?si=… that changes every time it's shared
	if (spotify) return `spotify:${spotify.type}:${spotify.id}`;

	try {
		const u = new URL(url);
		return (u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + u.search).toLowerCase();
	} catch {
		return url.toLowerCase();
	}
}

export function cardData(card) {
	const { name, subtitle, link, linkTitle, list } = card.dataset;
	return { name, subtitle, link, linkTitle, list };
}

export function setCardList(card, list) {
	list = String(list || "").toUpperCase(); // list names are always in capitals
	card.dataset.list = list;
	const tag = card.querySelector(".list-tag");
	tag.textContent = initials(list);
	tag.title = list;
}

// Another link to the same video, such as one with a different start time
export function setCardLink(card, link) {
	card.dataset.link = link;
	card.querySelector(".play-btn").href = link;
}

export function toBase64Url(bytes) {
	let bin = "";
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text) {
	const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
	const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function randomInt(n) {
	const a = new Uint32Array(1);
	crypto.getRandomValues(a);
	return a[0] % n;
}

export function shuffle(arr) {
	for (let i = arr.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		[arr[i], arr[j]] = [arr[j], arr[i]];
	}
	return arr;
}

// The title in capitals, with a number added if it's one of the taken ones
export function uniqueTitle(title, taken) {
	title = title.toUpperCase();
	if (!taken.has(title)) return title;
	let n = 2;
	while (taken.has(`${title} ${n}`)) n++;
	return `${title} ${n}`;
}

export function computeRounds(k) {
	const rounds = [];
	let entrants = k.slots;
	for (let r = 0; entrants.length > 1; r++) {
		const picks = (k.winners[r] ||= []);
		const matches = [];
		for (let m = 0; m < entrants.length / 2; m++) {
			const a = entrants[2 * m] ?? null;
			const b = entrants[2 * m + 1] ?? null;
			const bye = r === 0 && (a === null) !== (b === null);
			let winner = picks[m] ?? null;
			if (bye) winner = a ?? b;
			else if (a === null || b === null || (winner !== a && winner !== b)) winner = null;
			picks[m] = winner;
			matches.push({ a, b, winner, bye });
		}
		picks.length = matches.length;
		rounds.push(matches);
		entrants = matches.map((x) => x.winner);
	}
	k.winners.length = rounds.length;
	return rounds;
}

export function roundName(teams) {
	if (teams === 2) return "Final";
	if (teams === 4) return "Semi-finals";
	if (teams === 8) return "Quarter-finals";
	return `Round of ${teams}`;
}

export function thirdPlaceMatch(k, rounds) {
	if (rounds.length < 2) return null;
	const semis = rounds[rounds.length - 2];
	const loser = (x) => (x.bye || x.winner == null ? null : x.winner === x.a ? x.b : x.a);
	const a = loser(semis[0]);
	const b = loser(semis[1]);
	let winner = k.third ?? null;
	if (a == null || b == null || (winner !== a && winner !== b)) winner = null;
	k.third = winner;
	return { a, b, winner, bye: false };
}

export function finalLocked(k, rounds) {
	if (rounds.length < 2) return false;
	if (rounds[rounds.length - 2].some((s) => s.bye)) return false;
	const third = thirdPlaceMatch(k, rounds);
	return !!third && third.winner == null;
}

export function champion(t) {
	if (!t?.knockout) return null;
	const rounds = computeRounds(t.knockout);
	return rounds[rounds.length - 1][0].winner;
}

// The matches that can be played now: a round has to finish before the next one opens
export function openMatchesNow(k) {
	const rounds = computeRounds(k);
	const last = rounds.length - 1;
	const open = (x) => x && !x.bye && x.a != null && x.b != null && x.winner == null;
	for (let r = 0; r < last; r++) {
		if (rounds[r].every((x) => x.winner != null)) continue; // round finished
		return rounds[r].map((x, m) => (open(x) ? { r, m } : null)).filter(Boolean);
	}
	if (open(thirdPlaceMatch(k, rounds))) return [{ r: "3rd", m: 0 }];
	if (open(rounds[last][0]) && !finalLocked(k, rounds)) return [{ r: last, m: 0 }];
	return [];
}

// Videos and music only play inside the page when it's served over http/https, not opened from a file
export const canEmbed = () => location.protocol === "http:" || location.protocol === "https:";

// The player for what getMedia() found. maxSeconds: stops it there; 0 plays it all
export function mediaPlayer(media, title, autoplay = true, maxSeconds = 0) {
	return media.spotify ? spotifyPlayer(media.spotify, title, autoplay, maxSeconds) : youTubePlayer(media, title, autoplay, maxSeconds);
}

function youTubePlayer({ ytId, start }, title, autoplay, maxSeconds) {
	const params = new URLSearchParams({ rel: 0 });
	if (autoplay) params.set("autoplay", 1);
	if (start) {
		params.set("start", start);
		params.set("enablejsapi", 1); // so playFrom() can talk to it
	} else if (maxSeconds) params.set("end", maxSeconds);

	const player = el("iframe");
	player.src = `${YOUTUBE}/embed/${ytId}?${params}`;
	player.title = title || "Video";
	player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
	player.allowFullscreen = true;
	player.referrerPolicy = "strict-origin-when-cross-origin";
	if (start) playFrom(player, start, maxSeconds);
	return player;
}

// YouTube ignores the start time for some videos, so once it's playing it's sent there if it's anywhere else.
// That makes it forget an end time too, so the limit is kept here. It sends its state and position once it's
// told "listening"
function playFrom(player, start, maxSeconds) {
	const send = (message) => player.contentWindow.postMessage(JSON.stringify({ ...message, id: 1, channel: "widget" }), YOUTUBE);
	const command = (func, ...args) => send({ event: "command", func, args });
	const seekToStart = () => command("seekTo", start, true);
	const checkLimit = playbackLimit(maxSeconds, { pause: () => command("pauseVideo"), restart: seekToStart });
	let playing = false;
	let started = false; // it has been at the start time
	let soughtAt = 0;

	player.addEventListener("load", () => send({ event: "listening" }));
	window.addEventListener("message", function onMessage({ source, data }) {
		if (!player.isConnected) return window.removeEventListener("message", onMessage); // closed
		if (source !== player.contentWindow) return;
		const { playerState, duration, currentTime } = JSON.parse(data).info || {};
		if (playerState != null) playing = playerState === 1;
		if (duration && start >= duration) start = 0; // shorter than that: from the beginning
		if (currentTime == null) return;

		if (started) checkLimit(currentTime - start, playing);
		else if (playing && Math.abs(currentTime - start) < 3) started = true;
		else if (playing && Date.now() - soughtAt > 1000) { // otherwise it's on its way
			soughtAt = Date.now();
			seekToStart();
		}
	});
}

// Pauses a player at the limit (0: never). Played again after that, it restarts.
// Returns the function to call with how many seconds it has played, and whether it's playing
function playbackLimit(maxSeconds, { pause, restart }) {
	let stopped = false; // at the limit
	return (seconds, playing) => {
		const over = maxSeconds > 0 && seconds >= maxSeconds;
		if (over && playing) (stopped ? restart : pause)();
		stopped = over && (stopped || !playing);
	};
}

// Spotify's embed. Unlike YouTube's, its link can't say when to start or stop, so it's told
// with messages: it sends "ready" and its position, and takes "play", "pause" and "play_from_start"
function spotifyPlayer({ type, id }, title, autoplay, maxSeconds) {
	const player = el("iframe");
	player.src = `${SPOTIFY}/embed/${type}/${id}?utm_source=iframe-api`; // without this it sends no messages
	player.title = title || "Spotify";
	player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen; clipboard-write";

	// Its player is 152 or 352 high at most, so it's scaled up to fill a box the size of a video
	const box = el("div", "spotify-player");
	box.append(player);
	new ResizeObserver(() => {
		const height = box.clientHeight >= 352 ? 352 : 152;
		const scale = box.clientHeight / height;
		player.style.cssText = `width: ${box.clientWidth / scale}px; height: ${height}px; transform: scale(${scale})`;
	}).observe(box);

	const send = (command) => player.contentWindow.postMessage({ command }, SPOTIFY);
	const checkLimit = playbackLimit(maxSeconds, { pause: () => send("pause"), restart: () => send("play_from_start") });
	window.addEventListener("message", function onMessage({ source, data }) {
		if (!box.isConnected) return window.removeEventListener("message", onMessage); // closed
		if (source !== player.contentWindow) return;
		if (data.type === "ready") {
			send("load_complete_ack");
			if (autoplay) send("play");
		}
		if (data.type === "playback_update") checkLimit(data.payload.position / 1000, !data.payload.isPaused);
	});
	return box;
}

const TOAST_MS = 1000;
let toastTimer;

// A short message at the top right. type "error" shows it in red
export function showToast(message, type = "") {
	const toast = document.getElementById("toast");
	toast.textContent = message;
	toast.classList.toggle("error", type === "error");
	clearTimeout(toastTimer);
	if (!toast.showPopover) {
		toast.hidden = false;
		toastTimer = setTimeout(() => (toast.hidden = true), TOAST_MS);
		return;
	}
	if (toast.matches(":popover-open")) toast.hidePopover();
	toast.showPopover();
	toastTimer = setTimeout(() => { if (toast.matches(":popover-open")) toast.hidePopover(); }, TOAST_MS);
}
