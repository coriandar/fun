import {
	DEFAULT_TITLE,
	TIERS,
	button,
	cardData,
	el,
	expandLink,
	fromBase64Url,
	getSpotify,
	getYouTubeId,
	initials,
	parseInput,
	rankCards,
	toBase64Url,
	withHttps
} from "./util.js";

const STAGES = [
	{ page: "rank", label: "Rank", title: "View the tier list (locked)" },
	{ page: "tourney", label: "Tourney", title: "View the tournament bracket" },
	{ page: "champion", label: "Champion", title: "View the champion" },
];

// The header, the same on every page: the title row (▾ list dropdown and the list's name) and the stages.
// app is what it needs from app.js: getState() and the functions it calls.
export function createHeader(root, app) {
	/* ---------- Title: click to rename ---------- */
	const title = el("h1");
	title.id = "title";
	title.spellcheck = false;
	title.title = "Click to rename";
	let typingTimer = null;

	// animate: the name types itself out
	function showTitle(text, animate = false) {
		clearTimeout(typingTimer);
		title.contentEditable = "false"; // editable only while renaming
		if (!animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
			title.textContent = text;
			return;
		}
		let n = 0;
		const step = () => {
			title.textContent = text.slice(0, n);
			if (n++ < text.length) typingTimer = setTimeout(step, 55 + Math.random() * 70);
		};
		step();
	}

	function startRename() {
		if (title.isContentEditable) return;
		closeDrop();
		clearTimeout(typingTimer); // finish the typing animation first
		title.textContent = app.getState().title;
		title.contentEditable = "plaintext-only";
		title.focus();
		window.getSelection().selectAllChildren(title);
	}

	title.addEventListener("click", startRename);
	title.addEventListener("keydown", (e) => {
		if (e.key !== "Enter" && e.key !== "Escape") return;
		e.preventDefault(); // single line only
		if (e.key === "Escape") title.textContent = app.getState().title; // undo changes
		title.blur();
	});
	title.addEventListener("blur", () => {
		if (!title.isContentEditable) return; // not renaming
		title.contentEditable = "false";
		app.renameList(title.textContent);
	});

	/* ---------- ▾ Dropdown: switch, delete or add a list ---------- */
	function Button(label, className, onClick, tooltip) {
		const b = button(label, className, onClick, tooltip);
		if (tooltip) b.setAttribute("aria-label", tooltip);
		return b;
	}

	const drop = el("div", "list-drop");
	drop.id = "list-drop";
	const dropBtn = Button("▾", "secondary", () => (drop.hidden ? openDrop() : closeDrop()), "Switch tier list");
	dropBtn.id = "list-drop-btn";
	dropBtn.setAttribute("aria-haspopup", "true");
	dropBtn.setAttribute("aria-controls", "list-drop");
	closeDrop();

	function ListRow(id, list, current) {
		const open = Button("", "list-drop-item" + (current ? " current" : ""), () => {
			app.switchTo(id);
			closeDrop();
		});
		open.append(el("span", "tab-initials", initials(list.title)), el("span", "list-drop-name", list.title));
		if (current) open.append(el("span", "list-drop-check", "✓"));
		// ×: asks first; the dropdown stays open, refreshed
		const del = Button("×", "list-drop-del", () => app.deleteList(id).then(openDrop), `Delete "${list.title}"`);
		const row = el("div", "list-drop-row");
		row.append(open, del);
		return row;
	}

	function openDrop() {
		const { lists, activeId } = app.getState();
		const add = Button("+", "list-drop-item list-drop-new", () => {
			closeDrop();
			app.createList();
			startRename(); // jump straight into naming it
		}, "New tier list");
		drop.replaceChildren(...Object.entries(lists).map(([id, list]) => ListRow(id, list, id === activeId)), add);
		setDropOpen(true);
		drop.querySelector(".current")?.focus();
	}

	function closeDrop() {
		setDropOpen(false);
	}

	function setDropOpen(open) {
		drop.hidden = !open;
		dropBtn.setAttribute("aria-expanded", String(open));
		dropBtn.classList.toggle("active", open);
	}

	document.addEventListener("pointerdown", (e) => {
		if (!drop.hidden && !e.target.closest(".title-switch, #confirm-dialog")) closeDrop();
	});
	document.addEventListener("keydown", (e) => {
		if (e.key !== "Escape" || drop.hidden) return;
		closeDrop();
		dropBtn.focus();
	});

	function TitleRow() {
		const row = el("div");
		row.id = "title-row";
		const switcher = el("div", "title-switch");
		switcher.append(dropBtn, drop);
		row.append(switcher, title);
		return row;
	}

	/* ---------- Stages: Rank → Tourney → Champion. Once started, each one opens its page ---------- */
	const stages = STAGES.map(({ page, label }, i) => {
		const li = el("li");
		li.append(el("span", "dot", String(i + 1)), label);
		li.addEventListener("click", () => { if (app.getState().started) app.showPage(page); });
		return li;
	});

	function Stages() {
		const list = el("ol");
		list.id = "stages";
		list.setAttribute("aria-label", "Progress");
		list.append(...stages);
		return list;
	}

	// started: there's a tournament. finished: it has a champion. page: the one on screen
	function render() {
		const { started, finished, page } = app.getState();
		const at = finished ? 2 : started ? 1 : 0;
		stages.forEach((li, i) => {
			li.classList.toggle("done", i < at || finished);
			li.classList.toggle("current", i === at);
			li.classList.toggle("viewing", started && STAGES[i].page === page);
			li.title = started && (i < 2 || finished) ? STAGES[i].title : "";
		});
	}

	root.append(TitleRow(), Stages());

	return { render, showTitle };
}

