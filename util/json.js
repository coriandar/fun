// JSON formatter: paste JSON on the left, get it formatted on the right
(() => {
	const { LANGUAGES, findTokens, painter, LineNumbers } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const LANGUAGE = LANGUAGES.find(({ name }) => name === "JSON");
	const STORAGE_KEY = "json"; // each workspace adds its number, e.g. json-1
	const INDENT = "\t";
	const COMPACT_WIDTH = 100; // style 2: the longest object or array, in characters, that goes on one line
	const TOKENS = /"[^"\\\n]*(?:\\.[^"\\\n]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g; // strings, punctuation, then numbers and words

	/* ---------- Options: menu.js shows these as buttons after 1 to 9. Remembered after the tab is closed ---------- */
	let tabSize = readOption("tab-size") === "2" ? 2 : 4; // how many spaces wide tabs look; the text keeps its tabs
	let compact = readOption("style") === "2"; // small objects and arrays on one line
	const restylers = []; // reformats each workspace that's been opened
	const isCompact = () => compact;
	const showTabSize = () => document.documentElement.style.setProperty("--tab-size", tabSize);

	function readOption(key) {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	}

	function saveOption(key, value) {
		try {
			localStorage.setItem(key, value);
		} catch {
			// Storage is full or blocked: it just won't be remembered
		}
	}

	const tabOption = {
		label: "Tab",
		title: () => `Tabs look ${tabSize} spaces wide. Click to switch`,
		isChanged: () => tabSize !== 4,
		toggle() {
			tabSize = tabSize === 4 ? 2 : 4;
			showTabSize();
			saveOption("tab-size", tabSize);
		},
	};

	const formatOption = {
		label: "FMT",
		title: () => (compact ? "Format 2: small objects and arrays on one line" : "Format 1: every item on its own line"),
		isChanged: isCompact,
		toggle() {
			compact = !compact;
			restylers.forEach((restyle) => restyle());
			saveOption("style", compact ? 2 : 1);
		},
	};

	showTabSize();

	/* ---------- Saved text, for this tab only: { input, output } per workspace ---------- */
	const filled = new Map(); // workspace number → whether it has text; right even when the text is too big to store
	const storageKey = (number) => `${STORAGE_KEY}-${number}`;
	const hasText = (saved) => Boolean(saved && (saved.input.trim() || saved.output.trim()));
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
	// Only the spacing changes. JSON.parse just checks the text, because writing its result back out
	// would round long numbers and drop repeated keys. Throws a SyntaxError if the JSON is invalid.
	// Compact puts small objects and arrays on one line, to take fewer lines.
	function formatJson(text, compact) {
		JSON.parse(text);
		const tokens = text.match(TOKENS);
		let depth = 0;
		let result = "";
		const newLine = () => "\n" + INDENT.repeat(depth);

		for (let i = 0; i < tokens.length; i++) {
			const token = tokens[i];
			if (token === "{" || token === "[") {
				if (tokens[i + 1] === "}" || tokens[i + 1] === "]") {
					result += token + tokens[++i]; // empty: keep {} and [] on one line
					continue;
				}
				const end = compact && depth > 0 ? oneLineEnd(tokens, i) : -1; // the outermost one is always opened up
				if (end > 0) {
					result += tokens.slice(i, end + 1).join("");
					i = end;
				} else {
					depth++;
					result += token + newLine();
				}
			} else if (token === "}" || token === "]") {
				depth--;
				result += newLine() + token;
			} else if (token === ",") result += token + newLine();
			else result += token;
		}
		return result;
	}

	// Where the object or array opening at start closes, or -1 if it's too long for one line or has others inside
	function oneLineEnd(tokens, start) {
		let length = 1;
		for (let i = start + 1; i < tokens.length; i++) {
			length += tokens[i].length;
			if (length > COMPACT_WIDTH) return -1;
			if (tokens[i] === "}" || tokens[i] === "]") return i;
			if (tokens[i] === "{" || tokens[i] === "[") {
				if (tokens[i + 1] !== "}" && tokens[i + 1] !== "]") return -1;
				i++; // an empty one inside is fine
				length++;
			}
		}
		return -1;
	}

	// Drops every space outside quotes; tabs are the only spacing allowed. The closing quote is optional,
	// so this also works on text cut off at the cursor
	const removeSpaces = (text) => text.replace(/"[^"\\\n]*(?:\\.[^"\\\n]*)*"?| +/g, (part) => (part[0] === '"' ? part : ""));

	// The reverse: everything on one line, with no spacing
	function unformatJson(text) {
		JSON.parse(text);
		return text.match(TOKENS).join("");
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

	// One workspace: a pair of boxes with their own saved text
	function Json(number) {
		const input = h("textarea", { className: "resizable", placeholder: "Input", "aria-label": "Input", spellcheck: false, onInput: update, onKeyDown: editKeys });
		const output = h("textarea", { placeholder: "Output", "aria-label": "Output", spellcheck: false, wrap: "off", onInput: updateInput, onKeyDown: editKeys, onScroll: followScroll });
		const colours = h("div"); // the output's text in colour, shown behind it because a textarea can't colour its own
		const lineNumbers = LineNumbers(); // of the output
		const status = h("p", { className: "status", role: "status" });

		function showStatus(message, isError = false) {
			status.textContent = message;
			status.classList.toggle("error", isError);
		}

		function followScroll() {
			colours.style.transform = `translate(${-output.scrollLeft}px, ${-output.scrollTop}px)`;
			lineNumbers.setScroll(output.scrollTop);
		}

		function outputChanged() {
			const text = output.value;
			colours.replaceChildren(painter(text, findTokens(text, LANGUAGE), true)(0, text.length));
			lineNumbers.setCount(text.split("\n").length);
			followScroll();
		}

		function update() {
			const text = input.value.trim();
			output.value = "";
			showStatus("");
			if (text) {
				try {
					output.value = formatJson(text, isCompact());
				} catch (error) {
					showStatus(error.message, true);
				}
			}
			outputChanged();
			save();
		}

		// Only for valid JSON: with a quote missing, spaces inside text values could look like they're outside
		function removeOutputSpaces() {
			const { value, selectionStart, scrollLeft, scrollTop } = output;
			const cleaned = removeSpaces(value);
			if (cleaned === value) return;
			const cursor = removeSpaces(value.slice(0, selectionStart)).length;
			output.value = cleaned;
			output.setSelectionRange(cursor, cursor);
			Object.assign(output, { scrollLeft, scrollTop });
			outputChanged();
		}

		// The output is left as typed, apart from spaces. The input gets the new values but stays unformatted;
		// while an edit is half-typed and invalid, it keeps the last valid version.
		function updateInput() {
			const text = output.value.trim();
			showStatus("");
			outputChanged();
			try {
				input.value = text && unformatJson(text); // set from code, so it doesn't trigger update()
				removeOutputSpaces();
			} catch (error) {
				showStatus(error.message, true);
			}
			save();
		}

		function save() {
			store(number, { input: input.value, output: output.value, compact: isCompact() });
		}

		function restore() {
			const saved = load(number);
			if (!saved) return;
			input.value = saved.input;
			update();
			if (output.value === saved.output) return;
			output.value = saved.output; // it had been edited, or saved in the other style
			updateInput();
			if (Boolean(saved.compact) !== isCompact()) restyle();
		}

		// Reformats the output in the current style, edits included. Half-typed JSON is left alone
		function restyle() {
			const text = output.value.trim();
			if (!text) return;
			try {
				output.value = formatJson(text, isCompact());
			} catch {
				return;
			}
			outputChanged();
			save();
		}

		restore();
		restylers.push(restyle);
		onZoom((ratio) => { // keeps the same text at the top
			for (const box of [input, output]) {
				box.scrollTop *= ratio;
				box.scrollLeft *= ratio;
			}
			followScroll();
		});
		new ResizeObserver(followScroll).observe(output); // hidden boxes can lose their scroll, so line up again when shown
		return h("section", { className: "tool" },
			h("div", { className: "panes" },
				input,
				h("div", { className: "text-box" },
					lineNumbers.element,
					h("div", { className: "code" }, h("pre", { "aria-hidden": "true" }, colours), output)
				)
			),
			h("footer", { className: "tool-foot" }, status, ZoomControl())
		);
	}

	(window.devTools ??= []).push({ id: "json", name: "JSON", render: Json, hasContent, options: [tabOption, formatOption] });
})();
