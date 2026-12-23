const STORAGE_KEY = "habit-tracker";
const WEEKS = 53;
const TOAST_MS = 2500;
const HOLD_MS = 200; // touch: hold this long on a day to show its date (and start filling in edit mode)
const HOLD_SLOP = 8; // px a finger may wobble during the hold
const DEFAULT_NAME = "New habit";
const DEFAULT_COLOUR = "green";
const COLOURS = {
	green: "#7fe0b0",
	cyan: "#74cdec",
	blue: "#83a2ff",
	purple: "#ad8bff",
	red: "#fa82b0",
	orange: "#fca482",
	yellow: "#f2d67c",
	lime: "#b9dc78",
	teal: "#5fcfc6",
	magenta: "#e884e4",
	coral: "#fb837b",
	slate: "#9aa3c7",
};
// const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]; // rows run Sunday to Saturday, like GitHub
const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const ARROW_DAYS = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const monthFormat = new Intl.DateTimeFormat(undefined, { month: "short" });

const app = document.getElementById("app");
const dialogs = document.getElementById("dialogs");
const toast = document.getElementById("toast");
const dateTip = document.getElementById("date-tip");

let habits = load(); // [{ id, name, colour, days: ["2026-12-23", …] }]
let editingId = null; // the card in edit mode, one at a time
let drag = null; // { start, fill, x, y, painted }
let toastTimer;
let timerTouch;


/* ---------- Days: local "YYYY-MM-DD" strings, so they sort and compare as text ---------- */
const toDay = (date) => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
const addDays = (day, n) => toDay(toDate(day, n));
const today = () => toDay(new Date());
const canEdit = (day) => day <= today();
const changeHabit = (id, change) => habits.map((habit) => (habit.id === id ? { ...habit, ...change(habit) } : habit));
const editedDays = () => habits.find(({ id }) => id === editingId).days;
const Button = (label, className, onClick, props) => h("button", { type: "button", className, onClick, ...props }, label);
const closeDialog = (e) => e.target.closest("dialog").close();

function toDate(day, offset = 0) {
	const [y, m, d] = day.split("-").map(Number);
	return new Date(y, m - 1, d + offset, 12); // midday: clear of daylight-saving changes
}

/* ---------- State ---------- */
function load() {
	try {
		const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
		return Array.isArray(saved) ? saved : [];
	} catch {
		return [];
	}
}

function save() {
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(habits));
	} catch {
		showToast("Couldn't save in this browser", true);
	}
}

function setHabits(next) {
	habits = next;
	render();
	save();
}

function startEditing(id) {
	editingId = id;
	render();
	const input = findByKey(`${id}:name`);
	input.focus();
	input.select(); // ready to type over
}

function stopEditing() {
	editingId = null;
	drag = null;
	render();
}

const newHabit = (name, days = [], colour = DEFAULT_COLOUR) => ({
	id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
	name,
	colour,
	days,
});


// The colour on the fewest cards; ties go to the first in COLOURS
function nextColour() {
	const uses = (key) => habits.filter(({ colour = DEFAULT_COLOUR }) => colour === key).length;
	return Object.keys(COLOURS).reduce((best, key) => (uses(key) < uses(best) ? key : best));
}

function addHabit() {
	const habit = newHabit(DEFAULT_NAME, [], nextColour());
	setHabits([...habits, habit]);
	startEditing(habit.id);
}

function renameHabit(id, name) {
	habits = changeHabit(id, () => ({ name: name.trim() || DEFAULT_NAME }));
	save(); // no redraw, so typing isn't interrupted
}

function toggleDay(id, day) {
	if (!canEdit(day)) return;
	setHabits(changeHabit(id, ({ days }) => ({ days: days.includes(day) ? days.filter((d) => d !== day) : [...days, day] })));
}

/* ---------- Components: data in, elements out ---------- */
// Same shape as React.createElement(tag, props, ...children)
function h(tag, props, ...children) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props || {})) {
		if (key.startsWith("on")) node.addEventListener(key.slice(2).toLowerCase(), value);
		else if (key === "style") Object.entries(value).forEach(([name, v]) => node.style.setProperty(name, v));
		else if (key in node) node[key] = value;
		else node.setAttribute(key, value);
	}
	node.append(...children.flat());
	return node;
}


function App() {
	return [
		h("section", { className: "buttons toolbar",
			onDblClick: (e) => { openExportDialog() },
		 },
		// Button("Add", "purple", addHabit),
		// Button("Export", "", openExportDialog, { disabled: !habits.length })
		),
		habits.length
			? h("section", { className: "habits" }, habits.map(HabitCard))
			: h("section", { className: "empty" }, Button("Add", "purple", addHabit)),
	];
}

