import {
	TIERS,
	button,
	canEmbed,
	cardData,
	computeRounds,
	el,
	finalLocked,
	getMedia,
	linkKey,
	mediaPlayer,
	openMatchesNow,
	plural,
	randomInt,
	rankCards,
	roundName,
	showToast,
	thirdPlaceMatch,
	withHttps
} from "./util.js";
import { penalty, spin, dice } from "./tiebreak.js";

const IMAGE_SEARCH = "https://www.google.com/search?tbm=isch&q="; // the words go on the end

const DEFAULT_TIEBREAKER = "penalty";
const TIEBREAKERS = {
	penalty: { label: "Penalty", run: penalty },
	wheel: { label: "Wheel", run: spin },
	dice: { label: "Dice", run: dice },
};

const PLAY_LIMITS = [0, 10, 20, 30, 45, 60, 120, 180]; // seconds a video or song in the pop-up plays for; 0: no limit
const playLimitLabel = (seconds) => (!seconds ? "No limit" : seconds > 60 ? `${seconds / 60} minutes` : `${seconds} seconds`);

const VS_ART = `
██╗   ██╗███████╗
██║   ██║██╔════╝
██║   ██║███████╗
╚██╗ ██╔╝╚════██║
╚████╔╝ ███████║
╚═══╝  ╚══════╝`.slice(1); // without the first line break

// An element with its properties and what goes inside it
function make(tag, props, ...children) {
	const e = Object.assign(el(tag), props);
	e.append(...children);
	return e;
}

const Heading = (text) => el("h3", null, text);
const Note = (text) => el("p", "optional", text);
const Buttons = (className, ...buttons) => make("div", { className: `buttons ${className}`.trim() }, ...buttons);
const Field = (label, input) => make("label", {}, label, input);

// A button that closes its pop-up; value says which one was pressed
const closeButton = (label, value, className, props) => make("button", { value, className, ...props }, label);

// The press has to start outside too, so dragging out of a text box doesn't close it
function closeOnClickOutside(dialog) {
	const isOutside = (e) => {
		const box = dialog.getBoundingClientRect();
		return e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom;
	};
	let pressedOutside = false;
	dialog.addEventListener("pointerdown", (e) => (pressedOutside = isOutside(e)));
	dialog.addEventListener("click", (e) => {
		if (pressedOutside && isOutside(e)) dialog.close();
		pressedOutside = false;
	});
}

