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

export function updateTooltip(card) {
	const { name, subtitle, linkTitle } = card.dataset;
	card.title = [name, subtitle || linkTitle].filter(Boolean).join("\n");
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

export function parseInput(text, URL_RE) {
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

export function getYouTubeId(url) {
	const short = /^(?:~|yt:)([\w-]{11})$/.exec(url || "");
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

export function linkKey(link) {
	if (!link) return "";
	const url = /^https?:\/\//i.test(link) ? link : "https://" + link;
	const ytId = getYouTubeId(url);
	if (ytId) return "youtube:" + ytId;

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

export function uniqueTitle(base, store) {
	base = base.toUpperCase();
	const titles = new Set(Object.values(store.lists).map((l) => l.title));
	if (!titles.has(base)) return base;
	let n = 2;
	while (titles.has(`${base} ${n}`)) n++;
	return `${base} ${n}`;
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