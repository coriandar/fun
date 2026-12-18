import {
	el,
    randomInt
} from "./util.js";

const LATER = 50;
const reducedMotion = () => false;
const later = (ms, alive, fn) => setTimeout(() => alive() && fn(), reducedMotion() ? ms * 0.25 : ms);

export function spin(container, match, nameOf, onDone, alive) {
	const MAX_SLOTS = 8;
	const teamOf = (i) => (i % 2 === 0 ? match.a : match.b);
	const pad = (n) => " ".repeat(n);
	const text = (s) => document.createTextNode(s);
	const slots = [];
	const winner = randomInt(2) === 0 ? match.a : match.b;
	const options = [...Array(MAX_SLOTS).keys()].filter((i) => teamOf(i) === winner);
	const target = options[randomInt(options.length)];
	const start = randomInt(MAX_SLOTS);
	const laps = reducedMotion() ? 1 : 3;
	const steps = laps * MAX_SLOTS + ((target - start + MAX_SLOTS) % MAX_SLOTS);
	const show = (i) => { slots.forEach((s, k) => s.classList.toggle("on", k === i)); };

	const fit = (s, w) => {
		s = s.toUpperCase().slice(0, w);
		const left = Math.floor((w - s.length) / 2);
		return " ".repeat(left) + s + " ".repeat(w - s.length - left);
	};

	const slot = (i) => {
		const span = el("span", "wslot " + (i % 2 === 0 ? "team-a" : "team-b"), "[" + fit(nameOf(teamOf(i)), 9) + "]");
		slots[i] = span;
		return span;
	};

	const art = el("pre", "tb-ascii wheel-ascii");
	art.append(
		text(pad(14)), slot(0), text(pad(14) + "\n"),
		text(pad(4)), slot(7), text(pad(9)), slot(1), text(pad(4) + "\n"),
		slot(6), text(pad(8)), text(pad(8)), text(pad(8)), slot(2), text("\n"),
		text(pad(4)), slot(5), text(pad(9)), slot(3), text(pad(4) + "\n"),
		text(pad(14)), slot(4), text(pad(14))
	);
	container.replaceChildren(art);

	let n = 0;

	const step = () => {
		show((start + n) % MAX_SLOTS);
		if (n >= steps) {
			slots[target].classList.add("won");
			later(LATER, alive, () => onDone(winner));
			return;
		}
		n++;
		later(LATER, alive, step);
	};
	step();
}

