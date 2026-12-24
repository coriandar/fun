// Compare: paste text in both boxes and the lines that differ are highlighted.
// SQL, C#, TypeScript and JSON also get syntax colours; the language is worked out from the text
(() => {
	const { detectLanguage, findTokens, painter, LineNumbers } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const STORAGE_KEY = "compare"; // each workspace adds its number, e.g. compare-1
	const MAX_CELLS = 4_000_000; // changed lines on the left × on the right; above this, matching is rougher so typing doesn't lag
	const MAP_ROW = 3; // minimap: the tallest a line can be, in pixels; long text is squeezed to fit
	const MAP_CHAR = 0.8; // minimap: width of a character, in pixels
	const TAB_WIDTH = 4; // same as --tab-size for .compare in styles.css

	/* ---------- Options: menu.js shows these as buttons after 1 to 9 ---------- */
	// An on/off choice that's remembered after the tab is closed
	function Option(label, key, isOnAtFirst, titles, onChange = () => {}) {
		let on = isOnAtFirst;
		try {
			on = (localStorage.getItem(key) ?? String(isOnAtFirst)) === "true";
		} catch {
			// Storage is blocked: use the default
		}
		onChange(on);
		return {
			label,
			isOn: () => on,
			isChanged: () => on !== isOnAtFirst,
			title: () => (on ? titles.on : titles.off),
			toggle() {
				on = !on;
				onChange(on);
				try {
					localStorage.setItem(key, on);
				} catch {
					// Storage is full or blocked: it just won't be remembered
				}
			},
		};
	}

	const scrollTogether = Option("SCR", "compare-scroll", true, {
		on: "Both boxes scroll together",
		off: "Each box scrolls on its own",
	});
	const showMap = Option("MAP", "compare-map", false, {
		on: "Minimap shown",
		off: "Minimap hidden",
	}, (on) => document.documentElement.classList.toggle("show-map", on)); // styles.css hides the minimaps without it

	/* ---------- Saved text, for this tab only: { left, right } per workspace ---------- */
	const filled = new Map(); // workspace number → whether it has text; right even when the text is too big to store
	const storageKey = (number) => `${STORAGE_KEY}-${number}`;
	const hasText = (saved) => Boolean(saved && (saved.left.trim() || saved.right.trim()));
	const hasContent = (number) => filled.get(number) ?? hasText(load(number));

	function load(number) {
		try {
			return JSON.parse(sessionStorage.getItem(storageKey(number)));
		} catch {
			return null;
		}
	}

	function store(number, text) {
		filled.set(number, hasText(text));
		try {
			sessionStorage.removeItem(storageKey(number)); // if the new text is too big to store, don't bring back older text
			sessionStorage.setItem(storageKey(number), JSON.stringify(text));
		} catch {
			// Too big or storage is blocked: everything still works, it just won't survive a refresh
		}
	}

	/* ---------- Logic ---------- */
	// Takes two arrays of lines. Returns the lines that differ on each side as Maps of line number → [from, to],
	// the part of the line that changed (null when the whole line is new), and how many places differ.
	// partners.left[n] is the line on the right that goes with line n on the left, if there is one, and the reverse
	function compareLines(left, right) {
		const result = { left: new Map(), right: new Map(), count: 0, partners: { left: [], right: [] } };
		const pair = (i, j) => {
			result.partners.left[i] = j;
			result.partners.right[j] = i;
		};

		// Skip what's the same at the start and end, which is usually most of it
		let start = 0;
		while (start < left.length && start < right.length && left[start] === right[start]) start++;
		let leftEnd = left.length;
		let rightEnd = right.length;
		while (leftEnd > start && rightEnd > start && left[leftEnd - 1] === right[rightEnd - 1]) {
			leftEnd--;
			rightEnd--;
		}

		for (let i = 0; i < start; i++) pair(i, i);
		for (let i = 0; leftEnd + i < left.length; i++) pair(leftEnd + i, rightEnd + i);

		const matches = matchTable(left.slice(start, leftEnd), right.slice(start, rightEnd));
		let removed = [];
		let added = [];

		// Ends a run of differing lines, pairing them up in order to find what changed inside each
		function endRun() {
			if (removed.length || added.length) result.count++;
			removed.forEach((line, i) => result.left.set(line, i < added.length ? changedPart(left[line], right[added[i]]) : null));
			added.forEach((line, i) => result.right.set(line, i < removed.length ? changedPart(right[line], left[removed[i]]) : null));
			removed.slice(0, added.length).forEach((line, i) => pair(line, added[i]));
			removed = [];
			added = [];
		}

		let i = start;
		let j = start;
		while (i < leftEnd || j < rightEnd) {
			if (i < leftEnd && j < rightEnd && left[i] === right[j]) {
				endRun();
				pair(i, j);
				i++;
				j++;
			} else if (j >= rightEnd || (i < leftEnd && matches(i + 1 - start, j - start) >= matches(i - start, j + 1 - start))) {
				removed.push(i++);
			} else {
				added.push(j++);
			}
		}
		endRun();
		return result;
	}

	// Returns matches(i, j): the most lines that can match, in order, from line i on the left and j on the right onwards
	function matchTable(left, right) {
		if (left.length * right.length > MAX_CELLS) return () => 0;
		const width = right.length + 1;
		const table = new Uint16Array((left.length + 1) * width);
		for (let i = left.length - 1; i >= 0; i--) {
			for (let j = right.length - 1; j >= 0; j--) {
				table[i * width + j] = left[i] === right[j]
					? table[(i + 1) * width + j + 1] + 1
					: Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
			}
		}
		return (i, j) => table[i * width + j];
	}

	// The [from, to] of line that's left after removing what it shares with other at the start and end
	function changedPart(line, other) {
		const shortest = Math.min(line.length, other.length);
		let from = 0;
		while (from < shortest && line[from] === other[from]) from++;
		let same = 0;
		while (same < shortest - from && line[line.length - 1 - same] === other[other.length - 1 - same]) same++;
		return [from, line.length - same];
	}

	/* ---------- Components: data in, elements out ---------- */
	// Same shape as React.createElement(tag, props, ...children)
	function h(tag, props, ...children) {
		const node = document.createElement(tag);
		for (const [key, value] of Object.entries(props || {})) {
			if (key.startsWith("on")) node.addEventListener(key.slice(2).toLowerCase(), value);
			else if (key in node) node[key] = value;
			else node.setAttribute(key, value);
		}
		node.append(...children.flat());
		return node;
	}

	function editKeys(e) {
		insertTab(e);
		selectLineToCut(e);
	}

	// Ctrl+X with nothing selected cuts the whole line: this selects it, then the browser does the cutting
	function selectLineToCut(e) {
		if (e.key.toLowerCase() !== "x" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
		const { value, selectionStart, selectionEnd } = e.target;
		if (selectionStart !== selectionEnd) return;
		const start = value.slice(0, selectionStart).lastIndexOf("\n") + 1;
		const lineBreak = value.indexOf("\n", selectionStart);
		e.target.setSelectionRange(start, lineBreak < 0 ? value.length : lineBreak + 1);
	}

	// Tab types a tab instead of leaving the box; Shift+Tab still leaves it
	function insertTab(e) {
		if (e.key !== "Tab" || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
		e.preventDefault();
		document.execCommand("insertText", false, "\t"); // counts as typing, so undo and the input event still work
	}

	// All the lines as blocks, with the differing ones coloured. Each block ends in a line break so empty lines keep their height
	function DiffLines({ text, lines, tokens, differing }, className) {
		const paint = painter(text, tokens);
		const result = document.createDocumentFragment();
		let position = 0; // where the next line starts in the text
		const starts = lines.map((line) => {
			const start = position;
			position += line.length + 1;
			return start;
		});
		const endOf = (index) => starts[index] + lines[index].length;

		let sameFrom = 0; // first unchanged line not added yet
		const addSame = (end) => {
			if (end > sameFrom) result.append(h("div", null, paint(starts[sameFrom], endOf(end - 1)), "\n"));
		};
		for (const [index, part] of differing) {
			addSame(index);
			const [start, end] = [starts[index], endOf(index)];
			const [from, to] = part ? part.map((offset) => start + offset) : [start, start];
			result.append(h("div", { className },
				paint(start, from),
				part ? h("mark", null, paint(from, to)) : "",
				paint(to, end),
				"\n"
			));
			sameFrom = index + 1;
		}
		addSame(lines.length);
		return result;
	}

	// A small picture of the whole text next to its box. Click or drag on it to scroll
	function Minimap(textarea, className) {
		const canvas = h("canvas");
		const view = h("div", { className: "minimap-view" }); // the part of the text that's on screen
		const element = h("div", { className: "minimap", "aria-hidden": "true", onPointerDown: startDrag, onPointerMove: drag }, canvas, view);
		let mapHeight = 0; // of the lines drawn, which can be less than the space there is

		function draw({ text, lines, tokens, differing }) {
			const { clientWidth: width, clientHeight: height } = element;
			if (!height) return; // hidden
			const scale = window.devicePixelRatio;
			canvas.width = width * scale;
			canvas.height = height * scale;
			const context = canvas.getContext("2d");
			context.scale(scale, scale);
			const styles = getComputedStyle(element);
			const colour = (name) => styles.getPropertyValue(name);
			const colours = {};

			const row = Math.min(MAP_ROW, height / lines.length);
			const bar = Math.max(row * 0.7, 0.5); // leaves a gap between lines
			mapHeight = row * lines.length;
			const isDifferent = new Set(differing.keys());
			let next = 0; // the first token that isn't finished
			let start = 0; // where the line starts in the text

			lines.forEach((line, index) => {
				const y = index * row;
				const end = start + line.length;
				const tabs = line.match(/^\t*/)[0].length;
				const x = (offset) => (offset + Math.min(offset, tabs) * (TAB_WIDTH - 1)) * MAP_CHAR;
				const fill = (from, to, height) => context.fillRect(x(from), y, x(to) - x(from), height);

				if (isDifferent.has(index)) {
					context.globalAlpha = 0.5;
					context.fillStyle = colour(`--${className}`);
					context.fillRect(0, y, width, Math.max(row, 1.5)); // always tall enough to see
				}
				context.globalAlpha = 0.35;
				context.fillStyle = colour("--fg");
				for (const { 0: word, index: from } of line.matchAll(/\S+/g)) {
					if (x(from) > width) break;
					fill(from, from + word.length, bar);
				}
				context.globalAlpha = 0.8;
				while (next < tokens.length && tokens[next].from < end) {
					const { from, to, kind } = tokens[next];
					context.fillStyle = colours[kind] ??= colour(`--syntax-${kind}`);
					fill(Math.max(from, start) - start, Math.min(to, end) - start, bar);
					if (to > end) break; // carries on to the next line
					next++;
				}
				start = end + 1;
			});
			followScroll();
		}

		function followScroll() {
			const { scrollTop, scrollHeight, clientHeight } = textarea;
			if (!scrollHeight) return; // hidden
			view.style.top = `${(scrollTop / scrollHeight) * mapHeight}px`;
			view.style.height = `${(clientHeight / scrollHeight) * mapHeight}px`;
		}

		function scrollTo(e) {
			const y = e.clientY - element.getBoundingClientRect().top;
			textarea.scrollTop = (y / mapHeight) * textarea.scrollHeight - textarea.clientHeight / 2; // centred on the pointer
		}

		function startDrag(e) {
			if (e.button !== 0 || !mapHeight) return;
			element.setPointerCapture(e.pointerId); // keeps going when the pointer leaves the minimap
			scrollTo(e);
		}

		function drag(e) {
			if (element.hasPointerCapture(e.pointerId)) scrollTo(e);
		}

		return { element, draw, followScroll };
	}

	// An editable box. show() draws its text behind it, because a textarea can't colour its own
	function CompareBox(label, className, onInput, onScroll, onLineChange) {
		const textarea = h("textarea", { placeholder: label, "aria-label": label, spellcheck: false, wrap: "off", onInput, onKeyDown: editKeys, onScroll: scrolled, onClick: onLineChange, onKeyUp: onLineChange });
		const colours = h("div", { className: "diff" });
		const lineMark = h("div", { className: "line-mark", hidden: true });
		const lineNumbers = LineNumbers();
		const minimap = Minimap(textarea, className);
		let content = { text: "", lines: [""], tokens: [], differing: new Map() };
		let markedLine = null; // index of the highlighted line
		let lastScroll = { scrollLeft: 0, scrollTop: 0 };
		let movedByCode = false; // the next scroll event comes from scrollLike, not the user

		function followScroll() {
			colours.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
			lineNumbers.setScroll(textarea.scrollTop);
			minimap.followScroll();
		}

		function scrolled() {
			followScroll();
			const { scrollLeft, scrollTop } = textarea;
			const moved = {}; // only the direction that changed, so scrolling down doesn't undo the other box's side scroll
			if (scrollLeft !== lastScroll.scrollLeft) moved.scrollLeft = scrollLeft;
			if (scrollTop !== lastScroll.scrollTop) moved.scrollTop = scrollTop;
			lastScroll = { scrollLeft, scrollTop };
			if (!movedByCode) onScroll(moved);
			movedByCode = false;
		}

		// Scrolls to the same place as the other box, or as near as this text allows
		function scrollLike(moved) {
			const before = [textarea.scrollLeft, textarea.scrollTop];
			Object.assign(textarea, moved);
			if (textarea.scrollLeft !== before[0] || textarea.scrollTop !== before[1]) movedByCode = true;
		}

		// Keeps the same text at the top after the text size changes
		function zoomed(ratio) {
			textarea.scrollTop *= ratio;
			textarea.scrollLeft *= ratio;
			followScroll();
			placeLineMark();
		}

		const cursorLine = () => textarea.value.slice(0, textarea.selectionStart).split("\n").length - 1;

		// Highlights a line, or none for null
		function markLine(index) {
			markedLine = index;
			placeLineMark();
		}

		function placeLineMark() {
			lineMark.hidden = markedLine === null || markedLine >= content.lines.length;
			if (lineMark.hidden) return;
			const height = colours.getBoundingClientRect().height / content.lines.length; // measured, as 1.5 × the text size gets rounded
			lineMark.style.top = `${markedLine * height}px`;
			lineMark.style.height = `${height}px`;
		}

		function show(lines, differing, language) {
			const text = textarea.value;
			content = { text, lines, tokens: findTokens(text, language), differing };
			colours.replaceChildren(DiffLines(content, className), lineMark);
			lineNumbers.setCount(lines.length);
			placeLineMark();
			minimap.draw(content);
			followScroll();
		}

		// Also runs when the box is shown again, as hidden boxes can lose their scroll, and when MAP is switched on
		new ResizeObserver(() => {
			minimap.draw(content);
			followScroll();
			placeLineMark();
		}).observe(textarea);

		return {
			textarea,
			show,
			scrollLike,
			zoomed,
			cursorLine,
			markLine,
			element: h("div", { className: "text-box" },
				lineNumbers.element,
				h("div", { className: "code" }, h("pre", { "aria-hidden": "true" }, colours), textarea),
				minimap.element
			),
		};
	}

	// One workspace: two boxes with their own saved text
	function Compare(number) {
		const left = CompareBox("Original", "removed", update, (moved) => { if (scrollTogether.isOn()) right.scrollLike(moved); }, () => markLines("left"));
		const right = CompareBox("Changed", "added", update, (moved) => { if (scrollTogether.isOn()) left.scrollLike(moved); }, () => markLines("right"));
		const status = h("p", { className: "status", role: "status" });
		let partners = null; // which lines go together, once both boxes have text
		let lastSide = null; // "left" or "right", whichever was clicked or typed in last

		// Highlights the line the cursor is on and the one that goes with it in the other box
		function markLines(side) {
			if (!side) return;
			lastSide = side;
			const [box, other] = side === "left" ? [left, right] : [right, left];
			const line = box.cursorLine();
			box.markLine(line);
			other.markLine(partners?.[side][line] ?? null);
		}

		function update() {
			const text = { left: left.textarea.value, right: right.textarea.value };
			const lines = { left: text.left.split("\n"), right: text.right.split("\n") };
			const ready = text.left && text.right; // nothing to compare until both have text
			const differing = ready ? compareLines(lines.left, lines.right) : { left: new Map(), right: new Map() };
			partners = differing.partners ?? null;
			// From both boxes, so they always get the same colours
			const language = detectLanguage(`${text.left}\n${text.right}`);
			left.show(lines.left, differing.left, language);
			right.show(lines.right, differing.right, language);
			if (!ready) status.textContent = "";
			else if (!differing.count) status.textContent = "No differences";
			else status.textContent = `${differing.count} difference${differing.count === 1 ? "" : "s"}`;
			if (ready && language) status.textContent += ` (${language.name})`;
			markLines(lastSide);
			store(number, text);
		}

		onZoom((ratio) => {
			left.zoomed(ratio);
			right.zoomed(ratio);
		});

		const saved = load(number);
		if (saved) {
			left.textarea.value = saved.left;
			right.textarea.value = saved.right;
			update();
		}
		return h("section", { className: "tool compare" },
			h("div", { className: "panes" }, left.element, right.element),
			h("footer", { className: "tool-foot" }, status, ZoomControl())
		);
	}

	(window.devTools ??= []).push({ id: "compare", name: "Compare", render: Compare, hasContent, options: [scrollTogether, showMap] });
})();
