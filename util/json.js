// JSON formatter: paste JSON on the left, get it formatted on the right
(() => {
	const { h, TextBox, SavedText, Option, addTool } = window.app;
	const { findLanguage, findTokens, painter, CodeBox } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const { onWrap } = window.settings;
	const LANGUAGE = findLanguage("JSON");
	const INDENT = "\t";
	const COMPACT_WIDTH = 100; // style 2: the longest object or array, in characters, that goes on one line
	const TOKENS = /"[^"\\\n]*(?:\\.[^"\\\n]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g; // strings, punctuation, then numbers and words

	const { load, store, hasContent } = SavedText("json", ["input", "output"]);

	/* ---------- Options ---------- */
	const restylers = []; // reformats each workspace that's been opened

	// How wide tabs look; the text keeps its tabs
	const tabOption = Option({
		label: "Tab",
		key: "tab-size",
		values: ["4", "2"],
		titles: ["Tabs look 4 spaces wide. Click to switch", "Tabs look 2 spaces wide. Click to switch"],
		onChange: (isNarrow) => document.documentElement.style.setProperty("--tab-size", isNarrow ? 2 : 4),
	});

	const formatOption = Option({
		label: "FMT",
		key: "style",
		values: ["1", "2"],
		titles: ["Format 1: every item on its own line", "Format 2: small objects and arrays on one line"],
		onChange: () => restylers.forEach((restyle) => restyle()),
	});
	const isCompact = formatOption.isChanged;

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
	// One workspace: a pair of boxes with their own saved text
	function Json(number) {
		const input = TextBox("Input", { className: "resizable", spellcheck: false, onInput: update });
		const output = TextBox("Output", { spellcheck: false, onInput: updateInput, onScroll: () => codeBox.followScroll() });
		const colours = h("div"); // the output's text in colour
		const codeBox = CodeBox(output, colours);
		const status = h("p", { className: "status", role: "status" });

		function showStatus(message, isError = false) {
			status.textContent = message;
			status.classList.toggle("error", isError);
		}

		function outputChanged() {
			const text = output.value;
			const lines = text.split("\n");
			const paint = painter(text, findTokens(text, LANGUAGE), true);
			const painted = document.createDocumentFragment();
			let start = 0; // where the line starts in the text
			for (const line of lines) {
				painted.append(h("div", null, paint(start, start + line.length), "\n"));
				start += line.length + 1;
			}
			colours.replaceChildren(painted);
			codeBox.setLineCount(lines.length);
			codeBox.followScroll();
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
			input.scrollTop *= ratio;
			for (const box of [input, output]) box.scrollLeft *= ratio;
			codeBox.keepPlace();
		});
		onWrap(codeBox.keepPlace);
		new ResizeObserver(codeBox.followScroll).observe(output); // hidden boxes can lose their scroll, so line up again when shown
		return h("section", { className: "tool" },
			h("div", { className: "panes" }, input, codeBox.element),
			h("footer", { className: "tool-foot" }, status, ZoomControl())
		);
	}

	addTool({ id: "json", name: "JSON", render: Json, hasContent, options: [tabOption, formatOption] });
})();