export function dice(container, match, nameOf, onDone, alive) {
	const num = (n) => String(n).padStart(2, " ").padEnd(3, " ");
	const face = (n) =>
		[
			"     .^.     ",
			"   .' | '.   ",
			" .'  / \\  '. ",
			"|   /   \\   |",
			"|  /" + " " + num(n) + " " + "\\  |",
			"| /_______\\ |",
			" '.       .' ",
			"   '-._.-'   ",
		].join("\n");

	const turned = (n) =>
		[
			"   .-'''-.   ",
			" .'\\     /'. ",
			"|   \\" + num(n) + "/   |",
			"|    \\ /    |",
			"|     v     |",
			" '.   |   .' ",
			"   '-.|.-'   ",
			"             ",
		].join("\n");

	const d20 = () => randomInt(20) + 1;
	const board = el("div", "dice-board");

	const blocks = [match.a, match.b].map((seed) => {
		const block = el("div", "die-block");
		const die = el("pre", "die tb-ascii", face(20));
		const value = el("div", "die-value", "");
		block.append(die, value, el("div", "die-name", nameOf(seed)));
		board.appendChild(block);
		return { seed, block, die, value };
	});

	const status = el("p", "pen-status", "Rolling…");
	container.replaceChildren(board, status);

	const tumble = (done) => {
		const steps = reducedMotion() ? 6 : 22;
		let i = 0;
		const step = () => {
			const t = i / steps;
			blocks.forEach((b, side) => {
				b.die.textContent = i % 2 === 0 ? turned(d20()) : face(d20());
				const bounce = Math.round(26 * (1 - t) * Math.abs(Math.sin(i * 1.3 + side)));
				const tilt = Math.round((randomInt(2) ? 1 : -1) * (6 + randomInt(18)) * (1 - t));
				b.die.style.transform = `translateY(${-bounce}px) rotate(${tilt}deg)`;
			});
			i++;
			if (i < steps) later(LATER * t * t, alive, step);
			else later(LATER, alive, done);
		};
		step();
	};

	const roll = () => {
		blocks.forEach((b) => b.block.classList.remove("win", "lose"));
		blocks.forEach((b) => (b.value.textContent = ""));
		status.textContent = "Rolling…";
		tumble(() => {
			blocks.forEach((b) => (b.die.style.transform = ""));
			const [ra, rb] = [d20(), d20()];
			blocks[0].die.textContent = face(ra);
			blocks[1].die.textContent = face(rb);
			blocks[0].value.textContent = String(ra);
			blocks[1].value.textContent = String(rb);
			if (ra === rb) {
				status.textContent = `Both rolled ${ra} — rolling again…`;
				later(LATER, alive, roll);
				return;
			}
			const winIdx = ra > rb ? 0 : 1;
			blocks[winIdx].block.classList.add("win");
			blocks[1 - winIdx].block.classList.add("lose");
			status.textContent = `${nameOf(blocks[winIdx].seed)} rolls higher!`;
			later(LATER, alive, () => onDone(blocks[winIdx].seed));
		});
	};
	roll();
}