// The toolbar: every button on it, for every page, and what each one does.
// app is what it needs from app.js: getState() and the functions the buttons call.
export function createToolbar(root, app) {
	let shownPage = null;
	let updates = []; // refreshes each button on screen from the state

	const tooFew = (state) => state.cardCount < 2;

	async function clear() {
		const cards = rankCards();
		if (!cards.length) return; // nothing to clear
		if (!(await app.askConfirm(`Remove [${cards.length}] card${cards.length > 1 ? "s" : ""}.`, "Clear"))) return;
		cards.forEach((card) => card.remove());
		app.save();
	}

	async function reset() {
		const ranked = document.querySelectorAll("#tiers .card");
		if (!ranked.length) return;
		if (!(await app.askConfirm(`Reset [${ranked.length}] ranked card${ranked.length > 1 ? "s" : ""}.`, "Reset"))) return;
		document.getElementById("pool").append(...ranked);
		app.save();
	}

	// label, title and disabled can be functions of the state
	const BUTTONS = {
		clear: { id: "clear-btn", className: "danger", label: "Clear", onClick: clear, disabled: tooFew },
		reset: { id: "reset-btn", className: "secondary", label: "Reset", onClick: reset, disabled: tooFew },
		add: { id: "add-btn", label: "Add", onClick: app.openAdd },
		shareRanking: { id: "share-btn-ranking", className: "purple push-right", label: "Share", onClick: app.openShare, disabled: tooFew },
		seed: { id: "finish-btn", className: "success", label: "Seed", onClick: app.startTournament, disabled: tooFew },
		share: { id: "share-btn", className: "purple", label: "Share", onClick: app.openShare, title: "Share this tier list and its tournament as a link" },
		unlock: { id: "rerank-btn", className: "danger", label: "Unlock", onClick: app.unlock },
		deleteSelected: {
			className: "danger", label: "Delete", onClick: app.deleteSelected, disabled: (state) => state.locked || !state.selectedCount,
			title: (state) => (state.locked ? "Unlock the tier list to delete cards" : "Delete the selected cards"),
		},
		editSelected: { className: "purple", label: "Edit", onClick: app.editSelected, disabled: (state) => !state.selectedCount, title: "Change which list the selected cards are from" },
		judge: { className: "secondary", label: (state) => `Judge (${state.judgeCount})`, onClick: app.openJudges, title: "Add or remove the judges who vote on each match" },
		play: {
			className: "success", label: "Play", onClick: app.playNext,
			title: (state) => (state.canPlay ? "Open the next match to play" : "Every match has been decided"),
			disabled: (state) => !state.canPlay,
		},
	};

	const read = (value, state) => (typeof value === "function" ? value(state) : value);

	function Button({ id, className, label, title, disabled, onClick }) {
		const b = button("", className, onClick);
		if (id) b.id = id;
		updates.push((state) => {
			b.textContent = read(label, state);
			b.title = read(title, state) || "";
			b.disabled = !!read(disabled, state);
		});
		return b;
	}

	function RankToolbar() {
		const { clear, reset, add, shareRanking, seed } = BUTTONS;
		const bar = el("section", "buttons");
		bar.id = "toolbar";
		bar.append(...[clear, reset, add, shareRanking, seed].map(Button));
		return bar;
	}

	// In select mode
	function SelectingToolbar() {
		const bar = el("section", "buttons");
		bar.id = "toolbar";
		bar.append(...[BUTTONS.deleteSelected, BUTTONS.editSelected].map(Button));
		return bar;
	}

	function LockedToolbar() {
		const bar = el("section");
		bar.id = "locked-bar";
		bar.append(...[BUTTONS.share, BUTTONS.unlock].map(Button));
		return bar;
	}

	function TourneyToolbar(left, right) {
		const bar = el("div", "t-head");
		const leftGroup = el("div", "buttons");
		const rightGroup = el("div", "buttons push-right");
		leftGroup.append(...left.map(Button));
		rightGroup.append(...right.map(Button));
		bar.append(leftGroup, rightGroup);
		return bar;
	}

	const TOOLBARS = {
		rank: RankToolbar,
		locked: LockedToolbar,
		selecting: SelectingToolbar,
		tourney: () => TourneyToolbar([BUTTONS.judge], [BUTTONS.share, BUTTONS.play]),
		champion: () => TourneyToolbar([], [BUTTONS.share]),
	};

	// Every button gets the same width on every page: just enough for the longest label of them all.
	// Measured on a hidden toolbar holding every page's buttons
	function size() {
		const state = app.getState();
		const style = document.documentElement.style;
		const hidden = el("div", "t-head");
		hidden.style.cssText = "position: absolute; visibility: hidden; width: max-content;";
		const group = el("div", "buttons");
		group.append(...Object.values(BUTTONS).map(({ label }) => el("button", "", read(label, state))));
		hidden.append(group);

		style.removeProperty("--btn-w"); // natural widths first
		root.append(hidden);
		const widest = Math.max(...[...group.children].map((b) => b.offsetWidth));
		hidden.remove();
		if (widest) style.setProperty("--btn-w", `${widest}px`);
	}

	// Builds the page's toolbar when the page changes; otherwise only refreshes the buttons
	function render() {
		const state = app.getState();
		if (state.page !== shownPage) {
			shownPage = state.page;
			updates = [];
			root.replaceChildren(TOOLBARS[state.page]());
		}
		updates.forEach((update) => update(state));
		size();
	}

	return { render, size };
}