// Every pop-up: its elements and what happens in it.
// app is what it needs from app.js: getState() and the functions it calls.
export function createDialogs(root, app) {
	// A pop-up, added to the page (closed)
	function Dialog(id, className, ...children) {
		const form = make("form", { method: "dialog", className }, ...children);
		return root.appendChild(make("dialog", { id }, form));
	}

	/* ---------- Confirm ---------- */
	const confirmText = el("p");
	const confirmOk = closeButton("OK", "ok", "danger");
	const confirmDialog = Dialog("confirm-dialog", "",
		confirmText,
		Buttons("", closeButton("Cancel", "cancel", "secondary"), confirmOk)
	);

	function askConfirm(message, okLabel = "OK") {
		if (confirmDialog.open) return Promise.resolve(false);
		return new Promise((resolve) => {
			confirmText.textContent = message;
			confirmOk.textContent = okLabel;
			confirmDialog.returnValue = "";
			confirmDialog.addEventListener("close", () => resolve(confirmDialog.returnValue === "ok"), { once: true });
			confirmDialog.showModal();
			confirmOk.focus();
		});
	}

	/* ---------- Add cards ---------- */
	const namesInput = make("textarea", { placeholder: "Arsenal\tEmirates\thttps://www.youtube.com/watch?v=…" });
	const importOptions = make("div", { id: "import-options" });
	const importLists = make("fieldset", { className: "import-lists" }, el("legend", null, "Import from other lists"), importOptions);
	const addDialog = Dialog("add-dialog", "",
		Heading("Add cards"),
		Note("Paste Google Sheets rows or share links — one per line."),
		namesInput,
		importLists,
		Buttons("push-right", closeButton("Done", "add", "purple"))
	);

	function renderImportOptions() {
		const { store } = app.getState();
		const others = Object.entries(store.lists).filter(([id]) => id !== store.activeId);
		importLists.hidden = !others.length;
		importOptions.replaceChildren(...others.map(([id, list]) => {
			const n = app.listCards(list).length;
			const ranked = Object.values(list.tiers || {}).flat().length;
			const pick = make("input", { type: "checkbox", value: id, className: "import-pick", disabled: !n });
			const keep = make("input", { type: "checkbox", className: "import-keep", disabled: !ranked });
			// Keeping the rank means importing it; not importing it means there's no rank to keep
			keep.addEventListener("change", () => { if (keep.checked) pick.checked = true; });
			pick.addEventListener("change", () => { if (!pick.checked) keep.checked = false; });
			return make("div", { className: "import-row" },
				make("label", { className: "import-option" + (n ? "" : " empty") },
					pick,
					el("span", "import-name", list.title),
					el("span", "import-count", plural(n, "card"))
				),
				make("label", {
					className: "import-option" + (ranked ? "" : " empty"),
					title: ranked ? "Put its cards in the same tiers here" : "No ranked cards in this list",
				}, keep, "Keep rank")
			);
		}));
	}

	function openAdd() {
		renderImportOptions();
		addDialog.showModal();
		namesInput.focus();
	}

	namesInput.addEventListener("input", app.save);
	addDialog.querySelector("form").addEventListener("submit", (e) => {
		if (e.submitter?.value !== "add") return; // Cancel — keep the text for next time
		const text = namesInput.value;
		namesInput.value = "";
		app.addCards(text, [...importOptions.querySelectorAll(".import-row")]
			.map((row) => ({ id: row.querySelector(".import-pick").value, picked: row.querySelector(".import-pick").checked, keepRank: row.querySelector(".import-keep").checked }))
			.filter((list) => list.picked));
	});

	/* ---------- Edit card ---------- */
	const editName = make("input", { required: true, autocomplete: "off", placeholder: "Required" });
	const editSubtitle = make("input", { autocomplete: "off", placeholder: "Optional" });
	const editLink = make("input", { autocomplete: "off", placeholder: "Optional" });
	// The list the card says it's from: any name, with the known ones suggested
	const editList = make("input", { id: "edit-list", autocomplete: "off" });
	const listNames = make("datalist", { id: "list-names" });
	editList.setAttribute("list", listNames.id);
	const nameField = Field("Name", editName);
	const subtitleField = Field("Subtitle", editSubtitle);
	const linkField = Field("Link", editLink);
	const editHeading = Heading("");
	const editDelete = button("Delete", "danger", deleteCard);
	// Save is the only submit button, so that's what Enter does
	const editDialog = Dialog("edit-dialog", "",
		editHeading,
		nameField,
		subtitleField,
		linkField,
		Field("From list", editList),
		listNames,
		Buttons("",
			editDelete,
			button("Cancel", "secondary", () => editDialog.close()),
			closeButton("Save", "save", "purple")
		)
	);
	// What's being edited: { card, seed } for each card, seed being its copy once a tournament has started
	let editing = [];
	let listOnly = false; // the selected cards, from the toolbar: only the list they're from
	let listBefore = ""; // what the list box started with

	// A tournament has copies of the cards: the same details, from the same tier
	function isCopy(seed, card) {
		const data = cardData(card);
		const same = (key) => String(seed[key] || "") === String(data[key] || "");
		return ["name", "subtitle", "link"].every(same)
			&& String(seed.list || app.getState().title).toUpperCase() === data.list
			&& seed.tier === (card.closest(".tier")?.dataset.tier || "U");
	}

	// Both work on the locked tier list too: only moving cards between tiers needs it unlocked
	const openEditor = (card) => openEdit([card], false);
	const openListEditor = (cards) => openEdit(cards, true);

	function openEdit(cards, onlyList) {
		if (editDialog.open || !cards.length) return;
		listOnly = onlyList;
		const { store, tournament, title } = app.getState();
		const seeds = [...(tournament?.seeds || [])];
		editing = cards.map((card) => {
			const i = seeds.findIndex((seed) => isCopy(seed, card));
			return { card, seed: i < 0 ? null : seeds.splice(i, 1)[0] }; // two the same: a copy each
		});
		const { name, subtitle, link, list } = cardData(cards[0]);
		const sameList = cards.every((card) => card.dataset.list === list);

		editHeading.textContent = cards.length > 1 ? `Edit ${cards.length} cards` : "Edit card";
		nameField.hidden = subtitleField.hidden = linkField.hidden = listOnly;
		editName.disabled = editLink.disabled = listOnly; // hidden, so not checked
		editDelete.hidden = listOnly || !!tournament; // the toolbar has its own; the bracket needs every card
		editName.value = name;
		editSubtitle.value = subtitle || "";
		editLink.value = link || "";
		editList.value = listBefore = sameList ? list : "";
		editList.placeholder = sameList ? title : "Different: leave empty to keep"; // cleared: this list
		listNames.replaceChildren(...[...new Set([title, ...Object.values(store.lists).map((l) => l.title), ...rankCards().map((c) => c.dataset.list)])]
			.map((value) => make("option", { value })));
		checkEditLink();
		editDialog.showModal();
		(listOnly ? editList : editName).select();
	}

	function checkEditLink() {
		const key = linkKey(editLink.value.trim());
		const other = key ? rankCards().find((c) => c !== editing[0].card && linkKey(c.dataset.link) === key) : null;
		editLink.setCustomValidity(other ? `This link is already used by "${other.dataset.name}"` : "");
	}
	editLink.addEventListener("input", checkEditLink);

	function deleteCard() {
		editing[0].card.remove();
		editDialog.close();
		app.save();
	}

	// The selected ones, from the toolbar
	async function deleteCards(cards) {
		if (!(await askConfirm(`Delete ${plural(cards.length, "card")}?`, "Delete"))) return;
		cards.forEach((card) => card.remove());
		app.stopSelecting();
		app.save();
	}

	// Only Save submits
	editDialog.querySelector("form").addEventListener("submit", () => {
		const { title } = app.getState();
		const list = editList.value.replace(/\s+/g, " ").trim();
		const typed = editLink.value.trim();

		editing.forEach(({ card, seed }) => {
			const item = cardData(card);
			if (editList.value !== listBefore) item.list = (list || title).toUpperCase();
			if (!listOnly) {
				item.name = editName.value.trim() || item.name;
				item.subtitle = editSubtitle.value.trim();
				const link = typed && withHttps(typed);
				if (link !== item.link) item.linkTitle = ""; // looked up again
				item.link = link;
			}
			card.replaceWith(app.createCard(item, { lookup: !listOnly }));
			if (seed) Object.assign(seed, item);
		});
		if (listOnly) showToast(`Edited ${plural(editing.length, "card")}`);
		app.stopSelecting();
		app.save();
	});

	/* ---------- Share ---------- */
	const linkModeBtn = button("Link", "secondary", () => showShare("link"));
	const rawModeBtn = button("Raw", "secondary", () => showShare("raw"));
	const shareModes = make("div", { className: "share-mode" }, linkModeBtn, rawModeBtn);
	shareModes.setAttribute("role", "group");
	shareModes.setAttribute("aria-label", "Share as");
	const shareNote = Note("");
	const exportText = make("textarea", { readOnly: true, wrap: "off", spellcheck: false });
	const exportDialog = Dialog("export-dialog", "",
		Heading("Share"),
		shareModes,
		shareNote,
		exportText,
		Buttons("push-right", button("Copy", "purple", copyShare))
	);
	closeOnClickOutside(exportDialog);
	let shareMode = "link";
	let shareRaw = "";
	let shareLink = "";
	let shareCards = 0;

	async function openShare() {
		const rows = app.shareRows();
		if (rows.length === 1) return showToast("Nothing to share — this list has no cards"); // just the headings
		shareCards = rows.length - 1;
		shareRaw = rows.map((r) => r.join("\t")).join("\n");
		shareLink = "";
		exportDialog.showModal();
		showShare("link"); // the default every time

		try {
			shareLink = await app.makeShareLink(shareRaw);
		} catch {
			shareLink = "";
			shareMode = "raw";
			showToast("This browser can't make share links — showing the rows instead", "error");
		}
		if (exportDialog.open) showShare();
	}

	function showShare(mode = shareMode) {
		shareMode = mode;
		const link = mode === "link";
		linkModeBtn.setAttribute("aria-pressed", String(link));
		rawModeBtn.setAttribute("aria-pressed", String(!link));
		exportText.classList.toggle("link", link);
		exportText.value = link ? shareLink || "Making the link…" : shareRaw;
		shareNote.textContent = link
			? location.protocol === "file:"
				? "Anyone who opens this link sees this tier list as it is now (or paste it into Add to bring its cards into Unranked). This page is opened from a file — put it online (e.g. GitHub Pages) so the link works on other devices."
				: app.getState().tournament
					? "Anyone who opens this link sees this tier list, its tournament and the judges' votes as they are now — or paste it into Add to bring its cards into Unranked."
					: "Anyone who opens this link sees this tier list as it is now — or paste it into Add to bring its cards into Unranked."
			: "Copy into Google Sheets, or paste into Add to restore the list.";
		exportText.focus();
		exportText.select();
	}

	async function copyShare() {
		if (shareMode === "link" && !shareLink) return; // still packing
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
		if (!ok) showToast("Couldn't copy — select the text and press Ctrl+C", "error");
		else if (shareMode === "link") showToast(`Link copied — ${plural(shareCards, "card")}, send it to anyone`);
		else showToast(`Copied ${plural(shareCards, "card")} — paste into Google Sheets`);
	}

	/* ---------- Judges ---------- */
	const judgesGlobalBox = make("input", { type: "checkbox" });
	const judgesList = make("ul", { id: "judges-list" });
	const judgeName = make("input", { placeholder: "Judge name", autocomplete: "off", maxLength: 40 });
	const judgesDialog = Dialog("judges-dialog", "",
		Heading("Judges"),
		make("label", { className: "check-row" }, judgesGlobalBox, el("span", null, "Global")),
		judgesList,
		make("div", { className: "judge-add" }, judgeName, button("Add judge", "", addJudge))
	);

	function renderJudges() {
		const { judges, judgesGlobal } = app.getState();
		judgesGlobalBox.checked = judgesGlobal;
		judgesList.replaceChildren(...judges.map((name, i) => {
			const li = el("li");
			li.append(el("span", null, name), button("×", "danger judge-remove", () => {
				judges.splice(i, 1);
				app.save();
				renderJudges();
			}, `Remove ${name}`));
			return li;
		}));
	}

	function openJudges() {
		renderJudges();
		judgesDialog.showModal();
		judgeName.focus();
	}

	function addJudge() {
		const { judges } = app.getState();
		const name = judgeName.value.replace(/\s+/g, " ").trim();
		if (!name) return;
		if (judges.some((j) => j.toLowerCase() === name.toLowerCase())) {
			judgeName.setCustomValidity(`${name} is already a judge`);
			judgeName.reportValidity();
			return;
		}
		judges.push(name);
		judgeName.value = "";
		app.save();
		renderJudges();
		judgeName.focus();
	}

	judgeName.addEventListener("input", () => judgeName.setCustomValidity(""));
	judgeName.addEventListener("keydown", (e) => {
		if (e.key === "Enter") {
			e.preventDefault();
			addJudge();
		}
	});
	judgesGlobalBox.addEventListener("change", () => {
		app.setJudgesGlobal(judgesGlobalBox.checked);
		renderJudges();
	});
	closeOnClickOutside(judgesDialog);
	judgesDialog.addEventListener("close", () => { if (app.getState().tournament) app.renderPage(); });

	/* ---------- Tie-breakers: for a match, and for a card given two ranks ---------- */
	let tiebreakRun = 0; // bumped to cancel a tie-breaker that's still playing
	const lock = (dialog, on) => dialog.querySelectorAll("button, select").forEach((b) => (b.disabled = on));

	// The one type of tie-breaker used everywhere: changing it in any dropdown changes it for all of them
	const tiebreaker = () => {
		const id = app.getState().store?.settings?.tiebreaker; // no store yet while the page loads
		return TIEBREAKERS[id] ? id : DEFAULT_TIEBREAKER;
	};

	// The type dropdown and [ TIE BREAK ]
	function TiebreakRow(run) {
		const select = el("select", "tb-select");
		select.title = "Tie-breaker (used everywhere)";
		select.setAttribute("aria-label", "Tie-breaker");
		select.append(...Object.entries(TIEBREAKERS).map(([value, t]) => make("option", { value }, t.label)));
		select.value = tiebreaker();
		select.addEventListener("change", () => app.setTiebreaker(select.value));
		const row = el("div", "spin-row");
		row.append(select, button("TIE BREAK", "spin", run, "Break the tie — fair 50/50"));
		return row;
	}

	const clearTiebreak = (body) => body.querySelector(".tb-overlay")?.remove();

	// Plays the tie-breaker between pair.a and pair.b in an overlay over the pop-up's body, so the pop-up
	// doesn't change size. onResult gets the winner and the method; the result stays up until Back.
	function runTiebreak({ dialog, body, pair, nameOf, resultText, onResult }) {
		const method = tiebreaker();
		lock(dialog, true); // no clicks while it plays out
		const runId = ++tiebreakRun;
		const alive = () => runId === tiebreakRun && dialog.open; // closing the pop-up cancels it
		clearTiebreak(body); // running again replaces it
		const overlay = body.appendChild(el("div", "tb-overlay"));
		const area = overlay.appendChild(el("div", "wheel-area"));
		TIEBREAKERS[method].run(area, pair, nameOf, (winner) => {
			if (!alive()) return;
			const again = el("div", "buttons tb-after");
			again.append(
				button("Back", "secondary", () => overlay.remove(), "Hide the tie-breaker"),
				button("Again", "spin", () => runTiebreak({ dialog, body, pair, nameOf, resultText, onResult }), "Run the tie-breaker again — the new result replaces this one")
			);
			area.append(el("p", "wheel-result", `${TIEBREAKERS[method].label}: ${resultText(winner)}`), again);
			lock(dialog, false);
			onResult(winner, method);
		}, alive);
	}

	/* ---------- Max playback: how long videos play in the pop-up ---------- */
	// One setting, for every list. Its dropdown is on the match pop-up, and on the video pop-up everywhere else
	const playLimit = () => {
		const seconds = app.getState().store.settings.maxPlay;
		return PLAY_LIMITS.includes(seconds) ? seconds : 0;
	};

	function PlayLimit(onChange) {
		const select = make("select", {},
			...PLAY_LIMITS.map((seconds) => make("option", { value: seconds }, playLimitLabel(seconds)))
		);
		select.addEventListener("change", () => {
			app.setPlayLimit(Number(select.value));
			onChange?.();
		});
		return make("label", { className: "play-limit" }, "Max playback", select);
	}

	const showPlayLimit = (label) => (label.querySelector("select").value = playLimit());

	/* ---------- Video, and ranking a card while it plays ---------- */
	const videoTitle = Heading("");
	const videoFrame = make("div", { id: "video-frame" });
	const rankPicker = make("div", { className: "rank-picker", hidden: true });
	const rankTie = TiebreakRow(breakRankTie);
	const videoLimit = PlayLimit(playVideo); // starts again, with the new limit
	const videoBody = make("div", { className: "match-body" },
		videoTitle,
		videoFrame,
		videoLimit,
		rankPicker,
		rankTie
	);
	const rankNext = button("Next", "success", rankRandom);
	rankNext.hidden = true;
	const videoDialog = Dialog("video-dialog", "video-modal",
		videoBody,
		Buttons("match-close", closeButton("Close", "close", "secondary"), rankNext)
	);
	let rankCard = null; // the card showing
	let ranks = []; // the tiers picked for it: one, or two for the tie-breaker to choose between

	let video = null; // what's showing: { media, title }, or { card } when there's nothing that plays here

	function playVideo() {
		const { media, title, card } = video;
		videoFrame.replaceChildren(card ? Placeholder(card.dataset) : mediaPlayer(media, title, true, playLimit()));
	}

	function showVideo(newVideo, title) {
		video = newVideo;
		videoLimit.hidden = matchDialog.open; // opened from a match: that pop-up has it
		showPlayLimit(videoLimit);
		playVideo();
		videoTitle.textContent = title || "";
		if (!videoDialog.open) videoDialog.showModal();
	}

	function openVideo(media, title) {
		endRanking();
		showVideo({ media, title }, title);
	}

	// Instead of the video: ▶ opens the link in a new tab, or an image search when there's no link
	function Placeholder({ name, subtitle, link }) {
		const a = el("a", "placeholder-play", "▶\uFE0E");
		a.href = link || IMAGE_SEARCH + encodeURIComponent(`${name} ${subtitle}`.trim());
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		a.title = link ? `Open ${link}` : "Search";
		const box = el("div", "video-placeholder");
		box.append(a);
		return box;
	}

	function openRankView(card) {
		rankCard = card;
		ranks = [card.closest(".tier")?.dataset.tier].filter(Boolean);
		clearTiebreak(videoBody);
		rankTie.hidden = false;
		rankPicker.hidden = false;
		rankNext.hidden = false;
		renderRankPicker();
		const { name, link } = card.dataset;
		const media = getMedia(link);
		showVideo(media && canEmbed() ? { media, title: name } : { card }, name);
	}

	function renderRankPicker() {
		const tied = ranks.length === 2;
		rankPicker.replaceChildren(
			...[...TIERS].reverse().map((t) => { // low to high, left to right
				const picked = ranks.includes(t);
				const b = button(t, `rank-opt tier-${t}` + (picked ? " picked" : ""), () => rankAs(t),
					picked ? `Click again to take ${t} off` : ranks.length ? `Tie-break between ${ranks[0]} and ${t}` : `Put ${rankCard.dataset.name} in ${t}`);
				b.setAttribute("aria-pressed", String(picked));
				b.disabled = tied && !picked; // two at most
				return b;
			})
		);
		// Always laid out, so the pop-up doesn't change size when a second rank is picked
		rankTie.classList.toggle("reserved", !tied);
		rankTie.querySelector("select").value = tiebreaker();
		const left = otherUnranked().length;
		rankNext.disabled = !left || tied;
		rankNext.title = tied ? "Break the tie first, or take one of the ranks off" : left ? "Rank another unranked card, picked at random" : "No unranked cards left";
	}

	// Picks a tier, or takes it off again. The card goes in the first one picked (none: back to Unranked);
	// with a second, it stays there until the tie-breaker chooses
	function rankAs(t) {
		if (!rankCard) return;
		setRanks(ranks.includes(t) ? ranks.filter((r) => r !== t) : [...ranks, t]);
	}

	function setRanks(tiers) {
		const before = rankCard.closest(".tier")?.dataset.tier;
		ranks = tiers;
		if (ranks[0] !== before) app.moveToTier(rankCard, ranks[0]);
		renderRankPicker();
	}

	function breakRankTie() {
		if (ranks.length !== 2) return;
		const [a, b] = ranks;
		const nameOf = (tier) => `${tier} tier`;
		runTiebreak({
			dialog: videoDialog,
			body: videoBody,
			pair: { a, b },
			nameOf,
			resultText: (tier) => `${rankCard.dataset.name} goes in ${tier}!`,
			onResult: (tier) => setRanks([tier]),
		});
	}

	// The unranked cards Next can pick from: all but the one showing
	function otherUnranked() {
		return [...document.querySelectorAll("#pool .card")].filter((card) => card !== rankCard);
	}

	function endRanking() {
		rankCard = null;
		ranks = [];
		clearTiebreak(videoBody);
		rankTie.hidden = true;
		rankPicker.hidden = true;
		rankPicker.replaceChildren();
		rankNext.hidden = true;
	}

	// Next, and Rank over the blurred box
	function rankRandom() {
		const cards = otherUnranked();
		if (cards.length) openRankView(cards[randomInt(cards.length)]);
	}

	videoDialog.addEventListener("close", () => {
		videoFrame.replaceChildren();
		tiebreakRun++;
		lock(videoDialog, false);
		endRanking();
	});

	/* ---------- Match ---------- */
	const matchTitle = Heading("");
	const sideA = el("div", "vs-side");
	const sideB = el("div", "vs-side");
	const vsArt = el("pre", "vs-art", VS_ART);
	vsArt.setAttribute("aria-label", "versus");
	const matchLimit = PlayLimit();
	const judgeVotes = make("div", { id: "vs-judges" });
	const matchBody = make("div", { className: "match-body" },
		matchTitle,
		make("div", { className: "versus" }, sideA, vsArt, sideB),
		matchLimit,
		judgeVotes
	);
	const matchNextBtn = button("Next", "success", playNext);
	const matchDialog = Dialog("match-dialog", "match-modal",
		matchBody,
		Buttons("match-close", closeButton("Close", "close", "secondary"), matchNextBtn)
	);
	let currentMatch = null; // { r, m } showing in the pop-up

	const isCurrent = (x) => currentMatch && x.r === currentMatch.r && x.m === currentMatch.m;

	function openMatch(r, m, opts = {}) {
		const { tournament } = app.getState();
		if (!tournament) return;
		const { knockout } = tournament;
		const rounds = computeRounds(knockout);
		const match = r === "3rd" ? thirdPlaceMatch(knockout, rounds) : rounds[r]?.[m];
		if (!match || match.a == null || match.b == null) return;
		const isFinal = r === rounds.length - 1;
		if (isFinal && finalLocked(knockout, rounds)) return; // 3rd place first

		if (r === "3rd") {
			matchTitle.textContent = "Third-place play-off";
		} else {
			const matchesInRound = rounds[r].length;
			matchTitle.textContent =
				roundName(matchesInRound * 2) + (matchesInRound > 1 ? ` · Match ${m + 1}` : "");
		}

		const fillSide = (seed, container) => {
			const item = tournament.seeds.find((s) => s.seed === seed);
			const card = app.createCard(item, { static: true });
			if (match.winner != null) card.classList.add(match.winner === seed ? "winner" : "loser");

			const isWinner = match.winner === seed;
			const pick = button(
				isWinner ? "✓ Winner" : "Winner",
				isWinner ? "won" : "", // purple once picked
				() => {
					app.setMatchWinner(r, m, isWinner ? null : seed); // pressing ✓ Winner again undoes it
					openMatch(r, m); // stay, showing the result — Next moves on
				},
				isWinner ? "Undo this result" : `Send ${item.name} through`
			);
			container.replaceChildren(card, pick);
		};

		currentMatch = { r, m };
		showPlayLimit(matchLimit);
		// Next — or Finish on the last match of the tournament (the Final: the third-place play-off always comes
		// first). Finish is greyed out until the Final has a winner, then it closes the pop-up.
		matchNextBtn.textContent = isFinal ? "Finish" : "Next";
		matchNextBtn.title = isFinal ? "Finish the tournament" : "Go to the next match to play";
		matchNextBtn.disabled = isFinal ? match.winner == null : !pickNext();
		fillSide(match.a, sideA);
		fillSide(match.b, sideB);
		if (!opts.keepPanel) renderJudgeVotes(r, m, match);
		if (!matchDialog.open) matchDialog.showModal();
	}

	function renderJudgeVotes(r, m, match) {
		const { tournament, judges } = app.getState();
		judgeVotes.replaceChildren();
		clearTiebreak(matchBody); // fresh match view
		matchDialog.style.setProperty("--judges", judges.length); // room for their rows (see the CSS)

		const key = `${r}:${m}`;
		tournament.votes ||= {};
		let v = tournament.votes[key];
		if (!v || v.a !== match.a || v.b !== match.b) v = { a: match.a, b: match.b, by: {} };

		const nameOf = (seed) => tournament.seeds.find((s) => s.seed === seed)?.name ?? `#${seed}`;
		// How this match was decided, if a tie-breaker was used (older saves stored v.wheel)
		const tb = v.tiebreak ?? (v.wheel != null ? { seed: v.wheel, method: "wheel" } : null);
		const decidedBy = tb && tb.seed === match.winner ? TIEBREAKERS[tb.method] : null;

		// Its result becomes the match winner
		const breakTie = () => runTiebreak({
			dialog: matchDialog,
			body: matchBody,
			pair: match,
			nameOf,
			resultText: (seed) => `${nameOf(seed)} goes through!`,
			onResult: (seed, method) => {
				v.tiebreak = { seed, method };
				delete v.wheel;
				tournament.votes[key] = v;
				app.setMatchWinner(r, m, seed);
				openMatch(r, m, { keepPanel: true }); // update the two cards (✓ Winner), keep the tie-breaker showing
			},
		});

		const tiebreakRow = (prefix) => {
			const row = TiebreakRow(breakTie);
			if (prefix) row.prepend(el("span", "hint", prefix));
			return row;
		};

		if (!judges.length) {
			// No judges: a tie-breaker is still there if you can't decide
			judgeVotes.appendChild(tiebreakRow(decidedBy ? `Decided by ${decidedBy.label}: ${nameOf(tb.seed)}.` : "Can't decide?"));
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
						app.setMatchWinner(r, m, a > bCount ? match.a : match.b); // everyone voted: majority wins
					} else {
						app.save();
						app.renderPage();
					}
					openMatch(r, m); // refresh the pop-up
				}, voted ? `${judge} voted for ${nameOf(seed)} — click to take it back` : `${judge} votes for ${nameOf(seed)}`);
				row.appendChild(b);
			}
			judgeVotes.appendChild(row);
		});

		const tie = waiting === 0 && countA === countB;
		const status =
			waiting > 0 ? `Waiting for ${plural(waiting, "judge")}.`
			: tie && decidedBy ? `It's a tie — decided by ${decidedBy.label}: ${nameOf(tb.seed)}.`
			: tie ? "It's a tie — break it below, or pick with the Winner buttons."
			: `Majority: ${nameOf(countA > countB ? match.a : match.b)}.`;
		judgeVotes.appendChild(el("p", "hint judges-status", status));
		// Always laid out so the pop-up doesn't change size when a tie appears — just invisible until then
		const tbRow = judgeVotes.appendChild(tiebreakRow());
		if (!tie) {
			tbRow.classList.add("reserved");
			tbRow.querySelectorAll("button, select").forEach((x) => (x.tabIndex = -1));
		}
	}

	function pickNext() {
		const list = openMatchesNow(app.getState().tournament.knockout);
		const i = list.findIndex(isCurrent);
		if (i === -1) return list[0] ?? null;
		return list.length > 1 ? list[(i + 1) % list.length] : null;
	}

	// Play, and Next in the pop-up: the next match to play, or closes it when there are none left
	function playNext() {
		const next = pickNext();
		if (next) openMatch(next.r, next.m);
		else if (!currentMatch || !openMatchesNow(app.getState().tournament.knockout).some(isCurrent)) matchDialog.close(); // all done
	}

	matchDialog.addEventListener("close", () => {
		currentMatch = null;
		tiebreakRun++;
		lock(matchDialog, false);
		app.matchClosed();
	});

	return {
		askConfirm,
		openAdd,
		openEditor,
		openListEditor,
		deleteCards,
		openShare,
		openJudges,
		openVideo,
		openRankView,
		rankRandom,
		openMatch,
		playNext,
		isMatchOpen: () => matchDialog.open,
		renderJudges,
		getDraft: () => namesInput.value, // text pasted into Add but not yet added
		setDraft: (text) => (namesInput.value = text),
	};
}