export function penalty(container, match, nameOf, onDone, alive) {
	const PITCH = [
		"   +-------------------------+   ",
		"   |                         |   ",
		"   |                         |   ",
		"   |                         |   ",
		"=================================",
		"                                 ",
		"                                 ",
		"                                 ",
	];

	const SPOT = { r: 7, c: 16 };

	const scores = () => randomInt(100) < 75; // 75% of penalties go in
	const first = randomInt(2) === 0 ? "a" : "b";
	const other = first === "a" ? "b" : "a";
	const goals = { a: 0, b: 0 };
	const taken = { a: 0, b: 0 };
	const kicks = [];
	let winner = null;

	const kick = (side, suddenDeath) => {
		const scored = scores();
		kicks.push({ side, n: taken[side], scored, suddenDeath });
		taken[side]++;
		if (scored) goals[side]++;
	};

	for (let k = 0; k < 10 && !winner; k++) {
		kick(k % 2 === 0 ? first : other, false);
		if (goals.a > goals.b + (5 - taken.b)) winner = "a";
		else if (goals.b > goals.a + (5 - taken.a)) winner = "b";
	}

	if (!winner && goals.a !== goals.b) winner = goals.a > goals.b ? "a" : "b";

	while (!winner) {
		kick(first, true);
		kick(other, true);
		if (goals.a !== goals.b) winner = goals.a > goals.b ? "a" : "b";
	}

	const marks = { a: [], b: [] };
	const score = { a: 0, b: 0 };
	const art = el("pre", "tb-ascii pen-ascii");
	const pitch = el("pre", "tb-ascii pen-pitch");
	const status = el("p", "pen-status", `${nameOf(match[first])} to kick first…`);
	container.replaceChildren(art, pitch, status);

	const drawPitch = (ball, keeper) => {
		const rows = PITCH.map((s) => [...s]);
		const put = (r, c, str) => {
			[...str].forEach((ch, j) => {
				if (r >= 0 && r < rows.length && c + j >= 0 && c + j < rows[r].length) rows[r][c + j] = ch;
			});
		};
		if (keeper.pose === "stand") {
			put(2, keeper.c - 1, "\\O/");
			put(3, keeper.c - 1, "/ \\");
		} else {
			put(keeper.row ?? 2, keeper.c - 1, keeper.pose === "left" ? "O~~" : "~~O");
		}
		if (ball) put(ball.r, ball.c, "o");
		pitch.textContent = rows.map((r) => r.join("")).join("\n");
	};
	drawPitch(SPOT, { c: 16, pose: "stand" });

	const playKick = (scored, done) => {
		const outcome = scored ? "goal" : randomInt(2) ? "saved" : "wide";
		const side = randomInt(2) ? -1 : 1; // where the ball goes: -1 left, 1 right
		const target =
			outcome === "wide" ? { r: 2, c: side < 0 ? 1 : 31 }
			: { r: 1 + randomInt(2), c: 16 + side * (7 + randomInt(4)) };
		const diveSide = outcome === "saved" ? side : outcome === "goal" ? -side : randomInt(2) ? -1 : 1;
		const diveTo = outcome === "saved" ? target.c : 16 + diveSide * 8;
		const FRAMES = reducedMotion() ? 3 : 5;
		let f = 0;
		const frame = () => {
			f++;
			const t = f / FRAMES;
			const ball = { r: Math.round(SPOT.r + (target.r - SPOT.r) * t), c: Math.round(SPOT.c + (target.c - SPOT.c) * t) };
			const keeper = t < 0.3
				? { c: 16, pose: "stand" }
				: { c: Math.round(16 + (diveTo - 16) * Math.min(1, (t - 0.3) / 0.6)), pose: diveSide < 0 ? "left" : "right", row: target.r };
			if (f < FRAMES) {
				drawPitch(ball, keeper);
				later(LATER, alive, frame);
				return;
			}
			if (outcome === "saved") {
				drawPitch(null, { c: diveTo, pose: diveSide < 0 ? "left" : "right", row: target.r });
				later(LATER, alive, () => {
					drawPitch({ r: 5, c: 16 + side * 4 }, { c: diveTo, pose: diveSide < 0 ? "left" : "right", row: target.r });
					later(LATER, alive, done);
				});
			} else {
				drawPitch(target, keeper);
				later(LATER, alive, done);
			}
		};
		later(LATER, alive, frame);
		return outcome;
	};

	const label = (side) => nameOf(match[side]).toUpperCase().slice(0, 12).padEnd(12);
	const render = () => {
		const count = Math.max(5, marks.a.length, marks.b.length);
		const width = 1 + 12 + 2 + count * 3 + 2 + 2 + 1;
		const nodes = [];
		const text = (s) => nodes.push(document.createTextNode(s));
		text("╔═ PENALTIES " + "═".repeat(width - 12) + "╗\n");
		for (const side of [first, other]) {
			text("║ " + label(side) + "  ");
			for (let n = 0; n < count; n++) {
				const m = marks[side][n];
				if (!m) text("[ ]");
				else nodes.push(el("span", "pen-" + m, m === "goal" ? "[O]" : m === "miss" ? "[X]" : "[*]"));
			}
			text("  " + String(score[side]).padStart(2) + " ║\n");
		}
		text("╚" + "═".repeat(width) + "╝");
		art.replaceChildren(...nodes);
	};
	render();

	let i = 0;
	const next = () => {
		if (i >= kicks.length) {
			status.textContent = `${nameOf(match[winner])} win the shootout ${goals[winner]}–${goals[winner === "a" ? "b" : "a"]}!`;
			later(LATER, alive, () => onDone(match[winner]));
			return;
		}
		const k = kicks[i++];
		status.textContent = (k.suddenDeath ? "Sudden death! " : "") + `${nameOf(match[k.side])} steps up…`;
		marks[k.side][k.n] = "kick";
		render();
		drawPitch(SPOT, { c: 16, pose: "stand" }); // ball on the spot, keeper set
		const outcome = playKick(k.scored, () => {
			marks[k.side][k.n] = k.scored ? "goal" : "miss";
			if (k.scored) score[k.side]++;
			status.textContent = k.scored ? "GOAL!" : outcome === "saved" ? "Saved!" : "Wide!";
			render();
			later(LATER, alive, next);
		});
	};
	later(LATER, alive, next);
}