function HabitCard(habit) {
	const { id, name, days, colour } = habit;
	const done = new Set(days);
	const editing = id === editingId;
	return h("article", {
		className: editing ? "habit editing" : "habit",
		style: { "--colour": COLOURS[colour] || COLOURS[DEFAULT_COLOUR] },
		onDblClick: (e) => {
			// Not on the name (it opens editing) or today's square (each click already toggles it)
			if (!editing && !e.target.closest("h2, button")) addHabit();
		},
	},
		h("header", { className: "habit-head" },
			editing ? [NameInput(habit), Button("Delete", "danger", () => openDeleteDialog(id))] : HabitName(habit)
		),
		editing ? Swatches(habit) : [],
		ActivityGraph(habit, done, editing),
		h("p", { className: "stats" }, `Total ${done.size}`)
	);
}

function HabitName({ id, name }) {
	return h("h2", {
		title: "Double-click to edit",
		tabIndex: 0,
		onDblClick: () => startEditing(id),
		onKeyDown: (e) => {
			if (e.key !== "Enter") return;
			e.preventDefault();
			startEditing(id);
		},
	}, name);
}

function NameInput({ id, name }) {
	return h("input", {
		value: name,
		maxLength: 60,
		autocomplete: "off",
		"aria-label": "Habit name",
		"data-key": `${id}:name`,
		onInput: (e) => renameHabit(id, e.target.value),
		onKeyDown: (e) => {
			if (e.key === "Enter" && !e.isComposing) stopEditing();
		},
	});
}

function Swatches({ id, colour }) {
	const current = Object.hasOwn(COLOURS, colour) ? colour : DEFAULT_COLOUR;
	return h("div", { className: "swatches", role: "group", "aria-label": "Colour" },
		Object.entries(COLOURS).map(([key, value]) =>
			Button("", "swatch", () => setHabits(changeHabit(id, () => ({ colour: key }))), {
				style: { "--tone": value },
				title: key,
				"aria-label": key,
				"aria-pressed": String(key === current),
				"data-key": `${id}:colour-${key}`,
			})
		)
	);
}

function ActivityGraph(habit, done, editing) {
	const now = today();
	const start = addDays(now, -((toDate(now).getDay() + 6) % 7) - (WEEKS - 1) * 7);
	const weeks = Array.from({ length: WEEKS }, (_, week) => {
		const first = toDate(start, week * 7);
		const newMonth = week > 0 && first.getMonth() !== toDate(start, week * 7 - 7).getMonth();
		return [
			h("span", { className: "month" }, newMonth ? monthFormat.format(first) : ""),
			Array.from({ length: 7 }, (_, i) => Day(habit, addDays(start, week * 7 + i), done, now, editing)),
		].flat();
	});
	return h("div", { className: "graph", "data-key": `${habit.id}:graph` },
		h("div", { className: "graph-grid" },
			h("span", { className: "weekday" }),
			WEEKDAY_LABELS.map((label) => h("span", { className: "weekday" }, label)),
			weeks.flat()
		)
	);
}

function Day(habit, day, done, now, editing) {
	const isDone = done.has(day);
	const label = `${dayFormat.format(toDate(day))}`;
	const className = `day${isDone ? " done" : ""}${day === now ? " today" : ""}${canEdit(day) ? "" : " future"}`;
	if (!editing && day !== now) return h("span", { className, title: label, "data-day": day }); // only today can be tapped outside edit mode
	return h("button", {
		type: "button",
		className,
		title: label,
		"aria-label": label,
		"aria-pressed": String(isDone),
		"data-key": `${habit.id}:${day}`,
		"data-day": day,
		disabled: !canEdit(day),
		tabIndex: day === now ? 0 : -1, // Tab stops once per graph; the arrow keys move between days
		onClick: () => toggleDay(habit.id, day),
		onKeyDown: (e) => {
			if (!ARROW_DAYS[e.key]) return;
			e.preventDefault();
			findByKey(`${habit.id}:${addDays(day, ARROW_DAYS[e.key])}`)?.focus();
		},
	});
}

/* ---------- Touch: hold a day to see its date, slide to see others ---------- */
const squareAt = (x, y) => document.elementFromPoint(x, y)?.closest("[data-day]");

