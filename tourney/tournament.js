import {
	TIERS,
	canEmbed,
	cardData,
	computeRounds,
	el,
	finalLocked,
	getMedia,
	mediaPlayer,
	openMatchesNow,
	roundName,
	seedTitle,
	shuffle,
	thirdPlaceMatch
} from "./util.js";

// A new tournament, seeded from the tier list
export function createTournament() {
	const seeds = [];
	for (const tier of TIERS) {
		const cards = [...document.querySelectorAll(`.tier[data-tier="${tier}"] .card`)].map((c) => ({ ...cardData(c), tier }));
		seeds.push(...shuffle(cards));
	}
	// Auto seed (always on): cards still in Unranked go after the ranked tiers, in random order ("U" tier)
	const unranked = [...document.querySelectorAll("#pool .card")].map((c) => ({ ...cardData(c), tier: "U" }));
	seeds.push(...shuffle(unranked));
	seeds.forEach((s, i) => (s.seed = i + 1));

	return { seeds, knockout: seededBracket(seeds.length) };
}

function seededBracket(count) {
	const size = 2 ** Math.ceil(Math.log2(Math.max(2, count)));
	let order = [1];
	while (order.length < size) { order = order.flatMap((s) => [s, (order.length * 2) + 1 - s]); }
	const slots = order.map((seed) => (seed <= count ? seed : null));
	return { slots, winners: [] };
}

// Tournaments saved by older versions
export function upgradeTournament(t) {
	if (!t) return null;
	if (t.groups || !t.knockout?.slots) return { seeds: t.seeds, knockout: seededBracket(t.seeds.length) };
	return t;
}

