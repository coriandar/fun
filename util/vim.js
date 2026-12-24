// Basic vim keys in every text box, with the mode shown at the bottom left. Click the mode to turn vim off or on.
//
// Move      h j k l  w b e  W B E  0 ^ $  gg G  { }  %  f F t T + character. Most take a count, e.g. 3j
//           Ctrl+D and Ctrl+U go half a page down and up, and zz puts the cursor's line in the middle.
//           j and k do that by themselves
// Insert    i a I A o O, and Escape to stop
// Change    d c y + a move, iw or aw. dd cc yy  D C Y  x X s S  r + character  p P  u undo, U redo
// Select    v by character, V by line, then d c y x s p, or o to jump to the other end
(() => {
	const STORAGE_KEY = "vim";
	const NORMAL = "NORMAL";
	const INSERT = "INSERT";
	const VISUAL = "VISUAL";
	const VISUAL_LINE = "V-LINE";
	const NAMED_KEYS = { ArrowLeft: "h", ArrowDown: "j", ArrowUp: "k", ArrowRight: "l", Enter: "j", Backspace: "h", Delete: "x", Home: "0", End: "$", Escape: "Escape" };
	const BRACKETS = { "(": ")", "[": "]", "{": "}" };

	/* ---------- State ---------- */
	let enabled = true;
	let mode = NORMAL;
	let pending; // what's been typed of an unfinished command, e.g. 2d3
	let register = { text: "", linewise: false }; // what p pastes
	let goalColumn = null; // the column j and k try to stay in
	let anchor = 0; // visual mode: where the selection started
	let head = 0; // visual mode: the end that moves

	const clearPending = () => { pending = { operatorCount: "", operator: "", count: "", prefix: "" }; };
	const isVisual = () => mode === VISUAL || mode === VISUAL_LINE;

	const label = document.createElement("button");
	label.type = "button";
	label.className = "vim-mode";
	label.addEventListener("mousedown", (e) => e.preventDefault()); // keeps the cursor in the text box
	label.addEventListener("click", () => setEnabled(!enabled));

	function showMode() {
		const typed = Object.values(pending).join("");
		label.textContent = enabled ? `${mode} ${typed}`.trim() : "VIM OFF";
		label.title = enabled ? "Click to turn vim off" : "Click to turn vim on";
		label.classList.toggle("off", !enabled);
		document.documentElement.classList.toggle("vim-block", enabled && mode !== INSERT); // hides the thin cursor, in styles.css
		redraw();
	}

	function setMode(next) {
		mode = next;
		clearPending();
		showMode();
	}

	function setEnabled(on) {
		enabled = on;
		setMode(NORMAL);
		try {
			localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
		} catch {
			// Storage is full or blocked: it just won't be remembered
		}
	}

	/* ---------- Places in the text: p is always an index into it ---------- */
	const lineStart = (text, p) => (p > 0 ? text.lastIndexOf("\n", p - 1) + 1 : 0);
	const lineEnd = (text, p) => {
		const end = text.indexOf("\n", p);
		return end < 0 ? text.length : end;
	};
	const indentOf = (text, p) => text.slice(lineStart(text, p), lineEnd(text, p)).match(/^[\t ]*/)[0];
	const firstNonBlank = (text, p) => lineStart(text, p) + indentOf(text, p).length;

	// Outside insert mode the cursor sits on a character, so never past the last one on the line
	const onCharacter = (text, p) => Math.max(lineStart(text, p), Math.min(p, lineEnd(text, p) - 1));

	// The start of the line that's count lines down, or up if negative, stopping at the first or last
	function moveLines(text, p, count) {
		for (; count > 0 && lineEnd(text, p) < text.length; count--) p = lineEnd(text, p) + 1;
		for (; count < 0 && lineStart(text, p) > 0; count++) p = lineStart(text, p) - 1;
		return lineStart(text, p);
	}

	// Words are runs of the same type: 0 space, 1 letters and digits, 2 punctuation. For W B E, anything but space is 1
	function typeAt(text, p, big) {
		if (p < 0 || p >= text.length || /\s/.test(text[p])) return 0;
		return big || /[\p{L}\p{N}_]/u.test(text[p]) ? 1 : 2;
	}

	function nextWord(text, p, big) {
		const type = typeAt(text, p, big);
		while (type && typeAt(text, p, big) === type) p++;
		while (p < text.length && !typeAt(text, p, big)) p++;
		return p;
	}

	function previousWord(text, p, big) {
		p--;
		while (p > 0 && !typeAt(text, p, big)) p--;
		const type = typeAt(text, p, big);
		while (p > 0 && typeAt(text, p - 1, big) === type) p--;
		return Math.max(p, 0);
	}

	function endOfWord(text, p, big) {
		p++;
		while (p < text.length && !typeAt(text, p, big)) p++;
		const type = typeAt(text, p, big);
		while (type && typeAt(text, p + 1, big) === type) p++;
		return Math.min(p, Math.max(text.length - 1, 0));
	}

	// The next blank line in a direction, for { and }
	function blankLine(text, p, direction) {
		let line = lineStart(text, p);
		while (true) {
			const next = moveLines(text, line, direction);
			if (next === line) return direction > 0 ? text.length : 0;
			line = next;
			if (lineEnd(text, line) === line) return line;
		}
	}

	// The partner of the first bracket on the line at or after p, or null
	function matchingBracket(text, p) {
		const end = lineEnd(text, p);
		while (p < end && !/[()[\]{}]/.test(text[p])) p++;
		if (p >= end) return null;
		const bracket = text[p];
		const opens = bracket in BRACKETS;
		const partner = opens ? BRACKETS[bracket] : Object.keys(BRACKETS).find((key) => BRACKETS[key] === bracket);
		let depth = 0;
		for (let i = p; i >= 0 && i < text.length; i += opens ? 1 : -1) {
			if (text[i] === bracket) depth++;
			else if (text[i] === partner && --depth === 0) return i;
		}
		return null;
	}

	// f F t T: the count-th matching character on the line, or null
	function findCharacter(text, p, command, character, count) {
		const forward = command === "f" || command === "t";
		const [start, end] = [lineStart(text, p), lineEnd(text, p)];
		let i = p;
		while (count > 0) {
			i += forward ? 1 : -1;
			if (i < start || i >= end) return null;
			if (text[i] === character) count--;
		}
		if (command === "t") return i - 1;
		return command === "T" ? i + 1 : i;
	}

	/* ---------- Moves: { to, inclusive, linewise }, or null if the key isn't one or it can't move ---------- */
	function findMove(text, p, prefix, key, count, hasCount) {
		const repeat = (step, big) => {
			let to = p;
			for (let i = 0; i < count; i++) to = step(text, to, big);
			return to;
		};
		const vertical = (lines) => {
			goalColumn ??= p - lineStart(text, p);
			const start = moveLines(text, p, lines);
			return { to: Math.min(start + goalColumn, lineEnd(text, start)), linewise: true, keepsColumn: true };
		};
		const toLine = (start) => ({ to: firstNonBlank(text, start), linewise: true });

		if (prefix === "g") {
			return key === "g" ? toLine(moveLines(text, 0, hasCount ? count - 1 : 0)) : null;
		}
		if (prefix) {
			const to = findCharacter(text, p, prefix, key, count);
			return to === null ? null : { to, inclusive: prefix === "f" || prefix === "t" };
		}
		switch (key) {
			case "h": return { to: Math.max(lineStart(text, p), p - count) };
			case "l": return { to: Math.min(lineEnd(text, p), p + count) };
			case "j": return vertical(count);
			case "k": return vertical(-count);
			case "w": case "W": return { to: repeat(nextWord, key === "W"), isWord: true };
			case "b": case "B": return { to: repeat(previousWord, key === "B") };
			case "e": case "E": return { to: repeat(endOfWord, key === "E"), inclusive: true };
			case "0": return { to: lineStart(text, p) };
			case "^": return { to: firstNonBlank(text, p) };
			case "$": return { to: lineEnd(text, moveLines(text, p, count - 1)), toEnd: true };
			case "G": return toLine(hasCount ? moveLines(text, 0, count - 1) : lineStart(text, text.length));
			case "{": return { to: repeat((t, from) => blankLine(t, from, -1)) };
			case "}": return { to: repeat((t, from) => blankLine(t, from, 1)) };
			case "%": {
				const to = matchingBracket(text, p);
				return to === null ? null : { to, inclusive: true };
			}
			default: return null;
		}
	}

	// iw is the word under the cursor; aw also takes the space after it. Returns [from, to]
	function wordAround(text, p, withSpace) {
		const [start, end] = [lineStart(text, p), lineEnd(text, p)];
		const type = typeAt(text, p);
		let from = p;
		let to = p;
		while (from > start && typeAt(text, from - 1) === type) from--;
		while (to < end && typeAt(text, to) === type) to++;
		if (withSpace) while (to < end && !typeAt(text, to)) to++;
		return [from, to];
	}

	/* ---------- Text box ---------- */
	// Counts as typing, so undo works and the tool sees the change
	function replaceText(box, from, to, text) {
		box.setSelectionRange(from, to);
		if (text) document.execCommand("insertText", false, text);
		else if (from < to) document.execCommand("delete");
	}

	function moveTo(box, p) {
		const place = onCharacter(box.value, p);
		box.setSelectionRange(place, place);
		reveal(box, place);
	}

	function insertAt(box, p) {
		box.setSelectionRange(p, p);
		reveal(box, p);
		setMode(INSERT);
	}

	// Where the character at p is drawn, in pixels from the top left of the box's content
	const pen = document.createElement("canvas").getContext("2d");
	function findPlace(box, p) {
		const text = box.value;
		const styles = getComputedStyle(box);
		const padding = parseFloat(styles.paddingTop);
		// Measured when it can be, as the line height gets rounded and that adds up over many lines
		const height = box.scrollHeight > box.clientHeight
			? (box.scrollHeight - padding * 2) / text.split("\n").length
			: parseFloat(styles.lineHeight);

		pen.font = `${styles.fontSize} ${styles.fontFamily}`;
		const width = pen.measureText("0").width;
		if (styles.whiteSpace === "pre-wrap") return { ...findWrapped(box, p, styles), width, padding };
		const tabWidth = width * (Number(styles.tabSize) || 4);
		let x = 0;
		text.slice(lineStart(text, p), p).split("\t").forEach((part, i) => {
			if (i) x = (Math.floor(x / tabWidth + 0.01) + 1) * tabWidth; // on to the next tab stop
			x += pen.measureText(part).width;
		});
		const top = padding + (text.slice(0, p).split("\n").length - 1) * height;
		return { left: padding + x, top, width, height, padding };
	}

	// The same for a box that wraps: lays the text out in a hidden copy and looks where the character went
	const mirror = document.createElement("div");
	mirror.className = "vim-mirror";
	mirror.setAttribute("aria-hidden", "true");
	const mirrorText = mirror.appendChild(document.createTextNode(""));
	function findWrapped(box, p, styles) {
		const text = `${box.value}\u200b`; // so there's always a character at p, even at the end
		if (mirrorText.data !== text) mirrorText.data = text;
		for (const name of ["padding", "fontSize", "fontFamily", "lineHeight", "tabSize", "whiteSpace", "overflowWrap"]) mirror.style[name] = styles[name];
		mirror.style.width = `${box.clientWidth}px`;

		const range = document.createRange();
		range.setStart(mirrorText, p);
		range.setEnd(mirrorText, p + 1);
		const character = range.getBoundingClientRect();
		const corner = mirror.getBoundingClientRect();
		const height = parseFloat(styles.lineHeight);
		return {
			left: character.left - corner.left,
			top: character.top - corner.top + (character.height - height) / 2, // the line is taller than its characters
			height,
		};
	}

	// Browsers don't scroll to a cursor that's moved by code
	function reveal(box, p) {
		const { left, top, width, height, padding } = findPlace(box, p);
		if (top < box.scrollTop + padding) box.scrollTop = top - padding;
		else if (top + height > box.scrollTop + box.clientHeight - padding) box.scrollTop = top + height - box.clientHeight + padding;
		if (left < box.scrollLeft + padding) box.scrollLeft = left - padding;
		else if (left + width > box.scrollLeft + box.clientWidth - padding) box.scrollLeft = left + width - box.clientWidth + padding;
	}

	/* ---------- Block cursor: drawn over the box, which hides its own cursor outside insert mode ---------- */
	const block = document.createElement("div");
	block.className = "vim-cursor";
	block.hidden = true;
	block.setAttribute("aria-hidden", "true");

	function drawBlock() {
		const box = document.activeElement;
		block.hidden = true;
		if (!enabled || mode === INSERT || !(box instanceof HTMLTextAreaElement)) return;
		if (!isVisual() && box.selectionStart !== box.selectionEnd) return; // selecting with the mouse

		const text = box.value;
		const p = onCharacter(text, isVisual() ? head : box.selectionStart);
		const { left, top, width, height } = findPlace(box, p);
		const [x, y] = [left - box.scrollLeft, top - box.scrollTop];
		if (x < 0 || y < 0 || x + width > box.clientWidth + 1 || y + height > box.clientHeight + 1) return; // scrolled out of view

		const { left: boxLeft, top: boxTop } = box.getBoundingClientRect();
		const { fontSize, fontFamily } = getComputedStyle(box);
		block.textContent = typeAt(text, p) ? String.fromCodePoint(text.codePointAt(p)) : ""; // nothing for a space, tab or line break
		Object.assign(block.style, {
			left: `${boxLeft + box.clientLeft + x}px`,
			top: `${boxTop + box.clientTop + y}px`,
			minWidth: `${width}px`,
			height: `${height}px`,
			lineHeight: `${height}px`,
			fontSize,
			fontFamily,
		});
		block.hidden = false;
	}

	// Once per frame at most, after whatever changed has settled
	let drawRequest = 0;
	function redraw() {
		cancelAnimationFrame(drawRequest);
		drawRequest = requestAnimationFrame(drawBlock);
	}

	/* ---------- Commands ---------- */
	// Runs d, c or y from one place up to another. Linewise takes the whole of every line in between
	function operate(box, operator, from, to, linewise) {
		const text = box.value;
		const cursor = isVisual() ? from : box.selectionStart;
		if (linewise) [from, to] = [lineStart(text, from), lineEnd(text, to)];
		register = { text: text.slice(from, to) + (linewise ? "\n" : ""), linewise };
		setMode(NORMAL);

		if (operator === "y") {
			navigator.clipboard?.writeText(register.text).catch(() => {}); // so it can be pasted elsewhere; p works regardless
			moveTo(box, linewise ? Math.min(cursor, to) : from);
		} else if (operator === "c") {
			if (linewise) from = Math.min(firstNonBlank(text, from), to); // keeps the indent
			replaceText(box, from, to, "");
			insertAt(box, from);
		} else if (linewise) {
			const isLast = to === text.length;
			replaceText(box, isLast && from > 0 ? from - 1 : from, isLast ? to : to + 1, "");
			moveTo(box, firstNonBlank(box.value, isLast ? box.value.length : from));
		} else {
			replaceText(box, from, to, "");
			moveTo(box, from);
		}
	}

	function paste(box, before, count) {
		if (!register.text) return;
		const text = box.value;
		const p = box.selectionStart;
		const added = register.text.repeat(count);
		if (register.linewise) {
			const at = before ? lineStart(text, p) : lineEnd(text, p);
			replaceText(box, at, at, before ? added : `\n${added.slice(0, -1)}`);
			moveTo(box, firstNonBlank(box.value, before ? at : at + 1));
		} else {
			const at = before ? p : Math.min(p + 1, lineEnd(text, p));
			replaceText(box, at, at, added);
			moveTo(box, at + added.length - 1);
		}
	}

	function openLine(box, above) {
		const text = box.value;
		const p = box.selectionStart;
		const indent = indentOf(text, p);
		const at = above ? lineStart(text, p) : lineEnd(text, p);
		replaceText(box, at, at, above ? `${indent}\n` : `\n${indent}`);
		insertAt(box, at + indent.length + (above ? 0 : 1));
	}

	function undo(box, command, count) {
		for (let i = 0; i < count; i++) document.execCommand(command);
		moveTo(box, box.selectionStart);
	}

	// Commands that aren't moves, in normal mode
	function normalCommand(box, key, count) {
		const text = box.value;
		const p = box.selectionStart;
		const end = lineEnd(text, p);
		switch (key) {
			case "i": return insertAt(box, p);
			case "a": return insertAt(box, Math.min(p + 1, end));
			case "I": return insertAt(box, firstNonBlank(text, p));
			case "A": return insertAt(box, end);
			case "o": return openLine(box, false);
			case "O": return openLine(box, true);
			case "x": return p < end && operate(box, "d", p, Math.min(p + count, end));
			case "X": return p > lineStart(text, p) && operate(box, "d", Math.max(p - count, lineStart(text, p)), p);
			case "s": return operate(box, "c", p, Math.min(p + count, end));
			case "S": return operate(box, "c", p, moveLines(text, p, count - 1), true);
			case "D": return operate(box, "d", p, end);
			case "C": return operate(box, "c", p, end);
			case "Y": return operate(box, "y", p, moveLines(text, p, count - 1), true);
			case "p": return paste(box, false, count);
			case "P": return paste(box, true, count);
			case "u": return undo(box, "undo", count);
			case "U": return undo(box, "redo", count);
			case "v": return startVisual(box, VISUAL, p, p);
			case "V": return startVisual(box, VISUAL_LINE, p, p);
		}
	}

	function startVisual(box, kind, from, to) {
		[anchor, head] = [from, to];
		setMode(kind);
		showSelection(box);
	}

	// The selection as [from, to]
	function visualRange(text) {
		const [first, last] = [Math.min(anchor, head), Math.max(anchor, head)];
		if (mode === VISUAL_LINE) return [lineStart(text, first), Math.min(lineEnd(text, last) + 1, text.length)];
		return [first, Math.min(last + 1, text.length)];
	}

	function showSelection(box) {
		box.setSelectionRange(...visualRange(box.value), head < anchor ? "backward" : "forward");
		reveal(box, head);
	}

	// Commands that aren't moves, in visual mode
	function visualCommand(box, key) {
		const linewise = mode === VISUAL_LINE;
		const [from, to] = visualRange(box.value);
		const operator = { d: "d", x: "d", c: "c", s: "c", y: "y" }[key];
		if (operator) {
			operate(box, operator, from, linewise ? Math.max(anchor, head) : to, linewise);
		} else if (key === "p") {
			const endsLine = linewise && box.value[to - 1] === "\n";
			const text = register.linewise ? register.text.slice(0, -1) : register.text;
			setMode(NORMAL);
			replaceText(box, from, endsLine ? to - 1 : to, text);
			moveTo(box, from);
		} else if (key === "o") {
			[anchor, head] = [head, anchor];
			showSelection(box);
		} else if (key === "v" || key === "V") {
			const kind = key === "v" ? VISUAL : VISUAL_LINE;
			if (mode === kind) leaveVisual(box);
			else startVisual(box, kind, anchor, head);
		}
	}

	function leaveVisual(box) {
		setMode(NORMAL);
		moveTo(box, head);
	}

	/* ---------- Keys ---------- */
	function press(box, key) {
		const text = box.value;
		const p = isVisual() ? head : box.selectionStart;
		const { prefix, operator } = pending;
		const count = (Number(pending.count) || 1) * (Number(pending.operatorCount) || 1);
		const hasCount = Boolean(pending.count || pending.operatorCount);

		if (key === "Escape") {
			if (isVisual()) return leaveVisual(box);
			return clearPending();
		}

		// Keys that need another one after them
		if (!prefix) {
			if (/^[1-9]$/.test(key) || (key === "0" && pending.count)) {
				pending.count = (pending.count + key).slice(0, 5);
				return;
			}
			const takesNext = "gfFtT".includes(key) || (key === "z" && !operator) || (key === "r" && !operator && !isVisual()) || ("ia".includes(key) && (operator || isVisual()));
			if (takesNext) {
				pending.prefix = key;
				return;
			}
			if ("dcy".includes(key) && !operator && !isVisual()) {
				Object.assign(pending, { operator: key, operatorCount: pending.count, count: "" });
				return;
			}
		}
		clearPending();

		if (prefix === "z") {
			if (key === "z") centreView(box, p);
			return;
		}
		if (prefix === "r") {
			if (p < lineEnd(text, p)) {
				replaceText(box, p, p + 1, key);
				moveTo(box, p);
			}
			return;
		}
		if (prefix === "i" || prefix === "a") {
			if (key !== "w") return;
			const [from, to] = wordAround(text, p, prefix === "a");
			if (operator) operate(box, operator, from, to);
			else startVisual(box, mode, from, Math.max(from, to - 1));
			return;
		}
		if (operator && key === operator && !prefix) {
			operate(box, operator, p, moveLines(text, p, count - 1), true);
			return;
		}

		// cw stops at the end of the word. It starts one back, because e on the last letter would go to the next word
		const changesWord = operator === "c" && !prefix && (key === "w" || key === "W") && typeAt(text, p);
		const move = changesWord
			? findMove(text, p - 1, "", key === "w" ? "e" : "E", count, hasCount)
			: findMove(text, p, prefix, key, count, hasCount);
		if (!move) {
			goalColumn = null;
			if (prefix || operator) return; // not a command
			if (isVisual()) visualCommand(box, key);
			else normalCommand(box, key, count);
			return;
		}

		if (!move.keepsColumn || operator) goalColumn = move.toEnd ? Infinity : null;
		if (operator) operateOver(box, operator, p, move);
		else if (isVisual()) {
			head = onCharacter(text, move.to);
			showSelection(box);
		} else moveTo(box, move.to);
		if (move.keepsColumn && !operator) centreView(box, isVisual() ? head : box.selectionStart); // j and k act like jzz and kzz
	}

	function operateOver(box, operator, p, { to, inclusive, linewise, isWord }) {
		const text = box.value;
		const from = Math.min(p, to);
		let end = Math.max(p, to);
		if (inclusive && to >= p) end = Math.min(end + 1, text.length);
		if (isWord) { // dw on the last word of a line leaves the line break
			const lineBreak = text.slice(from, end).match(/\n\s*$/);
			if (lineBreak) end = from + lineBreak.index;
		}
		if (linewise || from < end || operator === "c") operate(box, operator, from, end, linewise);
	}

	function centreView(box, p) {
		const { top, height } = findPlace(box, p);
		box.scrollTop = top + height / 2 - box.clientHeight / 2;
	}

	// Scrolls half a page and takes the cursor along. direction is 1 for down, -1 for up
	function moveHalfPage(box, direction) {
		const { height } = findPlace(box, box.selectionStart);
		const lines = Math.max(1, Math.floor(box.clientHeight / height / 2));
		box.scrollTop += direction * lines * height;
		clearPending();
		if (!box.value.includes("\n")) return; // one long wrapped line: moving by lines would jump straight back
		pending.count = String(lines);
		press(box, direction > 0 ? "j" : "k");
	}

	// Runs before the tools' own key handling
	document.addEventListener("keydown", (e) => {
		const box = e.target;
		if (!enabled || !(box instanceof HTMLTextAreaElement) || e.isComposing) return;

		if (mode === INSERT) {
			if (e.key !== "Escape") return;
			e.preventDefault();
			setMode(NORMAL);
			const p = box.selectionStart;
			moveTo(box, Math.max(p - 1, lineStart(box.value, p)));
			return;
		}

		const hasShortcutKey = (e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState("AltGraph");
		const halfPage = e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey ? { d: 1, u: -1 }[e.key.toLowerCase()] : 0;
		if (hasShortcutKey && !halfPage) return; // Ctrl+C, Ctrl+V and so on work as usual
		if (e.key === "Tab") return e.stopPropagation(); // moves to the next control instead of typing a tab
		const key = NAMED_KEYS[e.key] ?? e.key;
		if (key.length > 1 && key !== "Escape") return; // Shift, Page Down, F5…

		e.preventDefault();
		e.stopPropagation();
		if (mode === NORMAL && box.selectionStart !== box.selectionEnd) { // selected with the mouse
			startVisual(box, VISUAL, box.selectionStart, box.selectionEnd - 1);
		} else if (mode === NORMAL) { // a click can land after the last character; act on the one the block is on
			const p = onCharacter(box.value, box.selectionStart);
			box.setSelectionRange(p, p);
		}
		if (halfPage) moveHalfPage(box, halfPage);
		else press(box, key);
		showMode();
	}, true);

	// A click or a paste ends visual mode
	const endVisual = (e) => {
		if (isVisual() && e.target instanceof HTMLTextAreaElement) setMode(NORMAL);
	};
	document.addEventListener("pointerdown", (e) => {
		goalColumn = null;
		endVisual(e);
	});
	document.addEventListener("input", endVisual);

	// Anything that can move the cursor or the box
	const resized = new ResizeObserver(redraw);
	document.addEventListener("focusin", (e) => {
		resized.disconnect();
		if (e.target instanceof HTMLTextAreaElement) resized.observe(e.target);
	});
	for (const event of ["selectionchange", "input", "keyup", "pointerup", "focusin", "focusout"]) document.addEventListener(event, redraw);
	document.addEventListener("scroll", redraw, true);
	window.addEventListener("resize", redraw);
	window.addEventListener("hashchange", redraw);

	try {
		enabled = localStorage.getItem(STORAGE_KEY) !== "off";
	} catch {
		// Storage is blocked: start with vim on
	}
	setMode(NORMAL);
	document.body.append(label, block, mirror);
})();
