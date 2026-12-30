import { button, el, readJSON, writeJSON } from "./util.js";

// ASCII visualisations over the Spotify player, like the ones in old media players. A page isn't allowed to hear
// what an embedded player plays, so these aren't the song's real sound: each track gets its own tempo and
// pattern (from its id), which follow where the player is in the track and settle when it's paused.
const MODE_KEY = "tierlist-visualiser";
const FRAME_MS = 60;
const SETTLE_MS = 5000; // drawn for this long after a pause, while the bars and their caps fall
const BLOCKS = " ▁▂▃▄▅▆▇█";
const SHADES = " .:-=+*#%@";

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const grid = (cols, rows) => Array.from({ length: rows }, () => Array(cols).fill(" "));

// The same number (0 to 1) for the same text or number every time
function hash(value) {
	let h = 2166136261;
	for (const c of String(value)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	h = Math.imul(h ^ (h >>> 15), 2246822507);
	return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

// Every mode draws from the same state: { cols, rows, time (seconds into the track), beat, level (0 to 1), seed, memory }
const MODES = {
	// Bars that jump to the beat, with caps that fall slowly
	Bars({ cols, rows, beat, level, seed, memory }) {
		const count = Math.max(1, Math.floor((cols + 1) / 3)); // two wide, one apart
		if (memory.bars?.length !== count) Object.assign(memory, { bars: Array(count).fill(0), caps: Array(count).fill(0) });
		const cells = grid(cols, rows);
		const left = Math.floor((cols - (count * 3 - 1)) / 2);
		const kick = (1 - (beat % 1)) ** 3;
		const step = Math.floor(beat * 4); // sixteenth notes

		for (let i = 0; i < count; i++) {
			const pitch = i / count; // bass on the left, treble on the right
			const note = hash(`${seed}:${i}:${step}`);
			const bass = Math.max(0, 1 - pitch * 3) * kick * 0.6;
			const target = level * clamp((0.2 + note * 0.65) * (1 - pitch * 0.4) + bass, 0, 1);
			memory.bars[i] += (target - memory.bars[i]) * (target > memory.bars[i] ? 0.6 : 0.2);
			memory.caps[i] = Math.max(memory.bars[i], memory.caps[i] - 0.018);

			const height = memory.bars[i] * rows;
			const cap = Math.min(rows - 1, Math.ceil(memory.caps[i] * rows));
			for (let y = 0; y < rows; y++) {
				let char = BLOCKS[Math.round(clamp(height - y, 0, 1) * 8)];
				if (char === " " && y === cap && memory.caps[i] > 0.02) char = "▁";
				cells[rows - 1 - y].fill(char, left + i * 3, left + i * 3 + 2);
			}
		}
		return cells;
	},

	// One line, like an oscilloscope
	Scope({ cols, rows, time, beat, level, seed }) {
		const cells = grid(cols, rows);
		const kick = 0.45 + 0.55 * (1 - (beat % 1)) ** 2;
		const middle = (rows - 1) / 2;
		let last = null;
		for (let x = 0; x < cols; x++) {
			const across = x / Math.max(1, cols - 1);
			const wave = Math.sin(across * 13 + time * 7) * 0.5
				+ Math.sin(across * (24 + seed * 12) - time * 11) * 0.3
				+ Math.sin(across * 61 + time * 17) * 0.2;
			const y = Math.round(middle + wave * Math.sin(across * Math.PI) * kick * level * middle);
			const from = last === null ? y : last;
			for (let row = Math.min(from, y); row <= Math.max(from, y); row++) cells[row][x] = row === y ? "*" : "|";
			last = y;
		}
		return cells;
	},

	// Rings turning around the middle
	Ambience({ cols, rows, time, beat, level, seed }) {
		const cells = grid(cols, rows);
		const kick = (1 - (beat % 1)) ** 2;
		const arms = 2 + Math.floor(seed * 4);
		for (let y = 0; y < rows; y++) {
			for (let x = 0; x < cols; x++) {
				const dx = (x - cols / 2) / 2; // characters are about twice as tall as they're wide
				const dy = y - rows / 2;
				const far = Math.hypot(dx, dy) / (rows / 2);
				const angle = Math.atan2(dy, dx);
				const glow = Math.sin(far * 6 - time * 3 + Math.sin(angle * arms + time) * 1.6) * 0.5 + 0.5;
				const shade = glow * (0.55 + kick * 0.45) * clamp(1.5 - far * 0.55, 0, 1) * level;
				cells[y][x] = SHADES[Math.round(clamp(shade, 0, 1) * (SHADES.length - 1))];
			}
		}
		return cells;
	},
};

// The visualiser for a track. Returns its element, and update() for what the player says it's doing.
// Clicking it changes the mode, which is remembered. It stops by itself once it's off the page
export function createVisualiser(trackId) {
	const names = Object.keys(MODES);
	let mode = names.includes(readJSON(MODE_KEY)) ? readJSON(MODE_KEY) : names[0];
	const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

	let seed = hash(trackId);
	let track = null;
	let playing = false;
	let position = 0; // seconds into the track, when the player last said
	let heardAt = 0; // and when that was
	let level = 0; // fades in when it plays, and out when it's paused
	let memory = {};
	let cols = 0;
	let rows = 0;
	let drawnAt = 0;

	const screen = el("pre");
	const label = el("span", "visualiser-mode", mode);
	const element = button("", "visualiser", nextMode, "Change the visualisation");
	screen.setAttribute("aria-hidden", "true");
	element.append(screen, label);

	function nextMode() {
		mode = names[(names.indexOf(mode) + 1) % names.length];
		writeJSON(MODE_KEY, mode);
		label.textContent = mode;
		memory = {};
		draw();
	}

	// How many characters fit
	function measure() {
		const sample = element.appendChild(el("pre", "visualiser-sample", "█".repeat(20)));
		cols = clamp(Math.floor(element.clientWidth / (sample.offsetWidth / 20 || 8)), 1, 240);
		rows = clamp(Math.floor(element.clientHeight / (sample.offsetHeight || 12)), 1, 80);
		sample.remove();
		draw();
	}

	function draw() {
		if (!cols) return;
		const time = position + (playing && !still ? (performance.now() - heardAt) / 1000 : 0);
		const beat = time * ((95 + seed * 45) / 60); // 95 to 140 beats a minute
		const cells = MODES[mode]({ cols, rows, time, beat, level, seed, memory });
		screen.textContent = cells.map((row) => row.join("")).join("\n");
	}

	function frame(now) {
		if (!element.isConnected) return observer.disconnect();
		requestAnimationFrame(frame);
		if (now - drawnAt < FRAME_MS || (!playing && now - heardAt > SETTLE_MS)) return;
		drawnAt = now;
		level = playing ? Math.min(1, level + 0.08) : Math.max(0, level - 0.05);
		draw();
	}

	// data: from the player's playback_update
	function update(data) {
		if (data.playingURI && data.playingURI !== track) {
			track = data.playingURI;
			seed = hash(track.split(":").pop()); // the next one in an album gets its own look
		}
		playing = !data.isPaused && !data.isBuffering;
		position = data.position / 1000;
		heardAt = performance.now();
		if (still) { // reduced motion: a picture that only changes when the player reports in
			level = playing ? 1 : 0;
			draw();
		}
	}

	const observer = new ResizeObserver(measure);
	observer.observe(element);
	if (!still) requestAnimationFrame(frame);
	return { element, update };
}
