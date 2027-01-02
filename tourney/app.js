import {
	DEFAULT_TITLE,
	TIERS,
	canEmbed,
	cardData,
	champion,
	getMedia,
	getYouTubeStart,
	linkKey,
	openMatchesNow,
	parseInput,
	plural,
	rankCards,
	readJSON,
	seedItem,
	setCardLink,
	setCardList,
	showToast,
	uniqueTitle,
	writeJSON
} from "./util.js";

import {
	createHeader,
	createSummaryRow,
	createToolbar,
	makeShareLink,
	shareRows,
	unpackList
} from "./navigation.js";
import { createViewport } from "./viewport.js";
import { createRankScreen } from "./rank.js";
import { createSelection } from "./select.js";
import { createTournament, createTournamentScreen, upgradeTournament } from "./tournament.js";
import { cardMaker } from "./card.js";
import { createDialogs } from "./dialog.js";

const STORAGE_KEY = "tierlist-state";
const LISTS_KEY = "tierlist-lists";

const savedCards = (list) => [...(list.pool || []), ...Object.values(list.tiers || {}).flat()];
// Everything in a saved list that carries a list name: its cards, and the tournament's copies of them
const taggedCards = (list) => [...savedCards(list), ...(list.tournament?.seeds || [])].filter((entry) => entry?.list);
const cardsIn = (zone) => [...zone.querySelectorAll(".card")].map(cardData);
const listCards = (list) => savedCards(list).map(toItem);
const newListId = () => "list-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const emptyList = (title) => ({ title, pool: [], tiers: {}, judgesGlobal: true }); // new lists use the Global judges

const viewport = createViewport(document.getElementById("viewport-root"), { onChange: () => summaryRow.renderZoom() });
const rankScreen = createRankScreen(viewport, { isLocked: () => !!tournament, save, rankRandom: () => dialogs.rankRandom() });
const pool = rankScreen.pool;

let listName = DEFAULT_TITLE;
let tournament = null;
let tierView = false;
let autoplayChampion = false;
let showSeeding = false;
let champView = true;
let store = null;
let judges = []; // judge names for the active tier list (its own, or store.globalJudges when Global)
let ownJudges = []; // the list's own judges (kept while it uses the Global ones)
let judgesGlobal = false; // the active list uses the Global judges

const createCard = cardMaker({
	getListName: () => listName,
	isLocked: () => !!tournament,
	save,
	makeDraggable: rankScreen.makeDraggable,
	openEditor: (card) => dialogs.openEditor(card),
	openRankView: (card) => dialogs.openRankView(card),
	openVideo: (media, title) => dialogs.openVideo(media, title),
});

const dialogs = createDialogs(document.getElementById("dialogs-root"), {
	getState: () => ({ store, tournament, judges, judgesGlobal, title: listName }),
	save,
	renderPage,
	listCards,
	addCards,
	createCard,
	moveToTier,
	shareRows: () => shareRows(listName),
	makeShareLink: (raw) => makeShareLink(raw, listName, tournament, judges),
	setJudgesGlobal,
	setTiebreaker,
	setPlayLimit,
	stopSelecting: () => selection.stop(),
	setMatchWinner,
	matchClosed,
});

const selection = createSelection(rankScreen.element, { onChange: renderBars });

const header = createHeader(document.getElementById("header-root"), {
	getState: headerState,
	switchTo,
	deleteList,
	createList,
	renameList,
	showPage,
});

const toolbar = createToolbar(document.getElementById("toolbar-root"), {
	getState: toolbarState,
	save,
	askConfirm: dialogs.askConfirm,
	openAdd: dialogs.openAdd,
	openShare: dialogs.openShare,
	openJudges: dialogs.openJudges,
	startTournament,
	unlock: rerank,
	playNext: dialogs.playNext,
	editSelected: () => dialogs.openListEditor(selection.cards()),
	deleteSelected: () => dialogs.deleteCards(selection.cards()),
});