function showDate(x, y) {
	const square = squareAt(x, y);
	if (!square) return; // between squares: keep the last date
	dateTip.textContent = dayFormat.format(toDate(square.dataset.day));
	dateTip.togglePopover(true);
	const { left, top, bottom, width } = square.getBoundingClientRect();
	const { offsetWidth, offsetHeight } = dateTip;
	const maxLeft = document.documentElement.clientWidth - offsetWidth - 8;
	const above = top - offsetHeight - 12; // clear of the finger
	dateTip.style.left = `${Math.max(8, Math.min(left + width / 2 - offsetWidth / 2, maxLeft))}px`;
	dateTip.style.top = `${above < 8 ? bottom + 12 : above}px`;
}

/* ---------- Drag to fill (edit mode): mouse or pen drags, touch holds and then drags ---------- */

function dayAt(x, y) {
	const day = squareAt(x, y)?.closest(".editing [data-day]")?.dataset.day;
	return day && canEdit(day) ? day : null;
}


// Starting on an empty day fills; starting on a done day clears
function startDrag(x, y) {
	const start = dayAt(x, y);
	drag = start ? { start, fill: !editedDays().includes(start), x, y, painted: false } : null;
}

function moveDrag(x, y) {
	if (!drag) return;
	const crossed = new Set([drag.start]);
	const [dx, dy] = [x - drag.x, y - drag.y];
	const steps = Math.ceil(Math.hypot(dx, dy) / 6); // check along the way, so fast drags don't skip days
	for (let i = 1; i <= steps; i++) {
		const day = dayAt(drag.x + (dx * i) / steps, drag.y + (dy * i) / steps);
		if (day) crossed.add(day);
	}
	Object.assign(drag, { x, y });
	if (drag.painted || crossed.size > 1) paint(crossed); // still on the first square: a plain click
}

function paint(crossed) {
	drag.painted = true;
	const days = editedDays();
	if ([...crossed].every((day) => days.includes(day) === drag.fill)) return; // nothing new
	const others = days.filter((day) => !crossed.has(day));
	setHabits(changeHabit(editingId, () => ({ days: drag.fill ? [...others, ...crossed] : others })));
}

// A quick tap is a click and a swipe scrolls the graph; only a hold shows the date and starts filling.
// The listeners go on the touched square because it keeps getting this touch even after a redraw replaces it.
function startTouch(e) {
	const { clientX: x, clientY: y } = e.touches[0];
	if (e.touches.length > 1 || !squareAt(x, y)) return;
	const listeners = new AbortController();
	const { signal } = listeners;
	let held = false;

	const timer = setTimeout(() => {
		held = true;
		startDrag(x, y); // does nothing outside edit mode
		if (drag) paint(new Set([drag.start])); // shows that filling has started
		showDate(x, y);
	}, HOLD_MS);

	const stop = () => {
		clearTimeout(timer);
		listeners.abort();
		dateTip.hidePopover();
	};

	e.target.addEventListener("touchmove", (move) => {
		const touch = move.touches[0];
		if (held) {
			move.preventDefault(); // fill or show dates instead of scrolling
			moveDrag(touch.clientX, touch.clientY);
			showDate(touch.clientX, touch.clientY);
		} else if (Math.hypot(touch.clientX - x, touch.clientY - y) > HOLD_SLOP) stop(); // a swipe
	}, { passive: false, signal });
	e.target.addEventListener("touchend", (end) => {
		if (held) end.preventDefault(); // no click after a hold
		stop();
	}, { signal });
	e.target.addEventListener("touchcancel", stop, { signal });
}

/* ---------- Rendering ---------- */
const findByKey = (key) => app.querySelector(`[data-key="${CSS.escape(key)}"]`);

// Redraws everything from state, keeping keyboard focus and each graph's scroll position
function render() {
	const focusKey = app.contains(document.activeElement) && document.activeElement.dataset.key;
	const scroll = new Map([...app.querySelectorAll(".graph")].map((graph) => [graph.dataset.key, graph.scrollLeft]));
	app.replaceChildren(...App());
	app.querySelectorAll(".graph").forEach((graph) => {
		graph.scrollLeft = scroll.get(graph.dataset.key) ?? graph.scrollWidth; // new graphs start at today
	});
	if (focusKey) findByKey(focusKey)?.focus({ preventScroll: true });
}

function showToast(message, isError = false) {
	toast.textContent = message;
	toast.classList.toggle("error", isError);
	toast.hidePopover();
	toast.showPopover(); // reopened so it sits above any open dialog
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => toast.hidePopover(), TOAST_MS);
}