// The tournament screen: the bracket (Tourney page), which pans, or the podium (Champion page), which doesn't.
// app is what it needs from app.js: getState(), createCard() and openMatch().
export function createTournamentScreen(viewport, app) {
	const screen = viewport.addScreen("tournament-screen", { canPan: () => app.getState().page === "tourney", centre: true, focus: nextMatch });
	let shown = null; // the tournament whose bracket was last shown

	// Where the bracket opens on a small screen: the next match to play, or the trophy once it's over
	function nextMatch() {
		const next = openMatchesNow(app.getState().tournament.knockout)[0];
		return screen.element.querySelector(next ? `[data-match="${next.r}:${next.m}"]` : ".trophy");
	}

	const itemOf = (t, seed) => t.seeds.find((s) => s.seed === seed);

	function TeamCard(t, seed, className = "") {
		const card = app.createCard(itemOf(t, seed), { static: true });
		card.className += ` mini ${className}`;
		return card;
	}

	/* ---------- Bracket ---------- */
	function Bracket(t) {
		const { knockout } = t;
		const rounds = computeRounds(knockout);
		const last = rounds.length - 1;
		const final = rounds[last][0];
		const finished = final.winner != null;
		// Highlighted all the way through: the finalists once it's over, otherwise the latest winner
		const traced = (finished ? [final.a, final.b] : [t.lastWinner]).filter((seed) => seed != null);
		const boxes = new Map(); // "r:m" → match box, for the connector lines

		const Team = (seed, className) => TeamCard(t, seed, className + (traced.includes(seed) ? " trace" : ""));

		function Match(match, r, m) {
			const box = el("div", "match");
			box.dataset.match = `${r}:${m}`;
			boxes.set(`${r}:${m}`, box);
			for (const seed of [match.a, match.b]) {
				if (seed == null) box.append(el("div", "slot-empty", match.bye ? "bye" : ""));
				else box.append(Team(seed, match.winner == null ? "" : match.winner === seed ? "winner" : "loser"));
			}
			if (match.bye || match.a == null || match.b == null) return box; // not ready to play
			if (r === last && finalLocked(knockout, rounds)) {
				box.classList.add("locked");
				box.title = "Play the third-place match first";
				box.append(el("div", "lock-badge", "LOCKED"));
			} else {
				box.classList.add("playable");
				box.title = "Open this match";
				box.addEventListener("click", () => app.openMatch(r, m));
			}
			return box;
		}

		// Half of a round's matches: the first half goes on the left of the Final, the second on the right
		function Round(r, side) {
			const half = rounds[r].length / 2;
			const from = side === "left" ? 0 : half;
			const matches = el("div", "matches");
			matches.append(...rounds[r].slice(from, from + half).map((match, i) => Match(match, r, from + i)));
			const column = el("div", `round ${side}`);
			column.append(el("h4", null, roundName(rounds[r].length * 2)), matches);
			return column;
		}

		// The Final, the trophy, and the third-place play-off (semi-final losers) under it
		function Centre() {
			const trophy = el("div", "trophy");
			trophy.append(el("div", "trophy-label", "Champion"), finished ? Team(final.winner, "winner") : el("div", "slot-empty", "?"));
			const wrap = el("div", "final-wrap");
			wrap.append(Match(final, last, 0), trophy);
			const third = thirdPlaceMatch(knockout, rounds);
			if (third) {
				const thirdWrap = el("div", "third-wrap");
				thirdWrap.append(el("h4", null, "Third place"), Match(third, "3rd", 0));
				wrap.append(thirdWrap);
			}
			const matches = el("div", "matches");
			matches.append(wrap);
			const column = el("div", "round centre");
			column.append(el("h4", null, roundName(2)), matches);
			return column;
		}

		const early = [...rounds.keys()].slice(0, last);
		const bracket = el("div", "bracket" + (finished ? " finished" : ""));
		bracket.append(...early.map((r) => Round(r, "left")), Centre(), ...early.reverse().map((r) => Round(r, "right")));
		new ResizeObserver(() => drawLines(bracket, boxes, rounds, traced)).observe(bracket);
		return bracket;
	}

	// The lines joining each match to the one its winner goes to
	function drawLines(bracket, boxes, rounds, traced) {
		bracket.querySelector("svg.bracket-lines")?.remove();
		const width = bracket.offsetWidth;
		const height = bracket.offsetHeight;
		if (!width || !height) return; // hidden right now
		const frame = bracket.getBoundingClientRect();
		const scale = frame.width / width; // undo the pan/zoom transform
		const place = (box) => {
			const rect = box.getBoundingClientRect();
			return {
				left: (rect.left - frame.left) / scale,
				right: (rect.right - frame.left) / scale,
				mid: (rect.top - frame.top + rect.height / 2) / scale,
			};
		};
		const svgEl = (tag, attributes) => {
			const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
			for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
			return node;
		};

		const lines = svgEl("svg", { class: "bracket-lines", width, height, "aria-hidden": "true" });
		rounds.slice(0, -1).forEach((round, r) => round.forEach((match, m) => {
			const from = place(boxes.get(`${r}:${m}`));
			const to = place(boxes.get(`${r + 1}:${Math.floor(m / 2)}`));
			const leftSide = from.right <= to.left; // this match is left of its next one
			const x1 = leftSide ? from.right : from.left;
			const x2 = leftSide ? to.left : to.right;
			lines.append(svgEl("path", {
				d: `M${x1},${from.mid} H${(x1 + x2) / 2} V${to.mid} H${x2}`,
				class: traced.includes(match.winner) ? "done" : "",
			}));
		}));
		bracket.prepend(lines);
	}

	// The seeding list, over the left of the bracket
	function SeedPanel(t) {
		const list = el("ol", "seeding-list");
		list.append(...t.seeds.map((s) => {
			const li = el("li");
			li.title = seedTitle(s);
			li.append(el("span", "seed-num", `#${s.seed}`), el("span", `tier-chip tier-${s.tier}`, s.tier), el("span", null, s.name));
			return li;
		}));
		const panel = el("div", "seed-panel");
		panel.append(list);
		return panel;
	}

	/* ---------- Champion page: 1st with their video, then 2nd and 3rd ---------- */
	function ChampionPage(t, autoplay) {
		const rounds = computeRounds(t.knockout);
		const final = rounds[rounds.length - 1][0];
		const third = thirdPlaceMatch(t.knockout, rounds);
		const nameOf = (seed) => itemOf(t, seed).name;

		function Banner(seed) {
			const banner = el("div", "champion-banner");
			banner.append(el("div", "champion-label", "Champion"), TeamCard(t, seed, "winner"));
			const media = getMedia(itemOf(t, seed).link);
			if (media && canEmbed() && !app.getState().matchOpen) { // after the final: once its pop-up is closed
				const player = mediaPlayer(media, `${nameOf(seed)} — ${media.ytId ? "video" : "Spotify"}`, autoplay);
				player.classList.add("champion-video");
				banner.append(player);
			}
			return banner;
		}

		function Place(label, className, seed) {
			const played = seed != null;
			const box = el("div", `podium-place ${className}`);
			box.append(
				el("div", "podium-label", label),
				played ? TeamCard(t, seed) : el("div", "slot-empty", "—"),
				el("div", "podium-name", played ? nameOf(seed) : "Not played")
			);
			return box;
		}

		// The place number in a block on the left, like the S–F tier labels
		function Row(number, className, content) {
			const row = el("div", `place-row ${className}`);
			row.append(el("div", "place-label", number), content);
			return row;
		}

		const podium = el("div", "podium");
		podium.append(
			Row("1", "gold", Banner(final.winner)),
			Row("2", "silver", Place("2nd", "silver", final.winner === final.a ? final.b : final.a))
		);
		if (third) podium.append(Row("3", "bronze", Place("3rd", "bronze", third.winner)));
		const page = el("div", "champion-page");
		page.append(podium);
		return page;
	}

	function render() {
		const { tournament, page, seeding, autoplay } = app.getState();
		if (page === "champion") {
			screen.element.replaceChildren(ChampionPage(tournament, autoplay));
			viewport.show(screen);
			return;
		}
		screen.element.replaceChildren(Bracket(tournament));
		viewport.show(screen, seeding ? SeedPanel(tournament) : null); // keeps your own pan and zoom
		if (shown !== tournament) viewport.reset(screen); // a different tournament: start fitted
		shown = tournament;
	}

	// Off the page: emptied, so the champion's video doesn't play on out of sight
	const clear = () => screen.element.replaceChildren();

	return { render, clear };
}
