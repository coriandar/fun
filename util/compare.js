// Compare: paste text in both boxes and the lines that differ are highlighted.
// SQL, C#, TypeScript, JSON and Markdown also get syntax colours; the language is worked out from the text
(() => {
	const { h, TextBox, SavedText, Option, addTool } = window.app;
	const { detectLanguage, findTokens, painter, CodeBox } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const { onTheme } = window.theme;
	const { onWrap } = window.settings;
	const MAX_CELLS = 4_000_000; // changed lines on the left × on the right; above this, matching is rougher so typing doesn't lag
	const MAP_ROW = 3; // minimap: the tallest a line can be, in pixels; long text is squeezed to fit
	const MAP_CHAR = 0.8; // minimap: width of a character, in pixels
	const TAB_WIDTH = 4; // same as --tab-size for .compare in style.css

	const { load, store, hasContent } = SavedText("compare", ["left", "right"]);

	/* ---------- Options ---------- */
	const scrollOption = Option({
		label: "SCR",
		key: "compare-scroll",
		values: ["true", "false"],
		titles: ["Both boxes scroll together", "Each box scrolls on its own"],
	});
	const scrollsTogether = () => !scrollOption.isChanged();

	const mapOption = Option({
		label: "MAP",
		key: "compare-map",
		values: ["false", "true"],
		titles: ["Minimap hidden", "Minimap shown"],
		onChange: (isShown) => document.documentElement.classList.toggle("show-map", isShown), // style.css hides the minimaps without it
	});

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
	// Each line as a block, with the differing ones coloured. They end in a line break so empty lines keep their height
	function DiffLines({ text, lines, tokens, differing }, className) {
		const paint = painter(text, tokens);
		const result = document.createDocumentFragment();
		let start = 0; // where the line starts in the text
		lines.forEach((line, index) => {
			const end = start + line.length;
			if (differing.has(index)) {
				const [from, to] = (differing.get(index) ?? [0, 0]).map((offset) => start + offset);
				result.append(h("div", { className },
					paint(start, from),
					from < to ? h("mark", null, paint(from, to)) : "",
					paint(to, end),
					"\n"
				));
			} else {
				result.append(h("div", null, paint(start, end), "\n"));
			}
			start = end + 1;
		});
		return result;
	}

	// A small picture of the whole text next to its box. Click or drag on it to scroll
	function Minimap(textarea, codeBox, className) {
		const canvas = h("canvas");
		const view = h("div", { className: "minimap-view" }); // the part of the text that's on screen
		const element = h("div", { className: "minimap", "aria-hidden": "true", onPointerDown: startDrag, onPointerMove: drag }, canvas, view);
		let row = 0; // height of a line; together they can take less than the space there is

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

			row = Math.min(MAP_ROW, height / lines.length);
			const bar = Math.max(row * 0.7, 0.5); // leaves a gap between lines
			let next = 0; // the first token that isn't finished
			let start = 0; // where the line starts in the text

			lines.forEach((line, index) => {
				const y = index * row;
				const end = start + line.length;
				const tabs = line.match(/^\t*/)[0].length;
				const x = (offset) => (offset + Math.min(offset, tabs) * (TAB_WIDTH - 1)) * MAP_CHAR;
				const fill = (from, to, height) => context.fillRect(x(from), y, x(to) - x(from), height);

				if (differing.has(index)) {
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
			const { scrollTop, clientHeight } = textarea;
			if (!element.clientHeight) return; // hidden
			const [first, last] = [codeBox.lineAt(scrollTop), codeBox.lineAt(scrollTop + clientHeight)];
			view.style.top = `${first * row}px`;
			view.style.height = `${(last - first) * row}px`;
		}

		function scrollTo(e) {
			const y = e.clientY - element.getBoundingClientRect().top;
			textarea.scrollTop = codeBox.placeAt(Math.max(0, y / row)) - textarea.clientHeight / 2; // centred on the pointer
		}

		function startDrag(e) {
			if (e.button !== 0 || !row) return;
			element.setPointerCapture(e.pointerId); // keeps going when the pointer leaves the minimap
			scrollTo(e);
		}

		function drag(e) {
			if (element.hasPointerCapture(e.pointerId)) scrollTo(e);
		}

		return { element, draw, followScroll };
	}

	// An editable box. show() draws its text in colour
	function CompareBox(label, className, onInput, onScroll, onLineChange) {
		const textarea = TextBox(label, { spellcheck: false, onInput, onScroll: scrolled, onClick: onLineChange, onKeyUp: onLineChange });
		const colours = h("div", { className: "diff" });
		const lineMark = h("div", { className: "line-mark", hidden: true });
		const codeBox = CodeBox(textarea, colours);
		const minimap = Minimap(textarea, codeBox, className);
		codeBox.element.append(minimap.element);
		let content = { text: "", lines: [""], tokens: [], differing: new Map() };
		let markedLine = null; // index of the highlighted line
		let lastScroll = { scrollLeft: 0, scrollTop: 0 };
		let movedByCode = false; // the next scroll event comes from scrollLike, not the user

		function followScroll() {
			codeBox.followScroll();
			minimap.followScroll();
		}

		function scrolled() {
			followScroll();
			const { scrollLeft, scrollTop } = textarea;
			const moved = {}; // only the direction that changed, so scrolling down doesn't undo the other box's side scroll
			if (scrollLeft !== lastScroll.scrollLeft) moved.scrollLeft = scrollLeft;
			if (scrollTop !== lastScroll.scrollTop) moved.topLine = codeBox.lineAt(scrollTop);
			lastScroll = { scrollLeft, scrollTop };
			if (!movedByCode) onScroll(moved);
			movedByCode = false;
		}

		// Scrolls to the same line as the other box, or as near as this text allows
		function scrollLike({ scrollLeft, topLine }) {
			const before = [textarea.scrollLeft, textarea.scrollTop];
			if (scrollLeft !== undefined) textarea.scrollLeft = scrollLeft;
			if (topLine !== undefined) textarea.scrollTop = codeBox.placeAt(topLine);
			if (textarea.scrollLeft !== before[0] || textarea.scrollTop !== before[1]) movedByCode = true;
		}

		// Keeps the same text at the top after the text size or word wrap changes
		function reshaped(ratio = 1) {
			textarea.scrollLeft *= ratio;
			codeBox.keepPlace();
			lastScroll = { scrollLeft: textarea.scrollLeft, scrollTop: textarea.scrollTop }; // the user didn't scroll, so the other box shouldn't follow
			minimap.followScroll();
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
			const { top, height } = codeBox.placeOfLine(markedLine);
			lineMark.style.top = `${top}px`;
			lineMark.style.height = `${height}px`;
		}

		function show(lines, differing, language) {
			const text = textarea.value;
			content = { text, lines, tokens: findTokens(text, language), differing };
			colours.replaceChildren(DiffLines(content, className), lineMark);
			codeBox.setLineCount(lines.length);
			placeLineMark();
			minimap.draw(content);
			followScroll();
		}

		onTheme(() => minimap.draw(content));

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
			reshaped,
			cursorLine,
			markLine,
			element: codeBox.element,
		};
	}

	// One workspace: two boxes with their own saved text
	function Compare(number) {
		const left = CompareBox("Original", "removed", update, (moved) => { if (scrollsTogether()) right.scrollLike(moved); }, () => markLines("left"));
		const right = CompareBox("Changed", "added", update, (moved) => { if (scrollsTogether()) left.scrollLike(moved); }, () => markLines("right"));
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
			left.reshaped(ratio);
			right.reshaped(ratio);
		});
		onWrap(() => {
			left.reshaped();
			right.reshaped();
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

	addTool({ id: "compare", name: "Compare", render: Compare, hasContent, options: [scrollOption, mapOption] });
})();