const tournamentScreen = createTournamentScreen(viewport, {
	getState: () => ({ tournament, page: currentPage(), seeding: showSeeding, matchOpen: dialogs.isMatchOpen(), autoplay: autoplayChampion }),
	createCard,
	openMatch: dialogs.openMatch,
});

const summaryRow = createSummaryRow(document.getElementById("summary-root"), {
	getState: summaryState,
	getZoom: viewport.getZoom,
	togglePan: () => setPan(!rankScreen.isPanning()),
	toggleBlur: () => setBlur(!store.settings.blurPool),
	toggleSelecting: () => selection.toggle(),
	toggleSeeding,
	zoom: viewport.zoom,
	fit: viewport.fit,
});

// The page on screen: rank, locked (the tier list once it's started), tourney or champion
function currentPage() {
	if (!tournament) return "rank";
	if (tierView) return "locked";
	return champView && champion(tournament) != null ? "champion" : "tourney";
}

// What the header shows
function headerState() {
	const page = currentPage();
	return {
		page: page === "locked" ? "rank" : page,
		started: !!tournament,
		finished: !!tournament && champion(tournament) != null,
		title: listName,
		lists: store.lists,
		activeId: store.activeId,
	};
}

// What the summary row shows
function summaryState() {
	return { page: currentPage(), panning: rankScreen.isPanning(), blurred: !!store.settings.blurPool, selecting: selection.isOn(), seeding: showSeeding, teamCount: tournament?.seeds.length };
}

// What the toolbar shows
function toolbarState() {
	const page = currentPage();
	return {
		page: selection.isOn() ? "selecting" : page, // select mode has a toolbar of its own
		selectedCount: selection.cards().length,
		locked: page === "locked",
		cardCount: rankCards().length,
		judgeCount: judges.length,
		canPlay: !!tournament && openMatchesNow(tournament.knockout).length > 0,
	};
}

function save() {
	if (!store) return;
	store.lists[store.activeId] = snapshot();
	store.draft = dialogs.getDraft(); // text pasted but not yet added (shared by all lists)
	writeJSON(LISTS_KEY, store);
	renderBars();
}

function load() {
	store = readJSON(LISTS_KEY);
	if (!store?.lists || !Object.keys(store.lists).length) {
		const old = readJSON(STORAGE_KEY);
		const id = newListId();
		store = {
			activeId: id,
			lists: { [id]: old ? { title: old.title || DEFAULT_TITLE, pool: old.pool || [], tiers: old.tiers || {} } : emptyList(DEFAULT_TITLE) },
			draft: old?.draft || "",
		};
	}
	if (!store.lists[store.activeId]) store.activeId = Object.keys(store.lists)[0];
	store.settings ||= {};
	normaliseTitles();
	if (!Array.isArray(store.globalJudges)) store.globalJudges = []; // shared by every list with Global ticked

	dialogs.setDraft(store.draft || "");
	renderList(store.lists[store.activeId], { lookup: true });
	save();
}
load();
openSharedLink();

// lookup: find missing titles, when the page loads or the list is a new one from a share link
function renderList(list, { lookup = false } = {}) {
	selection.stop();
	document.querySelectorAll(".card").forEach((c) => c.remove());
	setTitle(list.title, true); // types itself out
	(list.pool || []).forEach((entry) => pool.appendChild(createCard(toItem(entry), { lookup })));
	Object.entries(list.tiers || {}).forEach(([tier, entries]) => {
		const zone = rankScreen.zone(tier);
		if (zone) entries.forEach((entry) => zone.appendChild(createCard(toItem(entry), { lookup })));
	});
	tournament = upgradeTournament(list.tournament);
	// Judges: the list's own, or the shared Global list (the same array, so edits reach every Global list)
	ownJudges = Array.isArray(list.judges) ? list.judges : [];
	judgesGlobal = !!list.judgesGlobal;
	judges = judgesGlobal ? store.globalJudges : ownJudges;
	dialogs.renderJudges();
	tierView = false; // a started list opens on its tournament
	renderPage();
}

function renderBars() {
	header.render();
	toolbar.render();
	summaryRow.render();
}