/* ---------- Dialogs ---------- */
function openDialog(title, onSubmit, ...children) {
	const dialog = h("dialog", { "aria-label": title, onClose: () => dialog.remove() },
		h("form", { method: "dialog", onSubmit }, h("h3", null, title), ...children)
	);
	dialogs.append(dialog);
	dialog.showModal();
}

function openDeleteDialog(id) {
	const { name } = habits.find((habit) => habit.id === id);
	openDialog("Delete habit", () => setHabits(habits.filter((habit) => habit.id !== id)),
		h("p", null, `Delete "${name}" and all its days?`),
		h("div", { className: "buttons" },
			Button("Cancel", "", closeDialog),
			h("button", { className: "danger" }, "Delete")
		)
	);
}

async function openExportDialog() {
	let link;
	try {
		link = `${location.href.split("#")[0]}#share=${await pack(habits)}`;
	} catch {
		return showToast("This browser can't make export links", true);
	}
	const text = h("textarea", { value: link, readOnly: true, "aria-label": "Export link" });

	const copy = async () => {
		text.select();
		let copied = true;
		try {
			await navigator.clipboard.writeText(link);
		} catch {
			copied = document.execCommand("copy"); // no Clipboard API on plain http
		}
		showToast(copied ? "Link copied" : "Couldn't copy. Press Ctrl+C", !copied);
	};

	openDialog("Export", () => {},
		h("p", null, "Opening this link adds these habit cards, with their completed days, to whatever is already there."),
		text,
		h("div", { className: "buttons" },
			Button("Close", "", closeDialog),
			Button("Copy", "purple", copy)
		)
	);
	text.select();
}

/* ---------- Export links: [[name, first day, "1011…", colour], …] as JSON, compressed, base64url ---------- */
const pipe = (data, transform) => new Response(new Blob([data]).stream().pipeThrough(transform));

async function pack(list) {
	const rows = list.map(({ name, days, colour }) => {
		const done = new Set(days);
		const [first, last] = [[...days].sort()[0], [...days].sort().at(-1)];
		let marks = "";
		for (let day = first; day && day <= last; day = addDays(day, 1)) marks += done.has(day) ? "1" : "0";
		return [name, first || "", marks, colour || DEFAULT_COLOUR];
	});
	const bytes = new Uint8Array(await pipe(JSON.stringify(rows), new CompressionStream("deflate-raw")).arrayBuffer());
	const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
	return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function unpack(code) {
	const binary = atob(code.replaceAll("-", "+").replaceAll("_", "/"));
	const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
	const rows = await pipe(bytes, new DecompressionStream("deflate-raw")).json();
	return rows.map(([name, first, marks, colour]) => {
		const valid = typeof name === "string" && name && /^(\d{4}-\d\d-\d\d)?$/.test(first) && /^[01]*$/.test(marks);
		if (!valid) throw new Error("Not a habit link");
		const days = [...marks].flatMap((mark, i) => (mark === "1" ? [addDays(first, i)] : []));
		return newHabit(name, days, Object.hasOwn(COLOURS, colour) ? colour : DEFAULT_COLOUR);
	});
}

async function openSharedLink() {
	const code = location.hash.match(/^#share=(.+)/)?.[1];
	if (!code) return;
	history.replaceState(null, "", location.href.split("#")[0]); // so a refresh doesn't add them again
	try {
		const shared = await unpack(code);
		setHabits([...habits, ...shared]);
		showToast(`Added ${shared.length} habit${shared.length === 1 ? "" : "s"}`);
	} catch {
		showToast("That link is broken or incomplete", true);
	}
}

render();
openSharedLink();

// Escape or a click outside the card ends editing. Names are left out so double-clicking another card works,
// and the click is caught early (true) so Add can still start editing its new card.
document.addEventListener("click", (e) => {
	if (drag?.painted && e.detail) return e.stopPropagation(); // the end of a drag, not a click
	if (editingId && !e.target.closest(".editing, dialog, h2")) stopEditing();
}, true);

document.addEventListener("pointerdown", (e) => {
	drag = null;
	if (e.button === 0 && e.pointerType !== "touch") startDrag(e.clientX, e.clientY);
});

document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
document.addEventListener("pointermove", (e) => { if (e.buttons & 1 && e.pointerType !== "touch") moveDrag(e.clientX, e.clientY); });
document.addEventListener("touchstart", startTouch, { passive: true });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && editingId && !e.target.closest("dialog")) stopEditing(); });

window.addEventListener("hashchange", openSharedLink); // a link pasted into a tab that's already open

window.addEventListener("storage", (e) => {
	if (e.key !== STORAGE_KEY) return;
	habits = load(); // changed in another tab
	render();
});
