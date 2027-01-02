import {
	button,
	canEmbed,
	el,
	expandLink,
	getMedia,
	getSpotify,
	hostnameOf,
	readJSON,
	seedTitle,
	setCardList,
	writeJSON
} from "./util.js";

// Title lookups: the link goes on the end
const YOUTUBE_TITLE_API = "https://www.youtube.com/oembed?format=json&url=";
const NOEMBED_TITLE_API = "https://noembed.com/embed?url="; // for YouTube, when its own doesn't answer
const SPOTIFY_TITLE_API = "https://open.spotify.com/oembed?url=";
const YOUTUBE_THUMBNAILS = "https://i.ytimg.com/vi";

const TITLE_CACHE_KEY = "tierlist-title-cache";
const TITLE_CACHE = readJSON(TITLE_CACHE_KEY) || {};
const TITLE_LOOKUPS = {}; // the ones being looked up now

// The name and subtitle on hover, but not while the card is blurred
function updateTooltip(card) {
	const { name, subtitle, linkTitle } = card.dataset;
	const blurred = card.matches("body.blur-pool:not(.finished) #pool .card");
	card.title = blurred ? "" : [...new Set([name, subtitle || linkTitle])].filter(Boolean).join("\n");
}

// The YouTube or Spotify title of a link, for cards with no name or no subtitle. Remembered once found.
// lookup: ask YouTube or Spotify for one that isn't known yet; otherwise nothing is requested
function fetchTitle(url, lookup) {
	if (TITLE_CACHE[url]) return Promise.resolve(TITLE_CACHE[url]);
	if (TITLE_LOOKUPS[url]) return TITLE_LOOKUPS[url]; // already on its way
	if (!lookup) return Promise.resolve(null);

	async function fetchEmbedTitle(url) {
		const apis = getSpotify(url) ? [SPOTIFY_TITLE_API] : [YOUTUBE_TITLE_API, NOEMBED_TITLE_API];

		for (const api of apis) {
			try {
				const res = await fetch(api + encodeURIComponent(url));
				if (!res.ok) continue;
				const data = await res.json();
				if (data.title) return data.title.trim();
			} catch {

			}
		}
		return null;
	}

	TITLE_LOOKUPS[url] = (async () => {
		if (getSpotify(url) || /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(hostnameOf(url))) {
			const title = await fetchEmbedTitle(url);
			if (title) {
				TITLE_CACHE[url] = title;
				writeJSON(TITLE_CACHE_KEY, TITLE_CACHE);
				return title;
			}
		}
		delete TITLE_LOOKUPS[url]; // not found: the next add, edit or refresh tries again
		return null;
	})();

	return TITLE_LOOKUPS[url];
}

// Makes the createCard() function: everything on a card, and what its buttons do.
// app is what it needs from app.js: getListName(), isLocked(), and the functions it calls.
export function cardMaker(app) {
	// lookup: the card is being added or edited, or the page has just loaded, so its title may be looked up
	// static: a display-only copy for the tournament, with its seed (no editing or dragging)
	return function createCard(item, opts = {}) {
		const saved = item;
		item = { ...item, link: expandLink(item.link) };
		const card = el("div", "card");
		card.draggable = !opts.static;
		card.dataset.name = item.name;
		card.dataset.subtitle = item.subtitle || "";
		card.dataset.link = item.link || "";
		card.dataset.linkTitle = item.linkTitle || "";

		card.appendChild(el("div", "list-tag"));
		setCardList(card, item.list || app.getListName());

		const media = getMedia(item.link);
		if (media?.ytId) {
			card.classList.add("has-thumb");
			card.style.setProperty("--thumb", `url("${YOUTUBE_THUMBNAILS}/${media.ytId}/mqdefault.jpg")`);
		}

		function onPlay(e) {
			if (!opts.static && !app.isLocked()) {
				e.preventDefault();
				app.openRankView(card); // ranking: open the card to rank it
			} else if (media && canEmbed()) {
				e.preventDefault();
				app.openVideo(getMedia(card.dataset.link), item.name); // its start time can change
			} // anything else: the normal link, in a new tab
		}

		const name = card.appendChild(el("span", "name"));
		function showName(text) {
			name.textContent = text;
			const longestWord = Math.max(...text.split(/\s+/).map((w) => w.length));
			name.classList.toggle("longer", longestWord >= 15);
			name.classList.toggle("long", longestWord >= 11 && longestWord < 15);
		}
		showName(item.name);

		// Added as just a link: named after its site, until the title is found
		const unnamed = !!item.link && item.name === hostnameOf(item.link);
		if (unnamed) {
			fetchTitle(item.link, opts.lookup).then((title) => {
				if (!title) return; // no title: it keeps the site's name
				item.name = card.dataset.name = title;
				card.dataset.linkTitle = title;
				if (opts.static) saved.name = title; // the tournament's copy
				showName(title);
				app.save();
			});
		}

		const linkTitle = item.linkTitle === item.name ? "" : item.linkTitle; // already its name
		const subtitle = item.subtitle || (item.link && linkTitle);
		if (subtitle) card.appendChild(el("span", "subtitle", subtitle));
		else if (item.link && !unnamed && !item.linkTitle) {
			fetchTitle(item.link, opts.lookup).then((title) => {
				if (!title) return; // no title — card just shows the name
				if (title !== item.name) name.after(el("span", "subtitle", title)); // under the buttons, so it never covers ▶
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
				play.title = canEmbed() && media ? "Play" : "Play (opens in a new tab)";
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