// The row under the tier list and the bracket: everything on it, for every page, and what it does.
// app is what it needs from app.js: getState(), getZoom() and the functions the buttons call.
export function createSummaryRow(root, app) {
	let shownPage = null;
	let updates = []; // refreshes each part on screen from the state
	let zoomLabel = null;

	/* ---------- Rank: Blur · Pan · Select · tier counts · zoom ---------- */
	function BlurButton() {
		const b = button("Blr", "small", app.toggleBlur);
		updates.push(({ blurred }) => {
			b.classList.toggle("open", blurred); // bold while on
			b.title = blurred ? "Show the unranked cards" : "Blur the unranked cards";
			b.setAttribute("aria-pressed", String(blurred));
		});
		return b;
	}

	function SelectButton() {
		const b = button("Sel", "small", app.toggleSelecting);
		updates.push(({ selecting }) => {
			b.classList.toggle("open", selecting); // bold and green while on
			b.classList.toggle("active", selecting);
			b.title = selecting ? "Stop selecting" : "Select cards to edit or delete together";
			b.setAttribute("aria-pressed", String(selecting));
		});
		return b;
	}

	function PanButton() {
		const b = button("", "small", app.togglePan);
		updates.push(({ panning }) => {
			b.textContent = panning ? "Scr" : "Pan";
			b.title = panning ? "Back to the normal scrolling tier list" : "Pan and zoom the tier list, like the bracket";
			b.setAttribute("aria-pressed", String(panning));
		});
		return b;
	}

	function Count(label, labelClass, n) {
		const item = el("span", "sum-item" + (n ? "" : " empty"));
		item.append(el("span", labelClass, label), el("span", "sum-count", String(n)));
		return item;
	}

	// S 1 · A 2 · … · U 4 · Total 20 (U: unranked). In select mode, only the selected cards: … · Selected 3
	function TierSummary() {
		const box = el("div");
		box.id = "tier-summary";
		box.setAttribute("aria-live", "polite");
		updates.push(({ selecting }) => {
			const count = (selector) => document.querySelectorAll(`${selector} .card${selecting ? ".selected" : ""}`).length;
			const items = [
				...TIERS.map((tier) => Count(tier, "sum-tier", count(`.tier[data-tier="${tier}"]`))), // letter in a plain square
				Count("U", "sum-tier", count("#pool")),
				Count(selecting ? "Selected" : "Total", "sum-label", count("#rank-screen")),
			];
			box.replaceChildren(...items.flatMap((item, i) => (i ? [el("span", "sum-sep", "·"), item] : [item])));
		});
		return box;
	}

	/* ---------- Tourney: Seed · competitor count · zoom ---------- */
	function SeedButton() {
		const b = button("Seed", "small", app.toggleSeeding);
		updates.push(({ seeding }) => {
			b.classList.toggle("open", seeding); // bold only while open
			b.title = seeding ? "Hide the seeding list" : "Show the seeding list";
			b.setAttribute("aria-pressed", String(seeding));
		});
		return b;
	}

	function TeamCount() {
		const label = el("span", "t-meta");
		updates.push(({ teamCount }) => (label.textContent = `${teamCount} competitors`));
		return label;
	}

	/* ---------- Zoom: the same on both pages (Rank shows it only while panning) ---------- */
	function ZoomControls(fitTitle) {
		const controls = el("div", "pz-controls");
		zoomLabel = el("span", "pz-zoom");
		controls.append(
			zoomLabel,
			button("−", "secondary", () => app.zoom(1 / 1.25), "Zoom out"),
			button("+", "secondary", () => app.zoom(1.25), "Zoom in"),
			button("Fit", "secondary", app.fit, fitTitle)
		);
		return controls;
	}

	// The locked tier list has no Blur: there's nothing left to rank
	function RankRow(canBlur) {
		const row = el("div", "t-info");
		row.id = "summary-row";
		const left = el("div", "t-info-group");
		left.append(...(canBlur ? [BlurButton()] : []), PanButton(), SelectButton());
		row.append(left, TierSummary(), ZoomControls("Fit the whole tier list on screen"));
		return row;
	}

	function TourneyRow() {
		const row = el("div", "t-info");
		const middle = el("div", "t-info-group");
		middle.append(SeedButton(), TeamCount());
		row.append(el("span"), middle, ZoomControls("Fit the whole bracket on screen")); // nothing on the left
		return row;
	}

	const ROWS = { rank: () => RankRow(true), locked: () => RankRow(false), tourney: TourneyRow }; // the Champion page has none

	// Just the zoom percentage: called for every step of a pan or zoom
	function renderZoom() {
		const zoom = app.getZoom();
		if (zoomLabel) zoomLabel.textContent = zoom ? `${Math.round(zoom * 100)}%` : "";
	}

	// Builds the page's row when the page changes; otherwise only refreshes what's on it
	function render() {
		const state = app.getState();
		if (state.page !== shownPage) {
			shownPage = state.page;
			updates = [];
			zoomLabel = null;
			root.replaceChildren(...(ROWS[shownPage] ? [ROWS[shownPage]()] : []));
		}
		updates.forEach((update) => update(state));
		renderZoom();
	}

	return { render, renderZoom };
}

