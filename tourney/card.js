import {
	button,
	canEmbedVideo,
	el,
	expandLink,
	getYouTubeId,
	hostnameOf,
	readJSON,
	seedTitle,
	setCardList,
	writeJSON
} from "./util.js";

const TITLE_CACHE_KEY = "tierlist-title-cache";
const TITLE_CACHE = readJSON(TITLE_CACHE_KEY) || {};
const TITLE_LOOKUPS = {};

// The name and subtitle on hover, but not while the card is blurred
function updateTooltip(card) {
	const { name, subtitle, linkTitle } = card.dataset;
	const blurred = card.matches("body.blur-pool:not(.finished) #pool .card");
	card.title = blurred ? "" : [name, subtitle || linkTitle].filter(Boolean).join("\n");
}

// The YouTube title of a link, for cards with no subtitle. Remembered once found; one that isn't is looked up
// again only when the page is reloaded
function fetchTitle(url) {
	if (TITLE_CACHE[url]) return Promise.resolve(TITLE_CACHE[url]);
	if (TITLE_LOOKUPS[url]) return TITLE_LOOKUPS[url];

	async function fetchEmbedTitle(url) {
		const OEMBED = [
			(url) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`,
			(url) => `https://noembed.com/embed?url=${encodeURIComponent(url)}`,
		];

		for (const endpoint of OEMBED) {
			try {
				const res = await fetch(endpoint(url));
				if (!res.ok) continue;
				const data = await res.json();
				if (data.title) return data.title.trim();
			} catch {

			}
		}
		return null;
	}

	TITLE_LOOKUPS[url] = (async () => {
		if(/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(hostnameOf(url))) {
			const title = await fetchEmbedTitle(url);
			if (title) {
				TITLE_CACHE[url] = title;
				writeJSON(TITLE_CACHE_KEY, TITLE_CACHE);
				return title;
			}
		}
		return null;
	})();

	return TITLE_LOOKUPS[url];
}

// Makes the createCard() function: everything on a card, and what its buttons do.
// app is what it needs from app.js: getListName(), isLocked(), and the functions it calls.
export function cardMaker(app) {
	// static: a display-only copy for the tournament, with its seed (no editing or dragging)
	return function createCard(item, opts = {}) {
		item = { ...item, link: expandLink(item.link) };
		const card = el("div", "card");
		card.draggable = !opts.static;
		card.dataset.name = item.name;
		card.dataset.subtitle = item.subtitle || "";
		card.dataset.link = item.link || "";
		card.dataset.linkTitle = item.linkTitle || "";

		card.appendChild(el("div", "list-tag"));
		setCardList(card, item.list || app.getListName());

		const ytId = item.link && getYouTubeId(item.link);
		if (ytId) {
			card.classList.add("has-thumb");
			card.style.setProperty("--thumb", `url("https://i.ytimg.com/vi/${ytId}/mqdefault.jpg")`);
		}

		function onPlay(e) {
			if (!opts.static && !app.isLocked()) {
				e.preventDefault();
				app.openRankView(card); // ranking: open the card to rank it
			} else if (ytId && canEmbedVideo()) {
				e.preventDefault();
				app.openVideo(ytId, item.name);
			} // anything else: the normal link, in a new tab
		}

		const name = el("span", "name", item.name);
		const longestWord = Math.max(...item.name.split(/\s+/).map((w) => w.length));
		if (longestWord >= 15) name.classList.add("longer");
		else if (longestWord >= 11) name.classList.add("long");
		card.appendChild(name);

		const subtitle = item.subtitle || (item.link && item.linkTitle);
		if (subtitle) card.appendChild(el("span", "subtitle", subtitle));
		else if (item.link) {
			fetchTitle(item.link).then((title) => {
				if (!title) return; // no title — card just shows the name
				card.appendChild(el("span", "subtitle", title));
				card.dataset.linkTitle = title;
				app.save();
			});
		}

		if (item.link || !opts.static) {
			const play = el("a", "card-btn play-btn", "▶\uFE0E");
			if (item.link) {
				play.href = item.link;
				play.target = "_blank";
				play.rel = "noopener noreferrer";
				play.title = canEmbedVideo() && ytId ? "Play" : "Play (opens in a new tab)";
			} else {
				play.classList.add("no-link");
				play.setAttribute("role", "button");
				play.title = "Open to rank";
			}
			play.draggable = false;
			play.addEventListener("click", onPlay);
			card.appendChild(play);
		}

		card.addEventListener("pointerenter", () => updateTooltip(card));
		if (opts.static) {
			const badge = el("div", `seed-badge tier-${item.tier}`, `#${item.seed}`);
			badge.title = seedTitle(item);
			card.appendChild(badge);
			return card;
		}

		const edit = button("✎", "card-btn edit-btn", () => app.openEditor(card), "Edit");
		edit.draggable = false;
		card.appendChild(edit);

		app.makeDraggable(card);
		return card;
	};
}
