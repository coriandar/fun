import {
	readJSON,
	writeJSON,
	hostnameOf,
	el,
	updateTooltip,
	initials,
	parseInput,
	getYouTubeId,
	linkKey,
	cardData,
	setCardList,
	toBase64Url,
	fromBase64Url,
	shuffle,
	uniqueTitle,
	computeRounds,
	roundName
} from "./util.js";

import {
	penalty,
	spin,
	dice
} from "./tiebreak.js"

const STORAGE_KEY = "tierlist-state";
const TITLE_CACHE_KEY = "tierlist-title-cache";
const BLANK_DRAG_IMAGE = Object.assign(new Image(), { src: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" });
const DEFAULT_TITLE = "LIST";
const TITLE_CACHE = readJSON(TITLE_CACHE_KEY) || {};
const PENDING_TITLES = {};
const TOAST_TIMER = 1000;
const HOLD_MS = 300;
const URL_RE = /https?:\/\/\S+/i;
const TIER_ORDER = ["S", "A", "B", "C", "D", "F"];
const LISTS_KEY = "tierlist-lists";
const DEFAULT_TIEBREAKER = "penalty";
const TIEBREAKERS = {
	penalty: { label: "Penalty", action: "Take penalties", run: penalty, desc: "Kicks revealed one by one — best of 5, then sudden death." },
	wheel: { label: "Wheel", action: "Spin the wheel", run: spin, desc: "A ring of names — the highlight races round and crawls to a stop." },
	dice: { label: "Dice", action: "Roll the dice", run: dice, desc: "Both roll a d20; higher wins, a draw rolls again." },
};

const listCards = (list) => [...(list.pool || []), ...Object.values(list.tiers || {}).flat()].map(toItem);
const zones = () => document.querySelectorAll(".dropzone");
const panOn = () => document.body.classList.contains("pan-board");
const canEmbedVideo = () => location.protocol === "http:" || location.protocol === "https:";
const cardKey = (name, subtitle, link, list) => [name, subtitle, link, list].map((v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim()).join("\t");
const newListId = () => "list-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const emptyList = (title) => ({ title, pool: [], tiers: {}, judgesGlobal: true }); // new lists use the Global judges
const boardMid = () => [boardEl.clientWidth / 2, boardEl.clientHeight / 2];
const isCurrent = (x) => currentMatch && x.r === currentMatch.r && x.m === currentMatch.m;
const countCards = (list) => (list.pool || []).length + Object.values(list.tiers || {}).reduce((n, cards) => n + cards.length, 0);

const boardZoom = el("span", "pz-zoom");
const boardControls = el("div", "pz-controls");
const mainEl = document.querySelector("main");

const cardSizer = new ResizeObserver(sizeCards);
const tabEls = new Map();

const pool = document.getElementById("pool");
const namesInput = document.getElementById("names");
const tournamentEl = document.getElementById("tournament");
const stagesEl = document.getElementById("stages");
const clearBtn = document.getElementById("clear-btn");
const resetBtn = document.getElementById("reset-btn");
const shareBtn = document.getElementById("share-btn-ranking");
const finishBtn = document.getElementById("finish-btn");
const dropBtn = document.getElementById("list-drop-btn");
const dropEl = document.getElementById("list-drop");
const editDialog = document.getElementById("edit-dialog");
const editName = document.getElementById("edit-name");
const editSubtitle = document.getElementById("edit-subtitle");
const editLink = document.getElementById("edit-link");
const addDialog = document.getElementById("add-dialog");
const addForm = addDialog.querySelector("form");
const importBox = document.getElementById("import-lists");
const importOptions = document.getElementById("import-options");
const confirmDialog = document.getElementById("confirm-dialog");
const confirmOk = document.getElementById("confirm-ok");
const tabsEl = document.getElementById("list-tabs");
const titleEl = document.getElementById("title");
const exportDialog = document.getElementById("export-dialog");
const exportText = document.getElementById("export-text");
const shareNote = document.getElementById("share-note");
const shareLinkBtn = document.getElementById("share-link-mode");
const shareRawBtn = document.getElementById("share-raw-mode");
const tiebreakDialog = document.getElementById("tiebreak-dialog");
const boardEl = document.getElementById("board");
const boardInner = document.getElementById("board-inner");
const panBtns = [document.getElementById("pan-btn")]; // far left of the row under the tier list
const judgesGlobalBox = document.getElementById("judges-global");
// const judgesLockedBtn = document.getElementById("judges-btn-locked");
const judgesDialog = document.getElementById("judges-dialog");
const judgesList = document.getElementById("judges-list");
const judgeName = document.getElementById("judge-name");
const matchDialog = document.getElementById("match-dialog");
const matchNextBtn = document.getElementById("match-next");
const videoDialog = document.getElementById("video-dialog");
const videoFrame = document.getElementById("video-frame");
const rankPicker = document.getElementById("rank-picker");
const rankNext = document.getElementById("rank-next");

let listName = DEFAULT_TITLE;
let dragged = null;
let editingCard = null;
let shareMode = "link";
let shareRaw = "";
let shareLink = "";
let shareCards = 0;
let toastTimer;
let tournament = null;
let tierView = false;
let autoplayChampion = false;
let showSeeding = false;
let champView = true;
let touchDrag = null;
let store = null;
let boardView = null;
let boardDrag = null;
let boardPanned = false;
let typingTimer = null;
let judges = []; // judge names for the active tier list (its own, or store.globalJudges when Global)
let ownJudges = []; // the list's own judges (kept while it uses the Global ones)
let judgesGlobal = false; // the active list uses the Global judges
let tiebreakRun = 0; // bumped to cancel a tie-breaker that's still playing
let nextMode = false;
let currentMatch = null; // { r, m } showing in the pop-up
let bracketView = null; // { x, y, s } — kept while picking winners in the same tournament
let bracketViewFor = null; // which tournament the view belongs to
let pz = null; // the bracket currently on screen: { scroller, bracket, zoomLabel }
let rankCard = null; // the card showing

const newListBtn = document.createElement("button");
newListBtn.type = "button";
newListBtn.className = "tab-new";
newListBtn.textContent = "+";
newListBtn.title = "New tier list";
newListBtn.setAttribute("aria-label", "New tier list");
newListBtn.addEventListener("click", createList);

function save() {
	if (!store) return;
	store.lists[store.activeId] = snapshot();
	store.draft = namesInput.value; // text pasted but not yet added (shared by all lists)
	writeJSON(LISTS_KEY, store);
	renderTabs();
	updateBtn();
	renderStages();
	renderSummary();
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

	namesInput.value = store.draft || "";
	renderList(store.lists[store.activeId]);
	save();
}
load();
openSharedLink();

function renderImportOptions() {
	importOptions.replaceChildren();
	const others = Object.entries(store.lists).filter(([id]) => id !== store.activeId);
	importBox.hidden = !others.length;
	for (const [id, list] of others) {
		const n = listCards(list).length;
		const label = el("label", "import-option" + (n ? "" : " empty"));
		const box = document.createElement("input");
		box.type = "checkbox";
		box.value = id;
		box.disabled = !n;
		const note = `${n} card${n === 1 ? "" : "s"}`;
		label.append(box, el("span", "import-name", list.title), el("span", "import-count", note));
		importOptions.appendChild(label);
	}
}

function renderSummary() {
	const box = document.getElementById("tier-summary");
	const parts = [];
	let total = 0;
	for (const tier of ["S", "A", "B", "C", "D", "F"]) {
		const n = document.querySelectorAll(`.tier[data-tier="${tier}"] .card`).length;
		total += n;
		const item = el("span", "sum-item" + (n ? "" : " empty"));
		item.append(el("span", "sum-tier", tier), el("span", "sum-count", String(n))); // letter in a plain square
		parts.push(item);
	}
	const unranked = pool.querySelectorAll(".card").length;
	total += unranked;
	const u = el("span", "sum-item" + (unranked ? "" : " empty"));
	u.append(el("span", "sum-label", "Unranked"), el("span", "sum-count", String(unranked)));
	const t = el("span", "sum-item sum-total");
	t.append(el("span", "sum-label", "Total"), el("span", "sum-count", String(total)));
	box.replaceChildren();
	[...parts, u, t].forEach((item, i) => {
		if (i) box.appendChild(el("span", "sum-sep", "·"));
		box.appendChild(item);
	});
}

function renderList(list) {
	document.querySelectorAll(".card").forEach((c) => c.remove());
	setTitle(list.title, true); // types itself out
	(list.pool || []).forEach((entry) => pool.appendChild(createCard(toItem(entry))));
	Object.entries(list.tiers || {}).forEach(([tier, entries]) => {
		const zone = document.querySelector(`.tier[data-tier="${tier}"] .dropzone`);
		if (zone) entries.forEach((entry) => zone.appendChild(createCard(toItem(entry))));
	});
	tournament = upgradeTournament(list.tournament);
	// Judges: the list's own, or the shared Global list (the same array, so edits reach every Global list)
	ownJudges = Array.isArray(list.judges) ? list.judges : [];
	judgesGlobal = !!list.judgesGlobal;
	judges = judgesGlobal ? store.globalJudges : ownJudges;
	renderJudges();
	tierView = false; // a started list opens on its tournament
	renderTournament();
}

function renderTabs() {
	for (const [id, el] of tabEls) {
		if (!store.lists[id]) {
			el.remove();
			tabEls.delete(id);
		}
	}

	let prev = null;
	for (const [id, list] of Object.entries(store.lists)) {
		let tab = tabEls.get(id);
		if (!tab) {
			tab = createTab(id);
			tabEls.set(id, tab);
		}
		tab.classList.toggle("active", id === store.activeId);
		tab.classList.toggle("finished", !!list.tournament);
		tab.querySelector(".tab-open").title = list.title;
		tab.querySelector(".tab-initials").textContent = initials(list.title);
		tab.querySelector(".tab-name").textContent = list.title;
		tab.querySelector(".tab-delete").title = `Delete "${list.title}"`;

		const expected = prev ? prev.nextSibling : tabsEl.firstChild;
		if (tab !== expected) tabsEl.insertBefore(tab, expected);
		prev = tab;
	}
	if (tabsEl.lastChild !== newListBtn) tabsEl.appendChild(newListBtn);
}

function renderStages() {
	const stage = currentStage();
	const order = ["ranking", "tourney", "winner"];
	const at = order.indexOf(stage);
	// which view is on screen after Start
	const viewing = tierView ? "ranking" : stage === "winner" && !champView ? "tourney" : stage;
	stagesEl.querySelectorAll("li").forEach((li) => {
		const i = order.indexOf(li.dataset.stage);
		li.classList.toggle("done", i < at || stage === "winner");
		li.classList.toggle("current", i === at);
		li.classList.toggle("viewing", !!tournament && li.dataset.stage === viewing);
		li.title = !tournament ? ""
			: li.dataset.stage === "ranking" ? "View the tier list (locked)"
			: li.dataset.stage === "winner" ? (stage === "winner" ? "View the champion" : "")
			: "View the tournament bracket";
	});
}

function renderToolbar(t) {
	const onChampPage = champion(t) != null && champView;
	const currentTb = TIEBREAKERS[t.tiebreaker] || TIEBREAKERS[DEFAULT_TIEBREAKER];
	const upNext = nextOpenMatch(t.knockout);

	const head = el("div", "t-head");
	const leftBtnGroup = el("div", "buttons");
	const rightBtnGroup = el("div", "buttons");

	const judgesTourneyBtn = button(`Judge (${judges.length})`, "secondary", openJudges, "Add or remove the judges who vote on each match");
	leftBtnGroup.append(judgesTourneyBtn);

	const tbDefault = button( "Tiebreak", "secondary", openTiebreakPicker, `Default tie-breaker: ${currentTb.label} — click to change (each match can still pick another)`);
	leftBtnGroup.append(tbDefault); // Tiebreak

	const shareTourneyBtn = button("Share", "purple share-btn", openShare, "Share this tier list and its tournament as a link");
	rightBtnGroup.prepend(shareTourneyBtn);
	rightBtnGroup.style.marginLeft = "auto";

	const playBtn = button("Play", "success", goNext, upNext ? "Open the next match to play" : "Every match has been decided");
	playBtn.disabled = !upNext;
	rightBtnGroup.append(playBtn);

	if (onChampPage) {
		tbDefault.remove();
		playBtn.remove();
        judgesTourneyBtn.remove();
	} 

	head.append(leftBtnGroup, rightBtnGroup);
	tournamentEl.appendChild(head);
}

function renderTournament() {
	applyView();
	tournamentEl.hidden = !tournament;
	tournamentEl.replaceChildren();
	renderStages();
	if (!tournament) return;

	const t = tournament;
	const bySeed = new Map(t.seeds.map((s) => [s.seed, s]));
	const tierLabel = (tier) => (tier === "U" ? "unranked" : `${tier} tier`);

	const teamCard = (seed) => {
		const item = bySeed.get(seed);
		const card = createCard(item, { static: true });
		card.classList.add("mini");
		card.dataset.seed = seed;
		const badge = el("div", `seed-badge tier-${item.tier}`, `#${seed}`);
		badge.title = `Seed ${seed} · ${tierLabel(item.tier)}`;
		card.appendChild(badge);
		return card;
	};

	renderToolbar(t);

	const info = el("div", "t-info");

	const seedingBtn = button("Seed", "secondary" + (showSeeding ? " active" : ""), () => {
		showSeeding = !showSeeding;
		renderTournament();
	}, showSeeding ? "Hide the seeding list" : "Show the seeding list");

	seedingBtn.className = "small seed-toggle" + (showSeeding ? " open" : ""); // plain; bold only while open
	seedingBtn.setAttribute("aria-pressed", String(showSeeding));

	const infoMid = el("div", "t-info-mid");
	infoMid.append(seedingBtn, el("span", "t-meta", `${t.seeds.length} teams`));
	info.append(el("span"), infoMid);

	let seedPanel = null;
	if (showSeeding) {
		seedPanel = el("div", "seed-panel");
		const ol = el("ol", "seeding-list");
		t.seeds.forEach((s) => {
			const li = el("li");
			li.append(el("span", "seed-num", `#${s.seed}`), el("span", `tier-chip tier-${s.tier}`, s.tier), el("span", null, s.name));
			li.title = `Seed ${s.seed} · ${tierLabel(s.tier)}`;
			ol.appendChild(li);
		});
		seedPanel.appendChild(ol);
	}

	// Champion banner — on its own Champion page (the bracket is on the Tourney page)
	const winner = champion(t);
	const champPage = winner != null && champView;
	if (!champPage && !matchDialog.open) autoplayChampion = false;
	if (champPage) {
		// Champion page: stacked, full width — Champion, then 2nd, then 3rd — each with its place
		// number in a block on the left, styled like the S–F tier labels (1 gold, 2 silver, 3 bronze).
		// Champion: "Champion", the card (▶ inside), then the video
		const banner = el("div", "champion-banner");
		const card = teamCard(winner);
		card.classList.add("winner");
		banner.append(el("div", "champion-label", "Champion"), card);

		// YouTube player — only when the page is served over http(s); YouTube refuses embeds on pages
		// opened as a local file (Error 153)
		const ytId = getYouTubeId(bySeed.get(winner).link || "");
		if (ytId && canEmbedVideo()) {
			const player = document.createElement("iframe");
			player.className = "champion-video";
			// Autoplay only once the match pop-up is closed (e.g. after a tie-break in the Final)
			player.src = `https://www.youtube.com/embed/${ytId}?rel=0${autoplayChampion && !matchDialog.open ? "&autoplay=1" : ""}`;
			player.title = `${bySeed.get(winner).name} — video`;
			player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
			player.allowFullscreen = true;
			player.referrerPolicy = "strict-origin-when-cross-origin";
			banner.appendChild(player);
		}
		// only autoplay right after the champion is crowned — still pending while the pop-up is open
		if (!matchDialog.open) autoplayChampion = false;

		// 2nd (the Final's runner-up) and 3rd (third-place play-off winner): label, card, then the name
		const allRounds = computeRounds(t.knockout);
		const final = allRounds[allRounds.length - 1][0];
		const runnerUp = final.winner === final.a ? final.b : final.a;
		const thirdMatch = thirdPlaceMatch(t.knockout, allRounds);
		const place = (label, cls, seed) => {
			const box = el("div", `podium-place ${cls}`);
			box.appendChild(el("div", "podium-label", label));
			if (seed != null) {
				box.append(teamCard(seed), el("div", "podium-name", bySeed.get(seed).name));
			} else {
				box.append(el("div", "slot-empty", "—"), el("div", "podium-name", "Not played"));
			}
			return box;
		};

		const row = (num, cls, box) => {
			const r = el("div", `place-row ${cls}`);
			r.append(el("div", "place-label", num), box);
			return r;
		};
		const podium = el("div", "podium");
		podium.append(row("1", "gold", banner), row("2", "silver", place("2nd", "silver", runnerUp)));
		if (thirdMatch) podium.appendChild(row("3", "bronze", place("3rd", "bronze", thirdMatch.winner)));
		const page = el("div", "champion-page");
		page.appendChild(podium);
		tournamentEl.appendChild(page);
	}

	const knockout = t.knockout;
	const rounds = computeRounds(knockout);
	const bracketSec = el("section", "t-section knockout-sec");
	const scroller = el("div", "bracket-scroll");
	const bracket = el("div", "bracket");

	const boxes = new Map(); // "r:m" → match box, for the connector lines
	const matchBox = (match, r, m) => {
		const box = el("div", "match");
		boxes.set(`${r}:${m}`, box);
		for (const seed of [match.a, match.b]) {
			if (seed == null) {
				box.appendChild(el("div", "slot-empty", match.bye ? "bye" : ""));
				continue;
			}
			const card = teamCard(seed);
			if (match.winner != null) card.classList.add(match.winner === seed ? "winner" : "loser");
			box.appendChild(card);
		}

		const ready = !match.bye && match.a != null && match.b != null;
		if (ready && r === rounds.length - 1 && finalLocked(knockout, rounds)) {
			box.classList.add("locked");
			box.title = "Play the third-place match first";
			box.appendChild(el("div", "lock-badge", "LOCKED"));
		} else if (ready) {
			box.classList.add("playable");
			box.title = "Open this match";
			box.addEventListener("click", () => openMatch(r, m));
		}
		return box;
	};

	const roundColumn = (r, from, to, side) => {
		const col = el("div", `round ${side}`);
		col.appendChild(el("h4", null, roundName(rounds[r].length * 2)));
		const list = el("div", "matches");
		for (let m = from; m < to; m++) list.appendChild(matchBox(rounds[r][m], r, m));
		col.appendChild(list);
		return col;
	};

	const last = rounds.length - 1;
	for (let r = 0; r < last; r++) bracket.appendChild(roundColumn(r, 0, rounds[r].length / 2, "left"));

	const centre = el("div", "round centre");
	centre.appendChild(el("h4", null, roundName(2)));
	const centreList = el("div", "matches");
	const finalWrap = el("div", "final-wrap");
	finalWrap.appendChild(matchBox(rounds[last][0], last, 0));
	const trophy = el("div", "trophy");
	trophy.appendChild(el("div", "trophy-label", "Champion"));
	if (winner != null) {
		const card = teamCard(winner);
		card.classList.add("winner");
		trophy.appendChild(card);
	} else {
		trophy.appendChild(el("div", "slot-empty", "?"));
	}
	finalWrap.appendChild(trophy);

	// Third-place play-off (semi-final losers), under the trophy
	const third = thirdPlaceMatch(knockout, rounds);
	if (third) {
		const thirdWrap = el("div", "third-wrap");
		thirdWrap.append(el("h4", null, "Third place"), matchBox(third, "3rd", 0));
		finalWrap.appendChild(thirdWrap);
	}
	centreList.appendChild(finalWrap);
	centre.appendChild(centreList);
	bracket.appendChild(centre);

	for (let r = last - 1; r >= 0; r--) bracket.appendChild(roundColumn(r, rounds[r].length / 2, rounds[r].length, "right"));
	scroller.appendChild(bracket);
	bracketSec.append(scroller, info); // info line + Seed under the viewport
	tournamentEl.appendChild(bracketSec);
	if (champPage) bracketSec.style.display = "none"; // Champion page: banner only
	setupPanZoom(scroller, bracket, info); // zoom controls in the row under the viewport, beside Seed
	if (seedPanel) scroller.appendChild(seedPanel);

	const finalMatch = rounds[last][0];
	const finished = finalMatch && finalMatch.winner != null;
	const tracedIds = new Set(
		(finished ? [finalMatch.a, finalMatch.b] : [t.lastWinner]).filter((x) => x != null).map(String)
	);
	bracket.classList.toggle("finished", !!finished);
	const trace = () => {
		bracket.querySelectorAll("svg.bracket-lines path").forEach((p) => p.classList.toggle("done", tracedIds.has(p.dataset.winner)));
		bracket.querySelectorAll(".card[data-seed]").forEach((c) => c.classList.toggle("trace", tracedIds.has(c.dataset.seed)));
	};
	const drawLines = () => {
		drawBracketLines(bracket, boxes, rounds);
		trace();
	};
	new ResizeObserver(drawLines).observe(bracket);
	sizeButtons(); // the header's buttons are new
}

function renderRankPicker() {
	const current = rankCard.closest(".tier")?.dataset.tier ?? null;
	rankPicker.replaceChildren(
		...["F", "D", "C", "B", "A", "S"].map((t) => // low to high, left to right
			button(t, `rank-opt tier-${t}` + (t === current ? " picked" : ""), () => rankAs(t), `Put ${rankCard.dataset.name} in ${t}`)
		)
	);
	const next = nextUnranked();
	rankNext.disabled = !next;
	rankNext.title = next ? `Next unranked: ${next.dataset.name}` : "No unranked cards left";
}

function renderJudgeVotes(r, m, match) {
	const panel = document.getElementById("vs-judges");
	panel.replaceChildren();
	const matchBody = matchDialog.querySelector(".match-body");
	matchBody.querySelector(".tb-overlay")?.remove(); // fresh match view

	const key = `${r}:${m}`;
	tournament.votes ||= {};
	let v = tournament.votes[key];
	if (!v || v.a !== match.a || v.b !== match.b) v = { a: match.a, b: match.b, by: {} };

	const nameOf = (seed) => tournament.seeds.find((s) => s.seed === seed)?.name ?? `#${seed}`;
	// How this match was decided, if a tie-breaker was used (older saves stored v.wheel)
	const tb = v.tiebreak ?? (v.wheel != null ? { seed: v.wheel, method: "wheel" } : null);
	const decidedBy = tb && tb.seed === match.winner ? TIEBREAKERS[tb.method] : null;

	// Run a tie-breaker; its result becomes the match winner. It stays on screen until the pop-up closes.
	const runTiebreak = (method) => {
		const lock = (on) => matchDialog.querySelectorAll("button, select").forEach((b) => (b.disabled = on));
		lock(true); // no clicks while it plays out
		const runId = ++tiebreakRun;
		const alive = () => runId === tiebreakRun && matchDialog.open; // closing the pop-up cancels it
		// Re-use the area already on screen (running again replaces it)
		// Plays in an overlay over the match, so the pop-up doesn't change size (running again replaces it)
		matchBody.querySelector(".tb-overlay")?.remove();
		const overlay = matchBody.appendChild(el("div", "tb-overlay"));
		const area = overlay.appendChild(el("div", "wheel-area"));
		TIEBREAKERS[method].run(area, match, nameOf, (seed) => {
			if (!alive()) return;
			area.appendChild(el("p", "wheel-result", `${TIEBREAKERS[method].label}: ${nameOf(seed)} goes through!`));
			// Result stays up; Back to match shows the updated cards (✓ Winner) and lets you run it again
			const again = el("div", "buttons tb-after");
			again.append(
				button("Back", "secondary", () => overlay.remove(), "Hide the tie-breaker"),
				button("Again", "spin", () => runTiebreak(method), "Run the same tie-breaker again — the new result replaces this one")
			);
			area.appendChild(again);
			v.tiebreak = { seed, method };
			delete v.wheel;
			tournament.votes[key] = v;
			setMatchWinner(r, m, seed);
			lock(false);
			openMatch(r, m, { keepPanel: true }); // update the two cards (✓ Winner), keep the tie-breaker showing
		}, alive);
	};

	// Pick a method (starts on the tournament's default — change it for just this match) and run it
	const tiebreakRow = (prefix) => {
		const row = el("div", "spin-row");
		if (prefix) row.appendChild(el("span", "hint", prefix));
		const select = tiebreakSelect(tournament.tiebreaker);
		const go = button("TIE BREAK", "spin", () => runTiebreak(select.value), "Break the tie — fair 50/50");
		row.append(select, go);
		return row;
	};

	if (!judges.length) {
		// No judges: a tie-breaker is still there if you can't decide
		panel.appendChild(tiebreakRow(decidedBy ? `Decided by ${decidedBy.label}: ${nameOf(tb.seed)}.` : "Can't decide?"));
		return;
	}
	const countA = judges.filter((j) => v.by[j] === match.a).length;
	const countB = judges.filter((j) => v.by[j] === match.b).length;
	const waiting = judges.length - countA - countB;

	judges.forEach((judge) => {
		const row = el("div", "judge-row");
		row.appendChild(el("span", "judge-name", judge));
		for (const seed of [match.a, match.b]) {
			const voted = v.by[judge] === seed;
			const b = button(nameOf(seed), "vote" + (voted ? " active" : ""), () => {
				if (voted) delete v.by[judge]; // click again to take the vote back
				else v.by[judge] = seed;
				tournament.votes[key] = v;

				const a = judges.filter((j) => v.by[j] === match.a).length;
				const bCount = judges.filter((j) => v.by[j] === match.b).length;
				if (a + bCount === judges.length && a !== bCount) {
					setMatchWinner(r, m, a > bCount ? match.a : match.b); // everyone voted: majority wins
				} else {
					save();
					renderTournament();
				}
				openMatch(r, m); // refresh the pop-up
			}, voted ? `${judge} voted for ${nameOf(seed)} — click to take it back` : `${judge} votes for ${nameOf(seed)}`);
			row.appendChild(b);
		}
		panel.appendChild(row);
	});

	const tie = waiting === 0 && countA === countB;
	const status =
		waiting > 0 ? `Waiting for ${waiting} judge${waiting > 1 ? "s" : ""}.`
		: tie && decidedBy ? `It's a tie — decided by ${decidedBy.label}: ${nameOf(tb.seed)}.`
		: tie ? "It's a tie — break it below, or pick with the Winner buttons."
		: `Majority: ${nameOf(countA > countB ? match.a : match.b)}.`;
	panel.appendChild(el("p", "hint judges-status", status));
	// Always laid out so the pop-up doesn't change size when a tie appears — just invisible until then
	const tbRow = panel.appendChild(tiebreakRow());
	if (!tie) {
		tbRow.classList.add("reserved");
		tbRow.querySelectorAll("button, select").forEach((x) => (x.tabIndex = -1));
	}
}

function renderJudges() {
	judgesGlobalBox.checked = judgesGlobal;
	// judgesBtn.textContent = `Judge (${judges.length})`;
	// judgesLockedBtn.textContent = judgesBtn.textContent; // the Locked bar's copy
	sizeButtons(); // the label may have grown or shrunk
	judgesList.replaceChildren();

	judges.forEach((name, i) => {
		const li = el("li");
		li.appendChild(el("span", null, name));
		li.appendChild(button("×", "danger judge-remove", () => {
			judges.splice(i, 1);
			save();
			renderJudges();
		}, `Remove ${name}`));
		judgesList.appendChild(li);
	});
}

function renderToast(message, type = "") {
	const toast = document.getElementById("toast");
	toast.textContent = message;
	toast.classList.toggle("error", type === "error");
	clearTimeout(toastTimer);
	if (!toast.showPopover) {
		toast.hidden = false;
		toastTimer = setTimeout(() => (toast.hidden = true), TOAST_TIMER);
		return;
	}
	if (toast.matches(":popover-open")) toast.hidePopover();
	toast.showPopover();
	toastTimer = setTimeout(() => { if (toast.matches(":popover-open")) toast.hidePopover(); }, TOAST_TIMER);
}

function createList() {
	save();
	const id = newListId();
	store.lists[id] = emptyList(uniqueTitle(DEFAULT_TITLE, store));
	store.activeId = id;
	renderList(store.lists[id]);
	save();
	startRename(); // jump straight into naming it
}

function createTab(id) {
	const tab = document.createElement("div");
	tab.className = "tab";

	const open = document.createElement("button");
	open.type = "button";
	open.className = "tab-open";
	const badge = document.createElement("span");
	badge.className = "tab-initials";
	const name = document.createElement("span");
	name.className = "tab-name";
	open.append(badge, name);
	open.addEventListener("click", () => switchTo(id));

	const del = document.createElement("button");
	del.type = "button";
	del.className = "tab-delete";
	del.textContent = "×";
	del.addEventListener("click", () => deleteList(id));

	tab.append(open, del);
	return tab;
}

function createCard(item, opts = {}) {
	const shortYt = /^(?:~|yt:)([\w-]{11})$/.exec(item.link || "");
	if (shortYt) item = { ...item, link: "https://www.youtube.com/watch?v=" + shortYt[1] };
	const card = document.createElement("div");
	card.className = "card";
	card.draggable = !opts.static;
	card.dataset.name = item.name;
	card.dataset.subtitle = item.subtitle || "";
	card.dataset.link = item.link || "";
	card.dataset.linkTitle = item.linkTitle || "";

	const tag = document.createElement("div");
	tag.className = "list-tag";
	card.appendChild(tag);
	setCardList(card, item.list || listName);

	const ytId = item.link && getYouTubeId(item.link);
	if (ytId) {
		card.classList.add("has-thumb");
		card.style.setProperty("--thumb", `url("https://i.ytimg.com/vi/${ytId}/mqdefault.jpg")`);
	}

	const name = document.createElement("span");
	name.className = "name";
	name.textContent = item.name;

	const longestWord = Math.max(...item.name.split(/\s+/).map((w) => w.length));
	if (longestWord >= 15) name.classList.add("longer");
	else if (longestWord >= 11) name.classList.add("long");
	card.appendChild(name);

	const subtitle = document.createElement("span");
	subtitle.className = "subtitle";

	if (item.subtitle) {
		subtitle.textContent = item.subtitle;
		card.appendChild(subtitle);
	} else if (item.link) {
		if (item.linkTitle) {
			subtitle.textContent = item.linkTitle;
			card.appendChild(subtitle);
		} else {
			fetchTitle(item.link).then((title) => {
				if (!title) return; // no title — card just shows the name
				subtitle.textContent = title;
				card.appendChild(subtitle);
				card.dataset.linkTitle = title;
				updateTooltip(card);
				save();
			});
		}
	}

	if (item.link || !opts.static) {
		const play = document.createElement("a");
		play.className = "card-btn play-btn";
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
		play.textContent = "▶\uFE0E";
		card.appendChild(play);
	}

	updateTooltip(card);
	if (opts.static) return card;

	const edit = document.createElement("button");
	edit.type = "button";
	edit.className = "card-btn edit-btn";
	edit.draggable = false;
	edit.textContent = "✎";
	edit.title = "Edit";

	edit.addEventListener("click", () => openEditor(card));
	card.appendChild(edit);

	if (!opts.static) setupTouchDrag(card);

	card.addEventListener("dragstart", (e) => {
		if (tournament || touchDrag) {
			e.preventDefault(); // tier list is locked once finished
			return;
		}
		dragged = card;
		e.dataTransfer.effectAllowed = "move";
		e.dataTransfer.setData("text/plain", item.name);
		e.dataTransfer.setDragImage(BLANK_DRAG_IMAGE, 0, 0); // no picture under the cursor — the card shows in the row
		requestAnimationFrame(() => card.classList.add("dragging"));
	});

	card.addEventListener("dragend", () => {
		card.classList.remove("dragging");
		dragged = null;
		zones().forEach((z) => z.classList.remove("over"));
		save();
	});

	return card;
}

function createTournament() {
	const seeds = [];
	for (const tier of TIER_ORDER) {
		const cards = [...document.querySelectorAll(`.tier[data-tier="${tier}"] .card`)].map((c) => ({ ...cardData(c), tier }));
		seeds.push(...shuffle(cards));
	}
	// Auto seed (always on): cards still in Unranked go after the ranked tiers, in random order ("U" tier)
	const unranked = [...pool.querySelectorAll(".card")].map((c) => ({ ...cardData(c), tier: "U" }));
	seeds.push(...shuffle(unranked));
	seeds.forEach((s, i) => (s.seed = i + 1));

	return { seeds, knockout: seededBracket(seeds.length) };
}

function fetchTitle(url) {
	if (TITLE_CACHE[url]) return Promise.resolve(TITLE_CACHE[url]);
	if (PENDING_TITLES[url]) return PENDING_TITLES[url];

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

	PENDING_TITLES[url] = (async () => {
		if(/(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i.test(hostnameOf(url))) {
			const title = await fetchEmbedTitle(url);
			if (title) {
				TITLE_CACHE[url] = title;
				writeJSON(TITLE_CACHE_KEY, TITLE_CACHE);
				return title;
			}
		}
		return null;
	})().finally(() => delete PENDING_TITLES[url]);

	return PENDING_TITLES[url];
}

function setTitle(text, animate = false) {
	listName = (text || DEFAULT_TITLE).toUpperCase();
	document.title = listName;
	clearTimeout(typingTimer);
	titleEl.classList.remove("typing");
	const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
	if (!animate || reduce || document.activeElement === titleEl) {
		titleEl.textContent = listName;
		return;
	}
	titleEl.classList.add("typing");
	let n = 0;
	const step = () => {
		titleEl.textContent = listName.slice(0, n);
		if (n++ < listName.length) typingTimer = setTimeout(step, 55 + Math.random() * 70);
		else titleEl.classList.remove("typing");
	};
	step();
}

function normaliseTitles() {
	const up = (v) => (typeof v === "string" ? v.toUpperCase() : v);
	const seen = new Set();
	for (const list of Object.values(store.lists)) {
		let title = up(list.title || DEFAULT_TITLE).replace(/\s+/g, " ").trim() || DEFAULT_TITLE;
		if (seen.has(title)) {
			let n = 2;
			while (seen.has(`${title} ${n}`)) n++;
			title = `${title} ${n}`;
		}
		seen.add(title);
		list.title = title;
		[...(list.pool || []), ...Object.values(list.tiers || {}).flat()].forEach((entry) => {
			if (entry && typeof entry === "object" && entry.list) entry.list = up(entry.list);
		});
		(list.tournament?.seeds || []).forEach((seed) => {
			if (seed && seed.list) seed.list = up(seed.list);
		});
	}
}

function openEditor(card) {
	if (editDialog.open || tournament) return; // already editing, or the list is finished (locked)
	editingCard = card;
	const { name, subtitle, link } = cardData(card);
	editName.value = name;
	editSubtitle.value = subtitle || "";
	editLink.value = link || "";
	checkEditLink();
	editDialog.showModal();
	editName.select();
}

function openMatchesNow(k) {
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

function openVideo(ytId, title) {
	endRanking();
	videoFrame.replaceChildren(youTubePlayer(ytId, title));
	document.getElementById("video-title").textContent = title || "";
	if (!videoDialog.open) videoDialog.showModal();
}

function openRankView(card) {
	rankCard = card;
	const { name, subtitle, link } = card.dataset;
	const ytId = link && getYouTubeId(link);
	if (ytId && canEmbedVideo()) {
		videoFrame.replaceChildren(youTubePlayer(ytId, name));
	} else {
		const box = el("div", "video-placeholder");
		const a = el("a", "placeholder-play", "▶\uFE0E");
		a.href = link ? link : `https://www.google.com/search?tbm=isch&q=${name}+${subtitle}`;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		a.title = link ? `Open ${link}`  : "Search"
		box.appendChild(a);
		videoFrame.replaceChildren(box);
	}
	document.getElementById("video-title").textContent = name || "";
	rankPicker.hidden = false;
	rankNext.hidden = false;
	renderRankPicker();
	if (!videoDialog.open) videoDialog.showModal();
}

function openMatch(r, m, opts = {}) {
	if (!tournament) return;
	const match = getMatch(tournament.knockout, r, m);
	if (!match || match.a == null || match.b == null) return;
	const allRounds = computeRounds(tournament.knockout);
	if (r === allRounds.length - 1 && finalLocked(tournament.knockout, allRounds)) return; // 3rd place first

	if (r === "3rd") {
		document.getElementById("match-title").textContent = "Third-place play-off";
	} else {
		const matchesInRound = computeRounds(tournament.knockout)[r].length;
		document.getElementById("match-title").textContent =
			roundName(matchesInRound * 2) + (matchesInRound > 1 ? ` · Match ${m + 1}` : "");
	}

	const fillSide = (seed, container) => {
		const item = tournament.seeds.find((s) => s.seed === seed);
		const card = createCard(item, { static: true });
		const badge = el("div", `seed-badge tier-${item.tier}`, `#${seed}`);
		badge.title = `Seed ${seed}`;
		card.appendChild(badge);
		if (match.winner != null) card.classList.add(match.winner === seed ? "winner" : "loser");

		const isWinner = match.winner === seed;
		const pick = button(
			isWinner ? "✓ Winner" : "Winner",
			isWinner ? "won" : "", // purple once picked
			() => {
				setMatchWinner(r, m, isWinner ? null : seed); // pressing ✓ Winner again undoes it
				if (isWinner) openMatch(r, m); // undone: stay on this match
				else afterDecided(r, m); // stay, showing the result — Next moves on
			},
			isWinner ? "Undo this result" : `Send ${item.name} through`
		);
		container.replaceChildren(card, pick);
	};

	currentMatch = { r, m };
	// Next — or Finish on the last match of the tournament (the Final: the third-place play-off always comes
	// first). Finish is greyed out until the Final has a winner, then it closes the pop-up.
	const isFinal = r === computeRounds(tournament.knockout).length - 1;
	matchNextBtn.textContent = isFinal ? "Finish" : "Next";
	matchNextBtn.title = isFinal ? "Finish the tournament" : "Go to the next match to play";
	matchNextBtn.disabled = isFinal ? match.winner == null : !pickNext();
	fillSide(match.a, document.getElementById("vs-side-a"));
	fillSide(match.b, document.getElementById("vs-side-b"));
	if (!opts.keepPanel) renderJudgeVotes(r, m, match);
	if (!matchDialog.open) matchDialog.showModal();
}

function openTiebreakPicker() {
	if (!tournament) return;
	const current = TIEBREAKERS[tournament.tiebreaker] ? tournament.tiebreaker : TIEBREAKERS[DEFAULT_TIEBREAKER];
	const list = document.getElementById("tb-options");
	list.replaceChildren();
	for (const [id, t] of Object.entries(TIEBREAKERS)) {
		const option = button("", "tb-option" + (id === current ? " active" : ""), () => {
			tournament.tiebreaker = id;
			save();
			renderTournament();
			tiebreakDialog.close();
		}, id === current ? "Current default" : `Use ${t.label} by default`);
		option.append(el("span", "tb-option-label", t.label + (id === current ? "  ✓" : "")), el("span", "tb-option-desc", t.desc));
		list.appendChild(option);
	}
	tiebreakDialog.showModal();
}

function openJudges() {
	renderJudges();
	judgesDialog.showModal();
	judgeName.focus();
}

function openDrop() {
	dropEl.replaceChildren();

	for (const [id, list] of Object.entries(store.lists)) {
		const row = el("div", "list-drop-row");
		const item = document.createElement("button");
		item.type = "button";
		item.className = "list-drop-item" + (id === store.activeId ? " current" : "");
		item.append(el("span", "tab-initials", initials(list.title)), el("span", "list-drop-name", list.title));
		if (id === store.activeId) item.append(el("span", "list-drop-check", "✓"));
		item.addEventListener("click", () => {
			switchTo(id);
			closeDrop();
		});
		// ×: delete this list (asks first); the dropdown stays open, refreshed
		const del = document.createElement("button");
		del.type = "button";
		del.className = "list-drop-del";
		del.textContent = "×";
		del.title = `Delete "${list.title}"`;
		del.setAttribute("aria-label", `Delete ${list.title}`);
		del.addEventListener("click", () => deleteList(id).then(openDrop));
		row.append(item, del);
		dropEl.appendChild(row);
	}

	const add = document.createElement("button");
	add.type = "button";
	add.className = "list-drop-item list-drop-new";
	add.title = "New tier list";
	add.setAttribute("aria-label", "New tier list");
	add.textContent = "+";
	add.addEventListener("click", () => {
		closeDrop();
		createList();
	});

	dropEl.appendChild(add);
	dropEl.hidden = false;
	dropBtn.setAttribute("aria-expanded", "true");
	dropBtn.classList.add("active");
	dropEl.querySelector(".current")?.focus();
}

// todo: next






















function askConfirm(message, okLabel = "OK") {
	if (confirmDialog.open) return Promise.resolve(false);
	return new Promise((resolve) => {
		document.getElementById("confirm-text").textContent = message;
		confirmOk.textContent = okLabel;
		confirmDialog.returnValue = "";
		confirmDialog.addEventListener("close", () => resolve(confirmDialog.returnValue === "ok"), { once: true });
		confirmDialog.showModal();
		confirmOk.focus();
	});
}

function getInsertBefore(zone, x, y) {
	const cards = [...zone.querySelectorAll(".card:not(.dragging)")];
	for (const card of cards) {
		const r = card.getBoundingClientRect();
		const sameRow = y >= r.top && y <= r.bottom;
		if ((sameRow && x < r.left + r.width / 2) || y < r.top) {
			return card;
		}
	}
	return null;
}

function moveDraggedTo(zone, x, y) {
	const before = getInsertBefore(zone, x, y);
	if (before) {
		if (before !== dragged.nextSibling) zone.insertBefore(dragged, before);
	} else if (zone.lastElementChild !== dragged) {
		zone.appendChild(dragged);
	}
}

function setupTouchDrag(card) {
	card.addEventListener("touchstart", (e) => {
		if (tournament || e.touches.length !== 1 || e.target.closest(".card-btn, .edit-btn, .play-btn")) return;
		if (!card.closest("#tiers, #pool")) return;
		const t = e.touches[0];
		cancelTouchDrag();
		touchDrag = { card, x: t.clientX, y: t.clientY, startX: t.clientX, startY: t.clientY, active: false, scroll: 0 };
		touchDrag.timer = setTimeout(() => {
			if (!touchDrag || touchDrag.card !== card) return;
			touchDrag.active = true;
			dragged = card;
			card.classList.add("dragging", "touch-dragging");
			navigator.vibrate?.(25);
		}, HOLD_MS);
	}, { passive: true });

	card.addEventListener("touchmove", (e) => {
		if (!touchDrag || touchDrag.card !== card) return;
		const t = e.touches[0];
		touchDrag.x = t.clientX;
		touchDrag.y = t.clientY;
		if (!touchDrag.active) {
			// Moved before the hold finished: it's a scroll, not a drag
			if (Math.hypot(t.clientX - touchDrag.startX, t.clientY - touchDrag.startY) > 10) cancelTouchDrag();
			return;
		}
		e.preventDefault(); // no page scroll while carrying a card
		touchMoveCard();
		// Near the top or bottom of the screen: keep scrolling the page
		const edge = 70;
		const dir = t.clientY < edge ? -1 : t.clientY > innerHeight - edge ? 1 : 0;
		if (dir && !touchDrag.scroll) {
			const step = () => {
				if (!touchDrag?.active) return;
				const d = touchDrag.y < edge ? -1 : touchDrag.y > innerHeight - edge ? 1 : 0;
				if (!d) return (touchDrag.scroll = 0);
				window.scrollBy(0, d * 12);
				touchMoveCard();
				touchDrag.scroll = requestAnimationFrame(step);
			};
			touchDrag.scroll = requestAnimationFrame(step);
		}
	}, { passive: false });

	const end = (e) => {
		if (!touchDrag || touchDrag.card !== card) return;
		const wasActive = touchDrag.active;
		cancelTouchDrag();
		if (wasActive) {
			if (e.cancelable) e.preventDefault(); // no click after the drop
			save();
		}
	};
	card.addEventListener("touchend", end);
	card.addEventListener("touchcancel", end);
	// Holding a card: no phone menu (copy / open link…) — the hold picks it up instead
	card.addEventListener("contextmenu", (e) => {
		if (!tournament && card.closest("#tiers, #pool")) e.preventDefault();
	});
}
function touchMoveCard() {
	const hit = document.elementFromPoint(touchDrag.x, touchDrag.y);
	const zone = hit?.closest(".dropzone");
	zones().forEach((z) => z.classList.toggle("over", z === zone));
	if (zone) moveDraggedTo(zone, touchDrag.x, touchDrag.y);
}

function cancelTouchDrag() {
	if (!touchDrag) return;
	clearTimeout(touchDrag.timer);
	cancelAnimationFrame(touchDrag.scroll);
	if (touchDrag.active) {
		touchDrag.card.classList.remove("dragging", "touch-dragging");
		dragged = null;
		zones().forEach((z) => z.classList.remove("over"));
	}
	touchDrag = null;
}

function snapshot() {
	const list = { title: listName, pool: [...pool.querySelectorAll(".card")].map(cardData), tiers: {}, tournament, judges: judgesGlobal ? ownJudges : judges, judgesGlobal };
	document.querySelectorAll(".tier").forEach((tier) => {
		list.tiers[tier.dataset.tier] = [...tier.querySelectorAll(".card")].map(cardData);
	});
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
	store.activeId = id;
	renderList(store.lists[id]);
	save();
}

function button(label, className, onClick, title) {
	const b = el("button", className, label);
	b.type = "button";
	if (title) b.title = title;
	b.addEventListener("click", onClick);
	return b;
}

function seededBracket(count) {
	const size = 2 ** Math.ceil(Math.log2(Math.max(2, count)));
	let order = [1];
	while (order.length < size) { order = order.flatMap((s) => [s, (order.length * 2) + 1 - s]); }
	const slots = order.map((seed) => (seed <= count ? seed : null));
	return { slots, winners: [] };
}

function upgradeTournament(t) {
	if (!t) return null;
	if (t.groups || !t.knockout?.slots) return { seeds: t.seeds, knockout: seededBracket(t.seeds.length) };
	return t;
}

function thirdPlaceMatch(k, rounds) {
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

function finalLocked(k, rounds) {
	if (rounds.length < 2) return false;
	if (rounds[rounds.length - 2].some((s) => s.bye)) return false;
	const third = thirdPlaceMatch(k, rounds);
	return !!third && third.winner == null;
}

function nextOpenMatch(k) {
	return openMatchesNow(k)[0] ?? null;
}

function checkEditLink() {
	const link = editLink.value.trim();
	const except = editingCard;
	const key = linkKey(link);
	const other = key ? [...document.querySelectorAll(".card")].find((c) => c !== except && linkKey(c.dataset.link) === key) : null;
	editLink.setCustomValidity(other ? `This link is already used by "${other.dataset.name}"` : "");
}

function getMatch(k, r, m) {
	const rounds = computeRounds(k);
	return r === "3rd" ? thirdPlaceMatch(k, rounds) : rounds[r]?.[m];
}

function champion(t) {
	if (!t?.knockout) return null;
	const rounds = computeRounds(t.knockout);
	return rounds[rounds.length - 1][0].winner;
}

function updateBtn() {
	const total = document.querySelectorAll("#tiers .card, #pool .card").length;
	clearBtn.disabled = total < 2;
	resetBtn.disabled = total < 2;
	shareBtn.disabled = total < 2;
	finishBtn.disabled = total < 2;
}

function currentStage() {
	if (!tournament) return "ranking";
	return champion(tournament) != null ? "winner" : "tourney";
}

function applyView() {
	document.body.classList.toggle("finished", !!tournament);
	document.body.classList.toggle("show-tiers", !!tournament && tierView);
	titleEl.contentEditable = "false"; // editable only while renaming (Rename in the dropdown)
	titleEl.title = "Click to rename";
	sizeButtons();
}

function sizeButtons() {
	const root = document.documentElement;
	root.style.removeProperty("--btn-w"); // natural widths first
	const btns = [...document.querySelectorAll("#toolbar button, .t-head .buttons button, #locked-bar button")]
		.filter((b) => b.offsetParent !== null); // only the ones showing
	const widest = Math.max(0, ...btns.map((b) => b.offsetWidth));
	if (widest) root.style.setProperty("--btn-w", `${Math.ceil(widest)}px`);
}

function mapLinks(value, fn) {
	if (Array.isArray(value)) return value.map((v) => mapLinks(v, fn));
	if (!value || typeof value !== "object") return value;
	const out = {};
	for (const [k, v] of Object.entries(value)) out[k] = k === "link" ? fn(v) : mapLinks(v, fn);
	return out;
}

function showShare() {
	const link = shareMode === "link";
	shareLinkBtn.setAttribute("aria-pressed", String(link));
	shareRawBtn.setAttribute("aria-pressed", String(!link));
	exportText.classList.toggle("link", link);
	exportText.value = link ? shareLink || "Making the link…" : shareRaw;
	shareNote.textContent = link
		? location.protocol === "file:"
			? "Anyone who opens this link sees this tier list as it is now (or paste it into Add to bring its cards into Unranked). This page is opened from a file — put it online (e.g. GitHub Pages) so the link works on other devices."
			: tournament
				? "Anyone who opens this link sees this tier list and its tournament as they are now — or paste it into Add to bring its cards into Unranked."
				: "Anyone who opens this link sees this tier list as it is now — or paste it into Add to bring its cards into Unranked."
		: "Copy into Google Sheets, or paste into Add to restore the list.";
	exportText.focus();
	exportText.select();
	sizeButtons();
}

function drawBracketLines(bracket, boxes, rounds) {
	bracket.querySelector(":scope > svg.bracket-lines")?.remove();
	const w = bracket.offsetWidth;
	const h = bracket.offsetHeight;
	if (!w || !h) return; // hidden right now
	const bRect = bracket.getBoundingClientRect();
	const scale = bRect.width / w; // undo the pan/zoom transform
	const pos = (box) => {
		const r = box.getBoundingClientRect();
		return {
			left: (r.left - bRect.left) / scale,
			right: (r.right - bRect.left) / scale,
			mid: (r.top - bRect.top + r.height / 2) / scale,
		};
	};

	const NS = "http://www.w3.org/2000/svg";
	const svg = document.createElementNS(NS, "svg");
	svg.setAttribute("class", "bracket-lines");
	svg.setAttribute("width", w);
	svg.setAttribute("height", h);
	svg.setAttribute("aria-hidden", "true");

	const last = rounds.length - 1;
	for (let r = 0; r < last; r++) {
		rounds[r].forEach((match, m) => {
			const child = boxes.get(`${r}:${m}`);
			const parent = boxes.get(`${r + 1}:${Math.floor(m / 2)}`);
			if (!child || !parent) return;
			const c = pos(child);
			const p = pos(parent);
			const leftSide = c.right <= p.left; // child is left of its next match
			const x1 = leftSide ? c.right : c.left;
			const x2 = leftSide ? p.left : p.right;
			const midX = (x1 + x2) / 2;
			const path = document.createElementNS(NS, "path");
			path.setAttribute("d", `M${x1},${c.mid} H${midX} V${p.mid} H${x2}`);
			path.dataset.winner = match.winner ?? ""; // whose path this line is part of
			svg.appendChild(path);
		});
	}
	bracket.prepend(svg);
}


function applyBracketView() {
	if (!pz || !bracketView) return;
	pz.bracket.style.transform = `translate(${bracketView.x}px, ${bracketView.y}px) scale(${bracketView.s})`;
	pz.zoomLabel.textContent = `${Math.round(bracketView.s * 100)}%`;
}

// Fit the whole bracket in the viewport (also the starting view)
function fitBracket() {
	if (!pz) return;
	const vw = pz.scroller.clientWidth;
	const vh = pz.scroller.clientHeight;
	const bw = pz.bracket.offsetWidth;
	const bh = pz.bracket.offsetHeight;
	if (!vw || !bw) return; // hidden right now (tier list showing) — fitted when shown
	const s = Math.min(1, vw / bw, vh / bh);
	// fitted: re-fit when the window is resized, until you pan or zoom yourself
	bracketView = { s, x: (vw - bw * s) / 2, y: Math.max(0, (vh - bh * s) / 2), fitted: true };
	applyBracketView();
}

function zoomAt(factor, cx, cy) {
	const s = Math.min(10, Math.max(0.2, bracketView.s * factor)); // 20% – 1000%
	const k = s / bracketView.s;
	bracketView = { s, x: cx - (cx - bracketView.x) * k, y: cy - (cy - bracketView.y) * k, fitted: false };
	applyBracketView();
}

function addPanZoomGestures(viewport, { active, view, apply, zoom, skip = () => false }) {
	const local = (cx, cy) => {
		const r = viewport.getBoundingClientRect();
		return [cx - r.left, cy - r.top];
	};
	const ready = (target) => active() && view() && !skip(target);

	// --- Wheel: a mouse wheel zooms; a trackpad's two-finger scroll pans and its pinch (ctrlKey) zooms
	const isTrackpad = (e) => {
		if (e.deltaMode !== 0) return false; // scrolling by lines/pages: a mouse wheel
		if (e.deltaX !== 0) return true; // sideways scrolling: a trackpad
		if (e.wheelDeltaY) return e.wheelDeltaY === -3 * e.deltaY || e.wheelDeltaY % 120 !== 0; // wheel notches are 120
		return true; // pixel scrolling with no notch info: a trackpad
	};
	let wheelKind = null; // "pan" or "zoom", kept for one continuous scroll so it doesn't flip midway
	let wheelAt = 0;
	viewport.addEventListener("wheel", (e) => {
		if (!ready(e.target)) return;
		e.preventDefault();
		const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; // lines → pixels (Firefox)
		if (e.ctrlKey) return zoom(Math.exp(-dy * 0.01), ...local(e.clientX, e.clientY)); // pinch (or Ctrl+wheel)
		if (e.timeStamp - wheelAt > 250) wheelKind = isTrackpad(e) ? "pan" : "zoom";
		wheelAt = e.timeStamp;
		if (wheelKind === "zoom") return zoom(Math.exp(-dy * 0.0015), ...local(e.clientX, e.clientY));
		const v = view();
		v.x -= e.deltaX;
		v.y -= dy;
		v.fitted = false;
		apply();
	}, { passive: false });

	// --- Touchscreen: two fingers pan and pinch together (the viewport has touch-action: none)
	const touches = new Map(); // pointerId → [clientX, clientY]
	let pinch = null; // the first two fingers and the view when they went down
	let swallowClick = false; // a two-finger gesture happened: don't let its lift tap a match or card
	const pair = () => {
		const [a, b] = touches.values();
		return { mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 };
	};
	const startPinch = () => {
		const v = view();
		pinch = v && { ...pair(), x: v.x, y: v.y, s: v.s };
	};
	viewport.addEventListener("pointerdown", (e) => {
		if (touches.size === 0) swallowClick = false;
		if (e.pointerType !== "touch" || !ready(e.target)) return;
		touches.set(e.pointerId, [e.clientX, e.clientY]);
		if (touches.size >= 2) {
			startPinch();
			swallowClick = true;
			viewport.classList.add("panning");
		}
	});
	viewport.addEventListener("pointermove", (e) => {
		if (!touches.has(e.pointerId)) return;
		touches.set(e.pointerId, [e.clientX, e.clientY]);
		const v = view();
		if (!pinch || touches.size < 2 || !v || !active()) return;
		const { mid, dist } = pair();
		const s = Math.min(10, Math.max(0.2, (pinch.s * dist) / pinch.dist)); // 20% – 1000%
		const k = s / pinch.s;
		const [m0x, m0y] = local(...pinch.mid);
		const [mx, my] = local(...mid);
		// The spot that was under the fingers' midpoint stays under it as they move and spread
		Object.assign(v, { s, x: mx - (m0x - pinch.x) * k, y: my - (m0y - pinch.y) * k, fitted: false });
		apply();
	});
	const lift = (e) => {
		if (!touches.delete(e.pointerId)) return;
		if (touches.size >= 2) startPinch(); // still two fingers down: carry on from here
		else pinch = null;
		if (touches.size === 0) viewport.classList.remove("panning");
	};
	viewport.addEventListener("pointerup", lift);
	viewport.addEventListener("pointercancel", lift);
	viewport.addEventListener("click", (e) => {
		if (!swallowClick) return;
		e.preventDefault();
		e.stopPropagation();
	}, true);

	// --- Safari: stop its own page pinch-zoom here; on a Mac trackpad its gesture events do the zoom
	let gestureScale = 1;
	viewport.addEventListener("gesturestart", (e) => {
		if (!active()) return;
		e.preventDefault();
		gestureScale = 1;
	});
	viewport.addEventListener("gesturechange", (e) => {
		if (!active()) return;
		e.preventDefault();
		if (touches.size || !view()) return; // a touchscreen: the finger tracking above does it
		zoom(e.scale / gestureScale, ...local(e.clientX, e.clientY));
		gestureScale = e.scale;
	});
	viewport.addEventListener("gestureend", (e) => {
		if (active()) e.preventDefault();
	});
}

function setupPanZoom(scroller, bracket, host = scroller) {
	const zoomLabel = el("span", "pz-zoom");
	const controls = el("div", "pz-controls");
	controls.append(
		zoomLabel,
		button("−", "secondary", () => bracketView && zoomAt(1 / 1.25, scroller.clientWidth / 2, scroller.clientHeight / 2), "Zoom out"),
		button("+", "secondary", () => bracketView && zoomAt(1.25, scroller.clientWidth / 2, scroller.clientHeight / 2), "Zoom in"),
		button("Fit", "secondary", fitBracket, "Fit the whole bracket on screen")
	);
	host.appendChild(controls);

	pz = { scroller, bracket, zoomLabel };
	if (bracketViewFor !== tournament) {
		bracketView = null; // new tournament (or re-draw): start fitted
		bracketViewFor = tournament;
	}
	if (bracketView && !bracketView.fitted) applyBracketView(); // keep your own pan/zoom
	else {
		if (bracketView) applyBracketView(); // show the old fit straight away, then re-fit to the new space
		requestAnimationFrame(fitBracket);
	}

	// Mouse wheel zooms; two fingers (touchscreen or trackpad) pan and pinch-zoom
	addPanZoomGestures(scroller, {
		active: () => pz?.scroller === scroller,
		view: () => bracketView,
		apply: applyBracketView,
		zoom: zoomAt,
		skip: (t) => t.closest(".seed-panel, .pz-controls"), // the seeding list scrolls itself
	});

	// Right- or middle-button drag: pan — anywhere, even over a match (left button opens matches as before)
	let drag = null;
	let panned = false; // the last drag moved: swallow the click that ends it
	scroller.addEventListener("pointerdown", (e) => {
		if ((e.button !== 1 && e.button !== 2) || !bracketView) return;
		if (e.target.closest(".seed-panel, .pz-controls")) return;
		e.preventDefault();
		drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x: bracketView.x, y: bracketView.y };
		panned = false;
		scroller.setPointerCapture(e.pointerId);
		scroller.classList.add("panning");
	});
	scroller.addEventListener("pointermove", (e) => {
		if (!drag || e.pointerId !== drag.id) return;
		bracketView.x = drag.x + (e.clientX - drag.startX);
		bracketView.y = drag.y + (e.clientY - drag.startY);
		bracketView.fitted = false;
		if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 3) panned = true;
		applyBracketView();
	});
	// No right-click menu, no middle-click autoscroll, and a middle-drag over ▶ doesn't open the link
	scroller.addEventListener("contextmenu", (e) => { if (!e.target.closest(".seed-panel")) e.preventDefault(); });
	scroller.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
	scroller.addEventListener("auxclick", (e) => { if (panned) e.preventDefault(); });
	const endDrag = (e) => {
		if (!drag || e.pointerId !== drag.id) return;
		drag = null;
		scroller.classList.remove("panning");
	};
	scroller.addEventListener("pointerup", endDrag);
	scroller.addEventListener("pointercancel", endDrag);
}

function youTubePlayer(ytId, title) {
	const player = document.createElement("iframe");
	player.src = `https://www.youtube.com/embed/${ytId}?autoplay=1&rel=0`;
	player.title = title || "Video";
	player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
	player.allowFullscreen = true;
	player.referrerPolicy = "strict-origin-when-cross-origin";
	return player;
}

function rankAs(t) {
	if (!rankCard || rankCard.closest(".tier")?.dataset.tier === t) return;
	document.querySelector(`.tier[data-tier="${t}"] .dropzone`).appendChild(rankCard);
	save();
	renderRankPicker();
}

function nextUnranked() {
	const list = [...pool.querySelectorAll(".card")];
	const i = list.indexOf(rankCard);
	if (i === -1) return list[0] ?? null;
	return list.length > 1 ? list[(i + 1) % list.length] : null;
}

function endRanking() {
	rankCard = null;
	rankPicker.hidden = true;
	rankPicker.replaceChildren();
	rankNext.hidden = true;
}

function pickNext() {
	const list = openMatchesNow(tournament.knockout);
	const i = list.findIndex(isCurrent);
	if (i === -1) return list[0] ?? null;
	return list.length > 1 ? list[(i + 1) % list.length] : null;
}
function goNext() {
	const n = pickNext();
	if (!n) {
		if (!currentMatch || !openMatchesNow(tournament.knockout).some(isCurrent)) matchDialog.close(); // all done
		return;
	}
	nextMode = true;
	openMatch(n.r, n.m);
}

function afterDecided(r, m) {
	openMatch(r, m);
}

function setMatchWinner(r, m, seed) {
	if (r === "3rd") tournament.knockout.third = seed;
	else tournament.knockout.winners[r][m] = seed;
	tournament.lastWinner = seed ?? null; // the bracket traces only this team's path
	if (seed != null && champion(tournament) === seed) champView = true; // just crowned: show the Champion page
	// Just crowned the champion? Auto-play their video in the winner banner (only possible when
	// the page is served over http/https — see canEmbedVideo)
	const item = tournament.seeds.find((s) => s.seed === seed);
	if (item?.link && champion(tournament) === seed && canEmbedVideo() && getYouTubeId(item.link)) {
		autoplayChampion = true;
	}
	save();
	renderTournament();
}

function tiebreakSelect(value) {
	const select = el("select", "tb-select");
	select.title = "Tie-breaker";
	for (const [id, t] of Object.entries(TIEBREAKERS)) {
		const option = el("option", null, t.label);
		option.value = id;
		select.appendChild(option);
	}
	select.value = TIEBREAKERS[value] ? value : TIEBREAKERS[DEFAULT_TIEBREAKER];
	return select;
}

function addJudge() {
	const name = judgeName.value.replace(/\s+/g, " ").trim();
	if (!name) return;
	if (judges.some((j) => j.toLowerCase() === name.toLowerCase())) {
		judgeName.setCustomValidity(`${name} is already a judge`);
		judgeName.reportValidity();
		return;
	}
	judges.push(name);
	judgeName.value = "";
	save();
	renderJudges();
	judgeName.focus();
}

boardControls.append(
	boardZoom,
	button("−", "secondary", () => zoomBoard(1 / 1.25, ...boardMid()), "Zoom out"),
	button("+", "secondary", () => zoomBoard(1.25, ...boardMid()), "Zoom in"),
	button("Fit", "secondary", fitBoard, "Fit the whole tier list on screen")
);
document.getElementById("summary-row").appendChild(boardControls); // far right of the row under the tier list


function applyBoardView() {
	if (!boardView) return;
	boardInner.style.transform = `translate(${boardView.x}px, ${boardView.y}px) scale(${boardView.s})`;
	boardZoom.textContent = `${Math.round(boardView.s * 100)}%`;
}

function fitBoard() {
	if (!panOn()) return;
	const vw = boardEl.clientWidth;
	const vh = boardEl.clientHeight;
	const bw = boardInner.offsetWidth;
	const bh = boardInner.offsetHeight;
	if (!vw || !bw) return; // hidden right now — fitted when shown
	const s = Math.min(1, vw / bw, vh / bh);
	boardView = { s, x: (vw - bw * s) / 2, y: 0, fitted: true };
	applyBoardView();
}

function zoomBoard(factor, cx, cy) {
	if (!boardView) return;
	const s = Math.min(10, Math.max(0.2, boardView.s * factor)); // 20% – 1000%
	const k = s / boardView.s;
	boardView = { s, x: cx - (cx - boardView.x) * k, y: cy - (cy - boardView.y) * k, fitted: false };
	applyBoardView();
}

function setPan(on) {
	document.body.classList.toggle("pan-board", on);
	panBtns.forEach((b) => {
		b.textContent = on ? "Scroll" : "Pan";
		b.setAttribute("aria-pressed", String(on));
		b.title = on ? "Back to the normal scrolling tier list" : "Pan and zoom the tier list, like the bracket";
	});
	boardView = null;
	boardInner.style.transform = "";
	if (on) requestAnimationFrame(fitBoard);
	store.settings.panBoard = on; // remembered next time
	save();
	sizeButtons(); // bold label
}

const boardSizer = new ResizeObserver(() => { if (panOn() && (!boardView || boardView.fitted)) fitBoard(); });
boardSizer.observe(boardEl);
boardSizer.observe(boardInner);

addPanZoomGestures(boardEl, {
	active: panOn,
	view: () => boardView,
	apply: applyBoardView,
	zoom: zoomBoard,
	skip: (t) => t.closest(".pz-controls"),
});

const endBoardDrag = (e) => {
	if (!boardDrag || e.pointerId !== boardDrag.id) return;
	boardDrag = null;
	boardEl.classList.remove("panning");
};

function sizeCards() {
	const row = document.querySelector("#tiers .tier");
	if (!row || !row.offsetParent) return; // hidden (tournament showing)
	const zone = row.querySelector(".dropzone");
	const y = window.scrollY;
	document.body.classList.add("measure-rows");
	const share = row.offsetHeight;
	const fit = zone.clientHeight - 12 - 1; // minus the row's 6px padding top and bottom
	document.body.classList.remove("measure-rows");
	window.scrollTo(0, y); // measuring briefly shortens the page
	if (!share) return;
	document.documentElement.style.setProperty("--row-h", `${share}px`);
	document.documentElement.style.setProperty("--card-s", `${Math.max(44, Math.min(110, fit))}px`);
}

function closeDrop() {
	dropEl.hidden = true;
	dropBtn.setAttribute("aria-expanded", "false");
	dropBtn.classList.remove("active");
}

function startRename() {
	clearTimeout(typingTimer); // finish the typing animation first
	titleEl.classList.remove("typing");
	titleEl.textContent = listName;
	titleEl.contentEditable = "plaintext-only";
	titleEl.focus();
	const range = document.createRange();
	range.selectNodeContents(titleEl);
	const sel = window.getSelection();
	sel.removeAllRanges();
	sel.addRange(range);
}

// todo: async
async function deleteList(id) {
	const list = store.lists[id];
	const count = id === store.activeId ? document.querySelectorAll("#tiers .card, #pool .card").length : countCards(list);
	if (!(await askConfirm(`Delete the tier list "${list.title}"${count ? ` and its ${count} card${count > 1 ? "s" : ""}` : ""}?`, "Delete"))) return;
	if (!store.lists[id]) return; // already gone

	delete store.lists[id];
	if (!Object.keys(store.lists).length) {
		const fresh = newListId();
		store.lists[fresh] = emptyList(DEFAULT_TITLE);
	}
	if (id === store.activeId) {
		store.activeId = Object.keys(store.lists)[0];
		renderList(store.lists[store.activeId]);
	}
	save();
}

async function rerank() {
	if (!tournament) return;
	if (!(await askConfirm("Unlock the tier list? The tournament will be lost.", "Unlock"))) return;
	tournament = null;
	tierView = false;
	save();
	renderTournament();
	window.scrollTo({ top: 0 });
}

async function packList(raw, title, tourney) {
	const packLink = (link) => {
		const id = typeof link === "string" && getYouTubeId(/^https?:\/\//i.test(link) ? link : "https://" + link);
		if (id) return "~" + id;
		return typeof link === "string" ? link.replace(/^https?:\/\/(www\.)?/i, "") : link; // other links: no https:// or www.
	};

	const out = [title];
	const keys = []; // each card's key, in packed order (for the tournament's seeds)
	let tier = null;

	raw
		.split("\n")
		.slice(1) // the header row
		.forEach((line) => {
			const cols = line.split("\t");
			const rank = /^[SABCDF]$/.test(cols[4] || "") ? cols[4] : "U";
			if (rank !== tier) out.push("\t" + (tier = rank)); // card names never start with a tab
			keys.push(cardKey(cols[0], cols[1], cols[2], cols[3]));
			const card = [cols[0] || "", cols[1] || "", packLink(cols[2] || ""), cols[3] === title ? "" : cols[3] || ""];
			while (card.length > 1 && !card[card.length - 1]) card.pop();
			out.push(card.join("\t"));
		});
	if (tourney?.seeds?.length) {
		const used = new Set();
		const s = tourney.seeds
			.slice()
			.sort((a, b) => a.seed - b.seed)
			.map((seed) => {
				const key = cardKey(seed.name, seed.subtitle, seed.link, seed.list || title);
				const i = keys.findIndex((k, j) => k === key && !used.has(j));
				if (i >= 0) used.add(i);
				return i;
			});
		// Every seed found among the cards? Then the tournament travels too (otherwise just the tier list)
		if (!s.includes(-1)) {
			const t = { s, k: tourney.knockout };
			if (tourney.tiebreaker) t.tb = tourney.tiebreaker;
			if (tourney.votes && Object.keys(tourney.votes).length) t.v = tourney.votes;
			if (tourney.lastWinner != null) t.lw = tourney.lastWinner;
			out.push("\tT", JSON.stringify(t));
		}
	}
	const text = out.join("\n");
	const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
	return toBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()));
}

async function unpackList(code) {
	const unpackLink = (link) => {
		const m = typeof link === "string" && /^(?:~|yt:)([\w-]{11})$/.exec(link); // "~ID" now, "yt:ID" in older links
		if (m) return "https://www.youtube.com/watch?v=" + m[1];
		return typeof link === "string" && link && !/^[a-z][\w+.-]*:\/\//i.test(link) ? "https://" + link : link;
	};

	const stream = new Blob([fromBase64Url(code)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	const text = await new Response(stream).text();

	if (text.startsWith("{")) {
		const data = JSON.parse(text);
		if (!data?.list || typeof data.list !== "object") throw new Error("No tier list in the link");
		return mapLinks(data.list, unpackLink);
	}
	// Tier headings: turn them back into full rows with Rank and Order. Current links start with the list's
	// name and then a heading; the previous ones start straight with a heading.
	let rowsText = text;
	let lines = text.split("\n");
	let sharedTitle = "";
	if (!text.startsWith("\t") && (lines[1] || "").startsWith("\t")) sharedTitle = lines.shift().trim();
	// The tournament section ("\tT" + one JSON line), if the list had started — split off before the cards
	let tourneyData = null;
	const tIdx = lines.indexOf("\tT");
	if (tIdx >= 0) {
		try {
			tourneyData = JSON.parse(lines[tIdx + 1] || "null");
		} catch {}
		lines = lines.slice(0, tIdx);
		rowsText = lines.join("\n");
	}
	if (lines[0]?.startsWith("\t")) {
		let rank = "Unranked";
		let order = 0;
		rowsText = lines
			.flatMap((line) => {
				if (line.startsWith("\t")) {
					const t = line.slice(1).trim();
					rank = /^[SABCDF]$/.test(t) ? t : "Unranked";
					order = 0;
					return [];
				}
				const [name = "", subtitle = "", link = "", badge = ""] = line.split("\t");
				return [[name, subtitle, link, badge || sharedTitle, rank, ++order].join("\t")];
			})
			.join("\n");
	}
	const rows = parseInput(
		rowsText
			.split("\n")
			.map((line) => {
				const cols = line.split("\t");
				if (cols.length > 2) cols[2] = unpackLink(cols[2]);
				return cols.join("\t");
			})
			.join("\n"),
			URL_RE
	);
	if (!rows.length) throw new Error("No cards in the link");
	const counts = {};
	rows.forEach((r) => r.list && (counts[r.list] = (counts[r.list] || 0) + 1));
	const title = sharedTitle.toUpperCase() || Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || DEFAULT_TITLE;
	const list = { title, pool: [], tiers: {} };
	const byOrder = (a, b) => (a.order || Infinity) - (b.order || Infinity);
	[...rows].sort(byOrder).forEach(({ name, subtitle, link, list: badge, rank }) => {
		const card = { name, subtitle, link, list: badge || title };
		if (/^[SABCDF]$/.test(rank || "")) (list.tiers[rank] ||= []).push(card);
		else list.pool.push(card);
	});
	// Rebuild the tournament: seed n is the card at index s[n-1] in packed order (tiers S–F, then Unranked)
	if (tourneyData && Array.isArray(tourneyData.s) && tourneyData.k?.slots) {
		const packed = [];
		for (const tier of TIER_ORDER) (list.tiers[tier] || []).forEach((c) => packed.push({ ...c, tier }));
		list.pool.forEach((c) => packed.push({ ...c, tier: "U" }));
		const seeds = tourneyData.s.map((i, n) => packed[i] && { ...packed[i], seed: n + 1 });
		if (seeds.length && seeds.every(Boolean)) {
			list.tournament = { seeds, knockout: { slots: tourneyData.k.slots, winners: tourneyData.k.winners || [], ...(tourneyData.k.third != null && { third: tourneyData.k.third }) } };
			if (tourneyData.tb) list.tournament.tiebreaker = tourneyData.tb;
			if (tourneyData.v) list.tournament.votes = tourneyData.v;
			if (tourneyData.lw != null) list.tournament.lastWinner = tourneyData.lw;
		}
	}
	return list;
}

async function openShare() {
	const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ").trim();
	const rows = [["Name", "Subtitle", "Link", "TierListName", "Rank", "Order"]];
	const addAll = (cards, rank) =>
		cards.forEach((card, i) => {
			const { name, subtitle, link, list } = cardData(card);
			rows.push([name, subtitle, link, list || listName, rank, i + 1].map(clean));
		});
	document.querySelectorAll("#tiers .tier").forEach((tier) => addAll(tier.querySelectorAll(".card"), tier.dataset.tier));
	addAll(pool.querySelectorAll(".card"), "Unranked");
	if (rows.length === 1) return renderToast("Nothing to share — this list has no cards");
	shareCards = rows.length - 1;
	shareRaw = rows.map((r) => r.join("\t")).join("\n");
	shareLink = "";
	shareMode = "link"; // Link is the default every time
	exportDialog.showModal();
	showShare();

	try {
		const packed = await packList(shareRaw, listName, tournament);
		shareLink = `${location.href.split("#")[0]}#share=${packed}`;
	} catch {
		shareLink = "";
		shareMode = "raw";
		renderToast("This browser can't make share links — showing the rows instead", "error");
	}
	if (exportDialog.open) showShare();
}
document.querySelectorAll(".share-btn").forEach((b) => b.addEventListener("click", openShare));
shareLinkBtn.addEventListener("click", () => {
	shareMode = "link";
	showShare();
});
shareRawBtn.addEventListener("click", () => {
	shareMode = "raw";
	showShare();
});

async function openSharedLink() {
	const m = location.hash.match(/^#share=([A-Za-z0-9_-]+)/);
	if (!m) return;
	history.replaceState(null, "", location.href.split("#")[0]);
	let list;
	try {
		list = await unpackList(m[1]);
	} catch {
		return renderToast("That share link is broken or incomplete — ask for it again", "error");
	}
	save();
	const id = newListId();
	store.lists[id] = {
		...list,
		title: uniqueTitle(String(list.title || DEFAULT_TITLE), store),
		pool: Array.isArray(list.pool) ? list.pool : [],
		tiers: list.tiers && typeof list.tiers === "object" ? list.tiers : {},
		judges: Array.isArray(list.judges) ? list.judges : [],
		judgesGlobal: false,
	};
	store.activeId = id;
	renderList(store.lists[id]);
	save();
	renderToast(`Opened shared tier list “${store.lists[id].title}”`);
}

// todo: state settings
if (store.settings.panBoard) setPan(true);
document.fonts?.ready.then(sizeButtons);
document.fonts?.ready.then(sizeCards); // labels measure differently once the fonts have loaded
[mainEl, ...mainEl.children].forEach((child) => cardSizer.observe(child));

window.addEventListener("resize", sizeCards);
window.addEventListener("beforeunload", save);
window.addEventListener("resize", () => { if (bracketView?.fitted) fitBracket(); });

document.getElementById("add-btn").addEventListener("click", () => {
	renderImportOptions();
	addDialog.showModal();
	namesInput.focus();
});

document.addEventListener("click", (e) => {
	const play = e.target.closest("a.play-btn");
	if (!play) return;
	// Ranking page (not locked): open the card to rank it
	const card = play.closest(".card");
	if (!tournament && card?.closest("#tiers, #pool")) {
		e.preventDefault();
		openRankView(card);
		return;
	}
	if (!play.href || !canEmbedVideo()) return; // no link / local file: keep the normal new-tab link
	const ytId = getYouTubeId(play.href);
	if (!ytId) return; // not YouTube: new tab
	e.preventDefault();
	openVideo(ytId, card?.dataset.name);
});

document.addEventListener("keydown", (e) => {
	if (e.key === "Escape" && !dropEl.hidden) {
		closeDrop();
		dropBtn.focus();
	}
});

document.getElementById("reset-btn").addEventListener("click", async () => {
		const ranked = document.querySelectorAll("#tiers .card");
		if (!ranked.length) return;
		if (!(await askConfirm(`Reset [${ranked.length}] ranked card${ranked.length > 1 ? "s" : ""}.`, "Reset"))) return;
		ranked.forEach((c) => pool.appendChild(c));
		save();
});

document.getElementById("clear-btn").addEventListener("click", async () => {
		const cards = document.querySelectorAll("#tiers .card, #pool .card");
		if (!cards.length) return; // nothing to clear
		if (!(await askConfirm(`Remove [${cards.length}] card${cards.length > 1 ? "s" : ""}.`, "Clear"))) return;
		cards.forEach((c) => c.remove());
		save();
});

document.getElementById("export-copy").addEventListener("click", async () => {
	if (shareMode === "link" && !shareLink) return; // still packing
	const n = shareCards;
	let ok = false;
	try {
		await navigator.clipboard.writeText(exportText.value);
		ok = true;
	} catch {
		// No Clipboard API here (e.g. opened from a file): copy the selected text box the old way
		exportText.focus();
		exportText.select();
		try {
			ok = document.execCommand("copy");
		} catch {}
	}
	if (!ok) renderToast("Couldn't copy — select the text and press Ctrl+C", "error");
	else if (shareMode === "link") renderToast(`Link copied — ${n} card${n === 1 ? "" : "s"}, send it to anyone`);
	else renderToast(`Copied ${n} card${n === 1 ? "" : "s"} — paste into Google Sheets`);
});

document.addEventListener("pointerdown", (e) => { if (!dropEl.hidden && !e.target.closest(".title-switch, #confirm-dialog")) closeDrop(); });
document.getElementById("rerank-btn").addEventListener("click", rerank);
document.getElementById("judge-add-btn").addEventListener("click", addJudge);

finishBtn.addEventListener("click", () => {
	if (finishBtn.disabled) return;
	tournament = createTournament();
	tierView = false;
	save();
	renderTournament();
	tournamentEl.scrollIntoView({ behavior: "smooth", block: "start" });
});

panBtns.forEach((b) => b.addEventListener("click", () => setPan(!panOn())));
matchNextBtn.addEventListener("click", goNext);
// judgesBtn.addEventListener("click", openJudges);
// judgesLockedBtn.addEventListener("click", openJudges);
dropBtn.addEventListener("click", () => (dropEl.hidden ? openDrop() : closeDrop()));

titleEl.addEventListener("focus", () => {
	if (!titleEl.classList.contains("typing")) return;
	clearTimeout(typingTimer);
	titleEl.classList.remove("typing");
	titleEl.textContent = listName;
});

titleEl.addEventListener("keydown", (e) => {
	if (e.key === "Enter") {
		e.preventDefault(); // single line only
		titleEl.blur();
	} else if (e.key === "Escape") {
		titleEl.textContent = listName; // undo changes
		titleEl.blur();
	}
});

titleEl.addEventListener("blur", () => {
	if (!titleEl.isContentEditable) return; // not renaming
	titleEl.contentEditable = "false"; // back to a plain title (click it to open the dropdown)
	const oldName = listName;
	// Names are in capitals and unique: one another list already has is refused (the old name stays)
	const typed = titleEl.textContent.replace(/\s+/g, " ").trim().toUpperCase();
	const taken = !!typed && Object.entries(store.lists).some(([id, l]) => id !== store.activeId && l.title === typed);
	if (taken) renderToast(`There's already a tier list called ${typed}`, "error");
	setTitle(!typed || taken ? oldName : typed);
	// Renaming the list re-tags the cards that belonged to it
	if (listName !== oldName) {
		document.querySelectorAll(".card").forEach((card) => {
			if (card.dataset.list === oldName) setCardList(card, listName);
		});
		// Cards copied into other tier lists (imported) keep showing where they're from
		for (const [id, other] of Object.entries(store.lists)) {
			if (id === store.activeId || other.title === oldName) continue; // another list with the same name keeps its own
			[...(other.pool || []), ...Object.values(other.tiers || {}).flat()].forEach((entry) => {
				if (entry && typeof entry === "object" && entry.list === oldName) entry.list = listName;
			});
			(other.tournament?.seeds || []).forEach((seed) => {
				if (seed.list === oldName) seed.list = listName;
			});
		}
		// Started already? The tournament's copies of the cards follow the new name too
		if (tournament) {
			tournament.seeds.forEach((seed) => {
				if (seed.list === oldName) seed.list = listName;
			});
			renderTournament();
		}
	}
	save();
});

titleEl.addEventListener("click", () => {
	if (titleEl.isContentEditable) return;
	closeDrop();
	startRename();
});

stagesEl.addEventListener("click", (e) => {
	const li = e.target.closest("li");
	if (!li || !tournament) return;
	tierView = li.dataset.stage === "ranking";
	if (li.dataset.stage === "tourney") champView = false; // the bracket, even once there's a champion
	if (li.dataset.stage === "winner") champView = true; // the champion page (only once there is one)
	renderTournament(); // redraws the chosen view (tier list, bracket or champion) and the tracker
	window.scrollTo({ top: 0 });
	if (!tierView && !bracketView) requestAnimationFrame(fitBracket); // bracket was hidden when drawn
});

boardEl.addEventListener("pointerdown", (e) => {
	if (!panOn() || !boardView || (e.button !== 1 && e.button !== 2)) return;
	if (e.target.closest(".pz-controls")) return;
	e.preventDefault();
	boardDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, x: boardView.x, y: boardView.y };
	boardPanned = false;
	boardEl.setPointerCapture(e.pointerId);
	boardEl.classList.add("panning");
});

boardEl.addEventListener("pointermove", (e) => {
	if (!boardDrag || e.pointerId !== boardDrag.id) return;
	boardView.x = boardDrag.x + (e.clientX - boardDrag.startX);
	boardView.y = boardDrag.y + (e.clientY - boardDrag.startY);
	boardView.fitted = false;
	if (Math.abs(e.clientX - boardDrag.startX) + Math.abs(e.clientY - boardDrag.startY) > 3) boardPanned = true;
	applyBoardView();
});

boardEl.addEventListener("contextmenu", (e) => { if (panOn()) e.preventDefault(); });
boardEl.addEventListener("mousedown", (e) => { if (panOn() && e.button === 1) e.preventDefault(); });
boardEl.addEventListener("auxclick", (e) => { if (panOn() && boardPanned) e.preventDefault(); });
boardEl.addEventListener("pointerup", endBoardDrag);
boardEl.addEventListener("pointercancel", endBoardDrag);

editLink.addEventListener("input", checkEditLink);

editDialog.querySelector("form").addEventListener("submit", (e) => {
	const action = e.submitter?.value || "save";
	const card = editingCard;
	editingCard = null;
	if (!card) return;

	if (action === "delete") {
		card.remove();
		save();
		return;
	}
	if (action !== "save") return; // Cancel

	const old = cardData(card);
	let link = editLink.value.trim();
	if (link && !/^https?:\/\//i.test(link)) link = "https://" + link;

	const item = {
		name: editName.value.trim() || old.name,
		subtitle: editSubtitle.value.trim(),
		link,
		// Keep the fetched title if the link didn't change; otherwise look it up again
		linkTitle: link === old.link ? old.linkTitle : "",
		list: old.list, // stays in the same tier list
	};

	card.replaceWith(createCard(item));
	save();
});

addForm.addEventListener("submit", (e) => {
	if (e.submitter?.value !== "add") return; // Cancel — keep the text for next time
	const usedLinks = new Set([...document.querySelectorAll(".card")].map((c) => linkKey(c.dataset.link)));
	const skipped = [];
	let loaded = 0;
	const before = [...document.querySelectorAll("#tiers .card, #pool .card")];
	const claimed = new Set();
	const findCard = (item, key) => {
		const card = before.find(
			(c) =>
				!claimed.has(c) &&
				(!item.list || (c.dataset.list || listName) === item.list) &&
				(key ? linkKey(c.dataset.link) === key : !c.dataset.link && c.dataset.name.toLowerCase() === item.name.toLowerCase())
		);
		if (card) claimed.add(card);
		return card;
	};

	const shareCodes = [];
	const text = namesInput.value
		.split(/\r?\n/)
		.filter((line) => {
			const m = line.match(/#share=([A-Za-z0-9_-]+)/);
			if (m) shareCodes.push(m[1]);
			return !m;
		})
		.join("\n");

	const rows = parseInput(text, URL_RE);
	const byOrder = (a, b) => (a.order || Infinity) - (b.order || Infinity);
	const sorted = [...rows.filter((r) => !r.rank), ...rows.filter((r) => r.rank).sort(byOrder)];

	const place = (zone, card, order) => {
		const at = order > 0 ? [...zone.children].filter((c) => c.classList.contains("card"))[order - 1] : null;
		if (at !== card) zone.insertBefore(card, at || null);
	};

	sorted.forEach((item) => {
		const key = linkKey(item.link);
		const zone = (/^[SABCDF]$/.test(item.rank || "") && document.querySelector(`.tier[data-tier="${item.rank}"] .dropzone`)) || pool;

		if (item.rank) {
			loaded++;
			const existing = findCard(item, key);
			if (existing) {
				place(zone, existing, item.order);
				if (item.list) setCardList(existing, item.list); // badge as exported
				return;
			}
		} else if (key && usedLinks.has(key)) {
			skipped.push(item.name);
			return;
		}

		if (key) usedLinks.add(key);
		if (item.rank) place(zone, createCard(item), item.order);
		else zone.appendChild(createCard(item));
	});

	let imported = 0;

	importOptions.querySelectorAll("input:checked").forEach((box) => {
		const source = store.lists[box.value];
		if (!source) return;
		listCards(source).forEach((item) => {
			const key = linkKey(item.link);
			if (key && usedLinks.has(key)) {
				skipped.push(item.name);
				return;
			}
			if (key) usedLinks.add(key);
			pool.appendChild(createCard({ ...item, list: item.list || source.title }));
			imported++;
		});
	});

	const finish = (broken = 0) => {
		const notes = [];
		if (loaded) notes.push(`Loaded ${loaded} card${loaded > 1 ? "s" : ""} into their tiers`);
		if (imported) notes.push(`Imported ${imported} card${imported > 1 ? "s" : ""}`);
		if (skipped.length) notes.push(`Skipped ${skipped.length} duplicate${skipped.length > 1 ? "s" : ""}`);
		if (broken) notes.push(`${broken} share link${broken > 1 ? "s" : ""} broken or incomplete`);
		if (notes.length) renderToast(notes.join(" · "), skipped.length || broken ? "error" : "");
		save();
	};

	namesInput.value = "";
	if (!shareCodes.length) return finish();

	(async () => {
		let broken = 0;
		for (const code of shareCodes) {
			let list;
			try {
				list = await unpackList(code);
			} catch {
				broken++;
				continue;
			}
			listCards(list).forEach((item) => {
				const key = linkKey(item.link);
				if (key && usedLinks.has(key)) {
					skipped.push(item.name);
					return;
				}
				if (key) usedLinks.add(key);
				pool.appendChild(createCard({ ...item, list: item.list || String(list.title || DEFAULT_TITLE) }));
				imported++;
			});
		}
		finish(broken);
	})();
});

rankNext.addEventListener("click", () => {
	const next = nextUnranked();
	if (next) openRankView(next);
});

namesInput.addEventListener("input", save);

judgesGlobalBox.addEventListener("change", () => {
	if (judgesGlobalBox.checked) {
		if (!store.globalJudges.length) store.globalJudges.push(...judges);
		judgesGlobal = true;
		judges = store.globalJudges;
	} else {
		ownJudges = [...store.globalJudges];
		judgesGlobal = false;
		judges = ownJudges;
	}
	save();
	renderJudges();
});

judgeName.addEventListener("keydown", (e) => {
	if (e.key === "Enter") {
		e.preventDefault();
		addJudge();
	}
});

judgeName.addEventListener("input", () => judgeName.setCustomValidity(""));

videoDialog.addEventListener("close", () => {
	videoFrame.replaceChildren();
	endRanking();
});

matchDialog.addEventListener("close", () => {
	nextMode = false;
	currentMatch = null;
	tiebreakRun++;
	matchDialog.querySelectorAll("button, select").forEach((b) => (b.disabled = false));
	// Champion crowned while the pop-up was open: start their video now that it's closed
	if (autoplayChampion && tournament) renderTournament();
});

judgesDialog.addEventListener("close", () => { if (tournament) renderTournament(); });

zones().forEach((zone) => {
	zone.addEventListener("dragover", (e) => {
		if (!dragged) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = "move";
		zone.classList.add("over");
		moveDraggedTo(zone, e.clientX, e.clientY);
	});

	zone.addEventListener("dragleave", (e) => {
		if (!zone.contains(e.relatedTarget)) zone.classList.remove("over");
	});

	zone.addEventListener("drop", (e) => {
		e.preventDefault();
		zone.classList.remove("over");
		// Save here too: some browsers skip "dragend" when the card was moved during the drag.
		if (dragged) dragged.classList.remove("dragging");
		save();
	});
});