/* ---------- Share: making the link and the rows, and reading a link back ---------- */
const clean = (value) => String(value ?? "").replace(/[\t\r\n]+/g, " ").trim(); // one spreadsheet cell
const cardKey = (name, subtitle, link, list) => [name, subtitle, link, list].map(clean).join("\t");

// The list as spreadsheet rows, headings first
export function shareRows(title) {
	const rows = [["Name", "Subtitle", "Link", "TierListName", "Rank", "Order"]];
	const addAll = (cards, rank) =>
		cards.forEach((card, i) => {
			const { name, subtitle, link, list } = cardData(card);
			rows.push([name, subtitle, link, list || title, rank, i + 1].map(clean));
		});
	document.querySelectorAll("#tiers .tier").forEach((tier) => addAll(tier.querySelectorAll(".card"), tier.dataset.tier));
	addAll(document.querySelectorAll("#pool .card"), "Unranked");
	return rows;
}

export async function makeShareLink(raw, title, tournament, judges) {
	return `${location.href.split("#")[0]}#share=${await packList(raw, title, tournament, judges)}`;
}

// Packs the rows, and the tournament if it has started, into the code at the end of a share link
async function packList(raw, title, tourney, judgeNames) {
	const packLink = (link) => {
		const id = typeof link === "string" && getYouTubeId(withHttps(link));
		if (id) return "~" + id;
		const spotify = typeof link === "string" && getSpotify(link);
		if (spotify) return `open.spotify.com/${spotify.type}/${spotify.id}`; // no ?si=…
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
			const rank = TIERS.includes(cols[4]) ? cols[4] : "U";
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
			if (tourney.votes && Object.keys(tourney.votes).length) t.v = tourney.votes;
			if (judgeNames.length) t.j = judgeNames; // the votes are shown under these
			if (tourney.lastWinner != null) t.lw = tourney.lastWinner;
			out.push("\tT", JSON.stringify(t));
		}
	}
	const text = out.join("\n");
	const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
	return toBase64Url(new Uint8Array(await new Response(stream).arrayBuffer()));
}