// Draws the page: the bars, and the screen in the viewport
function renderPage() {
	if (tournament && !tierView) selection.stop(); // off the rank screen
	document.body.classList.toggle("finished", !!tournament);
	document.body.classList.toggle("show-tiers", !!tournament && tierView);
	renderBars();
	if (tournament && !tierView) {
		tournamentScreen.render();
	} else {
		tournamentScreen.clear();
		rankScreen.render();
	}
	if (!dialogs.isMatchOpen()) autoplayChampion = false; // only right after the champion is crowned, once the pop-up is closed
}

function listTitles() {
	return new Set(Object.values(store.lists).map((list) => list.title));
}

function openList(id, options) {
	store.activeId = id;
	renderList(store.lists[id], options);
	save();
}

function createList() {
	save(); // keep the list we're leaving
	const id = newListId();
	store.lists[id] = emptyList(uniqueTitle(DEFAULT_TITLE, listTitles()));
	openList(id);
}

function setTitle(text, animate = false) {
	listName = (text || DEFAULT_TITLE).toUpperCase();
	document.title = listName;
	header.showTitle(listName, animate);
}

function normaliseTitles() {
	const seen = new Set();
	for (const list of Object.values(store.lists)) {
		list.title = uniqueTitle((list.title || DEFAULT_TITLE).replace(/\s+/g, " ").trim() || DEFAULT_TITLE, seen);
		seen.add(list.title);
		taggedCards(list).forEach((entry) => (entry.list = String(entry.list).toUpperCase()));
	}
}

// todo: next

function snapshot() {
	const list = { title: listName, pool: cardsIn(pool), tiers: {}, tournament, judges: judgesGlobal ? ownJudges : judges, judgesGlobal };
	TIERS.forEach((tier) => (list.tiers[tier] = cardsIn(rankScreen.zone(tier))));
	return list;
}

function toItem(entry) {
	if (typeof entry === "string") return { name: entry };
	if (entry.stadium && !entry.subtitle) return { ...entry, subtitle: entry.stadium };
	return entry;
}

function switchTo(id) {
	if (id === store.activeId || !store.lists[id]) return;
	save(); // keep the list we're leaving
	openList(id);
}

function toggleSeeding() {
	showSeeding = !showSeeding;
	renderPage();
}

function setMatchWinner(r, m, seed) {
	if (r === "3rd") tournament.knockout.third = seed;
	else tournament.knockout.winners[r][m] = seed;
	tournament.lastWinner = seed ?? null; // the bracket traces only this team's path
	// Just crowned the champion: show the Champion page, and play their video there
	if (seed != null && champion(tournament) === seed) {
		champView = true;
		if (canEmbed() && getMedia(seedItem(tournament, seed).link)) autoplayChampion = true;
	}
	save();
	renderPage();
}

function setPan(on) {
	rankScreen.setPan(on);
	store.settings.panBoard = on; // remembered next time
	save();
}

// Blurs the cards in the Unranked box
function setBlur(on) {
	document.body.classList.toggle("blur-pool", on);
	store.settings.blurPool = on; // remembered next time
	save();
}

// todo: async
async function deleteList(id) {
	const list = store.lists[id];
	const count = id === store.activeId ? rankCards().length : savedCards(list).length;
	if (!(await dialogs.askConfirm(`Delete the tier list "${list.title}"${count ? ` and its ${plural(count, "card")}` : ""}?`, "Delete"))) return;
	if (!store.lists[id]) return; // already gone

	delete store.lists[id];
	if (!Object.keys(store.lists).length) {
		const fresh = newListId();
		store.lists[fresh] = emptyList(DEFAULT_TITLE);
	}
	if (id === store.activeId) openList(Object.keys(store.lists)[0]);
	else save();
}

async function rerank() {
	if (!tournament) return;
	if (!(await dialogs.askConfirm("Unlock the tier list? The tournament will be lost.", "Unlock"))) return;
	tournament = null;
	tierView = false;
	save();
	renderPage();
	window.scrollTo({ top: 0 });
}

