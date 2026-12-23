import {
	TIERS,
	button,
	canEmbedVideo,
	cardData,
	computeRounds,
	el,
	finalLocked,
	getYouTubeId,
	linkKey,
	openMatchesNow,
	plural,
	randomInt,
	roundName,
	showToast,
	thirdPlaceMatch,
	withHttps,
	youTubePlayer
} from "./util.js";
import { penalty, spin, dice } from "./tiebreak.js";

const DEFAULT_TIEBREAKER = "penalty";
const TIEBREAKERS = {
	penalty: { label: "Penalty", run: penalty, desc: "Kicks revealed one by one — best of 5, then sudden death." },
	wheel: { label: "Wheel", run: spin, desc: "A ring of names — the highlight races round and crawls to a stop." },
	dice: { label: "Dice", run: dice, desc: "Both roll a d20; higher wins, a draw rolls again." },
};
const tiebreakerId = (tournament) => (TIEBREAKERS[tournament?.tiebreaker] ? tournament.tiebreaker : DEFAULT_TIEBREAKER);
export const tiebreakerLabel = (tournament) => TIEBREAKERS[tiebreakerId(tournament)].label;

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
			return make("label", { className: "import-option" + (n ? "" : " empty") },
				make("input", { type: "checkbox", value: id, disabled: !n }),
				el("span", "import-name", list.title),
				el("span", "import-count", plural(n, "card"))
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
		app.addCards(text, [...importOptions.querySelectorAll("input:checked")].map((box) => box.value));
	});

	/* ---------- Edit card ---------- */
	const editName = make("input", { required: true, autocomplete: "off", placeholder: "Required" });
	const editSubtitle = make("input", { autocomplete: "off", placeholder: "Optional" });
	const editLink = make("input", { autocomplete: "off", placeholder: "Optional" });
	const editDialog = Dialog("edit-dialog", "",
		Heading("Edit card"),
		Field("Name", editName),
		Field("Subtitle", editSubtitle),
		Field("Link", editLink),
		Buttons("",
			closeButton("Delete", "delete", "danger", { formNoValidate: true }),
			closeButton("Cancel", "cancel", "secondary", { formNoValidate: true }),
			closeButton("Save", "save", "purple")
		)
	);
	let editingCard = null;

	function openEditor(card) {
		if (editDialog.open || app.getState().tournament) return; // already editing, or the list is finished (locked)
		editingCard = card;
		const { name, subtitle, link } = cardData(card);
		editName.value = name;
		editSubtitle.value = subtitle || "";
		editLink.value = link || "";
		checkEditLink();
		editDialog.showModal();
		editName.select();
	}

	function checkEditLink() {
		const key = linkKey(editLink.value.trim());
		const other = key ? [...document.querySelectorAll(".card")].find((c) => c !== editingCard && linkKey(c.dataset.link) === key) : null;
		editLink.setCustomValidity(other ? `This link is already used by "${other.dataset.name}"` : "");
	}
	editLink.addEventListener("input", checkEditLink);

	editDialog.querySelector("form").addEventListener("submit", (e) => {
		const action = e.submitter?.value || "save";
		const card = editingCard;
		editingCard = null;
		if (!card) return;

		if (action === "delete") {
			card.remove();
			app.save();
			return;
		}
		if (action !== "save") return; // Cancel

		const old = cardData(card);
		const typed = editLink.value.trim();
		const link = typed && withHttps(typed);

		card.replaceWith(app.createCard({
			name: editName.value.trim() || old.name,
			subtitle: editSubtitle.value.trim(),
			link,
			// Keep the fetched title if the link didn't change; otherwise look it up again
			linkTitle: link === old.link ? old.linkTitle : "",
			list: old.list, // stays in the same tier list
		}));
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
		make("label", { className: "judges-global" }, judgesGlobalBox, el("span", null, "Global")),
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

	/* ---------- Default tie-breaker ---------- */
	const tiebreakOptions = make("div", { id: "tb-options" });
	const tiebreakDialog = Dialog("tiebreak-dialog", "",
		Heading("Default tie-breaker"),
		Note("Used when the judges tie or you can't decide. Each match can still pick a different one."),
		tiebreakOptions
	);
	closeOnClickOutside(tiebreakDialog);

	function renderTiebreakOptions() {
		const { tournament } = app.getState();
		const current = tiebreakerId(tournament);
		tiebreakOptions.replaceChildren(...Object.entries(TIEBREAKERS).map(([id, t]) => {
			const option = button("", "tb-option" + (id === current ? " active" : ""), () => {
				tournament.tiebreaker = id;
				app.save();
				app.renderPage();
				renderTiebreakOptions(); // stays open, showing the new choice
				tiebreakOptions.querySelector(".active").focus();
			}, id === current ? "Current default" : `Use ${t.label} by default`);
			option.append(el("span", "tb-option-label", t.label), el("span", "tb-option-desc", t.desc));
			return option;
		}));
	}

	function openTiebreakPicker() {
		if (!app.getState().tournament) return;
		renderTiebreakOptions();
		tiebreakDialog.showModal();
	}

	/* ---------- Video, and ranking a card while it plays ---------- */
	const videoTitle = Heading("");
	const videoFrame = make("div", { id: "video-frame" });
	const rankPicker = make("div", { className: "rank-picker", hidden: true });
	const rankNext = button("Next", "success", rankRandom);
	rankNext.hidden = true;
	const videoDialog = Dialog("video-dialog", "video-modal",
		videoTitle,
		videoFrame,
		rankPicker,
		Buttons("match-close", closeButton("Close", "close", "secondary"), rankNext)
	);
	let rankCard = null; // the card showing

	function showVideo(content, title) {
		videoFrame.replaceChildren(content);
		videoTitle.textContent = title || "";
		if (!videoDialog.open) videoDialog.showModal();
	}

	function openVideo(ytId, title) {
		endRanking();
		showVideo(youTubePlayer(ytId, title), title);
	}

	// Instead of the video: ▶ opens the link in a new tab, or an image search when there's no link
	function Placeholder({ name, subtitle, link }) {
		const a = el("a", "placeholder-play", "▶\uFE0E");
		a.href = link || `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${name} ${subtitle}`.trim())}`;
		a.target = "_blank";
		a.rel = "noopener noreferrer";
		a.title = link ? `Open ${link}` : "Search";
		const box = el("div", "video-placeholder");
		box.append(a);
		return box;
	}

	function openRankView(card) {
		rankCard = card;
		const { name, link } = card.dataset;
		const ytId = getYouTubeId(link);
		rankPicker.hidden = false;
		rankNext.hidden = false;
		renderRankPicker();
		showVideo(ytId && canEmbedVideo() ? youTubePlayer(ytId, name) : Placeholder(card.dataset), name);
	}

	const rankedTier = () => rankCard.closest(".tier")?.dataset.tier;

	function renderRankPicker() {
		const current = rankedTier();
		rankPicker.replaceChildren(
			...[...TIERS].reverse().map((t) => // low to high, left to right
				button(t, `rank-opt tier-${t}` + (t === current ? " picked" : ""), () => rankAs(t), t === current ? "Click again to unrank" : `Put ${rankCard.dataset.name} in ${t}`)
			)
		);
		const left = otherUnranked().length;
		rankNext.disabled = !left;
		rankNext.title = left ? "Rank another unranked card, picked at random" : "No unranked cards left";
	}

	function rankAs(t) {
		if (!rankCard) return;
		app.moveToTier(rankCard, t === rankedTier() ? null : t); // the picked one again: back to Unranked
		renderRankPicker();
	}

	// The unranked cards Next can pick from: all but the one showing
	function otherUnranked() {
		return [...document.querySelectorAll("#pool .card")].filter((card) => card !== rankCard);
	}

	function endRanking() {
		rankCard = null;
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
		endRanking();
	});

	/* ---------- Match ---------- */
	const matchTitle = Heading("");
	const sideA = el("div", "vs-side");
	const sideB = el("div", "vs-side");
	const vsArt = el("pre", "vs-art", VS_ART);
	vsArt.setAttribute("aria-label", "versus");
	const judgeVotes = make("div", { id: "vs-judges" });
	const matchBody = make("div", { className: "match-body" },
		matchTitle,
		make("div", { className: "versus" }, sideA, vsArt, sideB),
		judgeVotes
	);
	const matchNextBtn = button("Next", "success", playNext);
	const matchDialog = Dialog("match-dialog", "match-modal",
		matchBody,
		Buttons("match-close", closeButton("Close", "close", "secondary"), matchNextBtn)
	);
	let currentMatch = null; // { r, m } showing in the pop-up
	let tiebreakRun = 0; // bumped to cancel a tie-breaker that's still playing

	const lockMatch = (on) => matchDialog.querySelectorAll("button, select").forEach((b) => (b.disabled = on));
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
			lockMatch(true); // no clicks while it plays out
			const runId = ++tiebreakRun;
			const alive = () => runId === tiebreakRun && matchDialog.open; // closing the pop-up cancels it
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
				app.setMatchWinner(r, m, seed);
				lockMatch(false);
				openMatch(r, m, { keepPanel: true }); // update the two cards (✓ Winner), keep the tie-breaker showing
			}, alive);
		};

		// Pick a method (starts on the tournament's default — change it for just this match) and run it
		const tiebreakRow = (prefix) => {
			const row = el("div", "spin-row");
			if (prefix) row.appendChild(el("span", "hint", prefix));
			const select = tiebreakSelect(tournament);
			const go = button("TIE BREAK", "spin", () => runTiebreak(select.value), "Break the tie — fair 50/50");
			row.append(select, go);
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

	function tiebreakSelect(tournament) {
		const select = el("select", "tb-select");
		select.title = "Tie-breaker";
		for (const [id, t] of Object.entries(TIEBREAKERS)) {
			const option = el("option", null, t.label);
			option.value = id;
			select.appendChild(option);
		}
		select.value = tiebreakerId(tournament);
		return select;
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
		lockMatch(false);
		app.matchClosed();
	});

	return {
		askConfirm,
		openAdd,
		openEditor,
		openShare,
		openJudges,
		openTiebreakPicker,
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