// Turns that code back into a list
export async function unpackList(code) {
	const unpackLink = (link) => {
		link = expandLink(link);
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
					rank = TIERS.includes(t) ? t : "Unranked";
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
			.join("\n")
	);
	if (!rows.length) throw new Error("No cards in the link");
	const counts = {};
	rows.forEach((r) => r.list && (counts[r.list] = (counts[r.list] || 0) + 1));
	const title = sharedTitle.toUpperCase() || Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0] || DEFAULT_TITLE;
	const list = { title, pool: [], tiers: {} };
	const byOrder = (a, b) => (a.order || Infinity) - (b.order || Infinity);
	[...rows].sort(byOrder).forEach(({ name, subtitle, link, list: badge, rank }) => {
		const card = { name, subtitle, link, list: badge || title };
		if (TIERS.includes(rank)) (list.tiers[rank] ||= []).push(card);
		else list.pool.push(card);
	});
	// Rebuild the tournament: seed n is the card at index s[n-1] in packed order (tiers S–F, then Unranked)
	if (tourneyData && Array.isArray(tourneyData.s) && tourneyData.k?.slots) {
		const packed = [];
		for (const tier of TIERS) (list.tiers[tier] || []).forEach((c) => packed.push({ ...c, tier }));
		list.pool.forEach((c) => packed.push({ ...c, tier: "U" }));
		const seeds = tourneyData.s.map((i, n) => packed[i] && { ...packed[i], seed: n + 1 });
		if (seeds.length && seeds.every(Boolean)) {
			list.tournament = { seeds, knockout: { slots: tourneyData.k.slots, winners: tourneyData.k.winners || [], ...(tourneyData.k.third != null && { third: tourneyData.k.third }) } };
			if (tourneyData.v) list.tournament.votes = tourneyData.v;
			// Older links have the votes but not the judges: take the names from the votes
			const voters = () => [...new Set(Object.values(tourneyData.v || {}).flatMap((vote) => Object.keys(vote.by || {})))];
			list.judges = Array.isArray(tourneyData.j) ? tourneyData.j.map(String) : voters();
			if (tourneyData.lw != null) list.tournament.lastWinner = tourneyData.lw;
		}
	}
	return list;
}

function mapLinks(value, fn) {
	if (Array.isArray(value)) return value.map((v) => mapLinks(v, fn));
	if (!value || typeof value !== "object") return value;
	const out = {};
	for (const [k, v] of Object.entries(value)) out[k] = k === "link" ? fn(v) : mapLinks(v, fn);
	return out;
}