async function openSharedLink() {
	const m = location.hash.match(/^#share=([A-Za-z0-9_-]+)/);
	if (!m) return;
	history.replaceState(null, "", location.href.split("#")[0]);
	let list;
	try {
		list = await unpackList(m[1]);
	} catch {
		return showToast("That share link is broken or incomplete — ask for it again", "error");
	}
	save();
	const id = newListId();
	store.lists[id] = {
		...list,
		title: uniqueTitle(String(list.title || DEFAULT_TITLE), listTitles()),
		pool: Array.isArray(list.pool) ? list.pool : [],
		tiers: list.tiers && typeof list.tiers === "object" ? list.tiers : {},
		judges: Array.isArray(list.judges) ? list.judges : [],
		judgesGlobal: false,
	};
	openList(id, { lookup: true });
	showToast(`Opened shared tier list “${store.lists[id].title}”`);
}

// todo: state settings
if (store.settings.panBoard) setPan(true);
if (store.settings.blurPool) setBlur(true);
document.fonts?.ready.then(toolbar.size);

function startTournament() {
	tournament = createTournament();
	tierView = false;
	save();
	renderPage();
	document.getElementById("toolbar-root").scrollIntoView({ behavior: "smooth", block: "start" });
}

// No tier: back to Unranked
function moveToTier(card, tier) {
	(rankScreen.zone(tier) || pool).appendChild(card);
	save();
}

// Global: the list uses the judges shared by every list with it ticked; otherwise it gets its own copy
function setJudgesGlobal(on) {
	if (on) {
		if (!store.globalJudges.length) store.globalJudges.push(...judges);
		judges = store.globalJudges;
	} else {
		ownJudges = [...store.globalJudges];
		judges = ownJudges;
	}
	judgesGlobal = on;
	save();
}

// The type of tie-breaker, shared by every list
function setTiebreaker(id) {
	store.settings.tiebreaker = id;
	save();
}

// How many seconds a video plays for in the pop-up (0: no limit), shared by every list
function setPlayLimit(seconds) {
	store.settings.maxPlay = seconds;
	save();
}

// Champion crowned while the pop-up was open: add their video now that it's closed
function matchClosed() {
	if (tournament && (autoplayChampion || currentPage() === "champion")) renderPage();
}

function renameList(text) {
	const oldName = listName;
	// Names are in capitals and unique: one another list already has is refused (the old name stays)
	const typed = text.replace(/\s+/g, " ").trim().toUpperCase();
	const taken = !!typed && Object.entries(store.lists).some(([id, l]) => id !== store.activeId && l.title === typed);
	if (taken) showToast(`There's already a tier list called ${typed}`, "error");
	setTitle(!typed || taken ? oldName : typed);
	// Renaming the list re-tags the cards that belonged to it
	if (listName !== oldName) {
		document.querySelectorAll(".card").forEach((card) => {
			if (card.dataset.list === oldName) setCardList(card, listName);
		});
		const retag = (entry) => { if (entry.list === oldName) entry.list = listName; };
		// Cards copied into other tier lists (imported) keep showing where they're from
		for (const [id, other] of Object.entries(store.lists)) {
			if (id !== store.activeId && other.title !== oldName) taggedCards(other).forEach(retag); // another list with the same name keeps its own
		}
		// Started already? The tournament's copies of the cards follow the new name too
		if (tournament) {
			tournament.seeds.forEach(retag);
			renderPage();
		}
	}
	save();
}

// Once started: opens a page (rank, tourney or champion)
function showPage(page) {
	tierView = page === "rank";
	if (page === "tourney") champView = false; // the bracket, even once there's a champion
	if (page === "champion") champView = true; // the champion page (only once there is one)
	renderPage();
	window.scrollTo({ top: 0 });
}

// From the Add pop-up: pasted rows and share links, and the lists to import: { id, keepRank }
async function addCards(input, imports) {
	const before = rankCards();
	const usedLinks = new Set(before.map((card) => linkKey(card.dataset.link)));
	const claimed = new Set();
	let skipped = 0;
	let retimed = 0;
	let loaded = 0;
	let imported = 0;
	let broken = 0;

	// The card a pasted row is about, if it's already here
	const findCard = (item) => {
		const key = linkKey(item.link);
		const card = before.find(
			(c) =>
				!claimed.has(c) &&
				(!item.list || (c.dataset.list || listName) === item.list) &&
				(key ? linkKey(c.dataset.link) === key : !c.dataset.link && c.dataset.name.toLowerCase() === item.name.toLowerCase())
		);
		if (card) claimed.add(card);
		return card;
	};

	// A video that's already here, added with a different start time: its cards take the new one.
	// fill: only the cards that have none
	const retime = (link, fill = false) => {
		const start = getYouTubeStart(link);
		const cards = rankCards().filter((card) => {
			const current = getYouTubeStart(card.dataset.link);
			return start && start !== current && !(fill && current) && linkKey(card.dataset.link) === linkKey(link);
		});
		cards.forEach((card) => setCardLink(card, link));
		retimed += cards.length;
		return cards.length > 0;
	};

	// Into Unranked (or a tier), unless its link is already here
	const addNew = (item, zone = pool) => {
		const key = linkKey(item.link);
		if (key && usedLinks.has(key)) {
			skipped++;
			return false;
		}
		usedLinks.add(key);
		zone.appendChild(createCard(item, { lookup: true }));
		return true;
	};

	// Into its tier, at its place in the row
	const addRanked = (item) => {
		loaded++;
		const existing = findCard(item);
		if (existing && item.list) setCardList(existing, item.list); // badge as exported
		if (existing) retime(item.link);
		if (!existing) usedLinks.add(linkKey(item.link));
		const zone = rankScreen.zone(item.rank) || pool;
		zone.insertBefore(existing || createCard(item, { lookup: true }), zone.children[item.order - 1] ?? null);
	};

	// tagged: its cards keep the name of the list they're from (otherwise they become this list's own).
	// keepRank: they go in the tiers they had there, after the cards already in them
	const importList = (list, { tagged = false, keepRank = false } = {}) => {
		const add = (zone) => (entry) => {
			const item = toItem(entry);
			const from = tagged ? item.list || String(list.title || DEFAULT_TITLE) : undefined;
			if (!retime(item.link, true) && addNew({ ...item, list: from }, zone)) imported++;
		};
		(list.pool || []).forEach(add(pool));
		Object.entries(list.tiers || {}).forEach(([tier, entries]) => entries.forEach(add((keepRank && rankScreen.zone(tier)) || pool)));
	};

	const shareCodes = [];
	const text = input
		.split(/\r?\n/)
		.filter((line) => {
			const m = line.match(/#share=([A-Za-z0-9_-]+)/);
			if (m) shareCodes.push(m[1]);
			return !m;
		})
		.join("\n");
	const rows = parseInput(text);
	rows.filter((row) => !row.rank).forEach((row) => retime(row.link) || addNew(row));
	rows.filter((row) => row.rank).sort((a, b) => (a.order || Infinity) - (b.order || Infinity)).forEach(addRanked);
	imports.forEach(({ id, keepRank }) => { if (store.lists[id]) importList(store.lists[id], { tagged: true, keepRank }); });

	for (const code of shareCodes) {
		try {
			importList(await unpackList(code));
		} catch {
			broken++;
		}
	}

	const notes = [];
	if (loaded) notes.push(`Loaded ${plural(loaded, "card")} into their tiers`);
	if (imported) notes.push(`Imported ${plural(imported, "card")}`);
	if (retimed) notes.push(`Updated the start time of ${plural(retimed, "card")}`);
	if (skipped) notes.push(`Skipped ${plural(skipped, "duplicate")}`);
	if (broken) notes.push(`${plural(broken, "share link")} broken or incomplete`);
	if (notes.length) showToast(notes.join(" · "), skipped || broken ? "error" : "");
	save();
}

window.addEventListener("beforeunload", save);
