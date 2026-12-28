// Text: paste text on the left, get it reformatted on the right. OPT chooses how:
// everything on one line, a Markdown table from spreadsheet cells, or a title in a box
(() => {
	const { h, TextBox, SavedText, addTool } = window.app;
	const { splitRow, tableColumns } = window.markdown;
	const { LineBox } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const { onWrap } = window.settings;

	// Each box's edges: the top and bottom are [left, repeated, right], and the sides [left, right]
	const BORDERS = {
		"+-+": { top: ["+", "-", "+"], sides: ["|", "|"], bottom: ["+", "-", "+"] },
		"###": { top: ["#", "#", "#"], sides: ["#", "#"], bottom: ["#", "#", "#"] },
		"***": { top: ["*", "*", "*"], sides: ["*", "*"], bottom: ["*", "*", "*"] },
		"┌─┐": { top: ["┌", "─", "┐"], sides: ["│", "│"], bottom: ["└", "─", "┘"] },
		"╔═╗": { top: ["╔", "═", "╗"], sides: ["║", "║"], bottom: ["╚", "═", "╝"] },
	};
	// Boxes that are also comments, named after their languages.
	// MySQL needs the space after --, and block comments can't have another one's start or end inside
	const COMMENTS = {
		"// C# JS": { top: ["//", "/", "//"], sides: ["//", "//"], bottom: ["//", "/", "//"] },
		"/* C# JS SQL": { top: ["/*", "*", "*"], sides: [" *", "*"], bottom: [" *", "*", "*/"], isBlock: true },
		"-- SQL": { top: ["-- ", "=", " --"], sides: ["-- ", " --"], bottom: ["-- ", "=", " --"] },
	};
	const BOXES = { ...BORDERS, ...COMMENTS }; // the first is the default
	const BOX_PADDING = 3; // spaces on each side of the longest line

	// To add a format, add it here. The first is the default
	const FORMATS = {
		line: { name: "One line", hint: "Paste text with line breaks", format: toOneLine },
		table: { name: "MD table", hint: "Paste cells from Google Sheets, or a Markdown table to tidy up", format: toTable },
		box: { name: "Title box", hint: "Type a title", format: toBox },
	};
	const pick = (choices, name) => (Object.hasOwn(choices, name) ? name : Object.keys(choices)[0]); // the first if it isn't one of them

	const { load, store, hasContent } = SavedText("text", ["input"]);

	/* ---------- Logic ---------- */
	const isBlank = (text) => !text.trim();

	function toOneLine(text) {
		return text.split("\n").map((line) => line.trim()).filter(Boolean).join(" ");
	}

	// How many columns the text takes up: emoji and Chinese, Japanese and Korean characters take two
	const WIDE = /\p{Emoji_Presentation}|\uFE0F|[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;
	const characters = new Intl.Segmenter();
	function widthOf(text) {
		if (/^[\x20-\x7E]*$/.test(text)) return text.length;
		return [...characters.segment(text)].reduce((width, { segment }) => width + (WIDE.test(segment) ? 2 : 1), 0);
	}

	// align is "center" or "right"; anything else is left
	function pad(text, width, align) {
		const space = Math.max(0, width - widthOf(text));
		const before = align === "right" ? space : align === "center" ? Math.floor(space / 2) : 0;
		return " ".repeat(before) + text + " ".repeat(space - before);
	}

	// Copied cells have tabs between them. A cell with line breaks inside comes in quotes, with its own quotes doubled;
	// other cells come as they are, so their quotes are part of the text
	function readCells(text) {
		const rows = [[]];
		for (const [, quoted, plain, end] of text.matchAll(/(?:"((?:[^"]|"")*\n(?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))([\t\n]|$)/g)) {
			rows.at(-1).push(quoted?.replaceAll('""', '"') ?? plain);
			if (end === "\n") rows.push([]);
			if (!end) break;
		}
		return rows;
	}

	// The first row becomes the header. A Markdown table keeps its alignment
	function toTable(text) {
		const lines = text.split("\n").filter((line) => !isBlank(line));
		const aligns = tableColumns(lines[0] ?? "", lines[1]);
		const cells = aligns ? [lines[0], ...lines.slice(2)].map(splitRow) : readCells(text);
		const rows = cells
			.map((row) => row.map((cell) => cell.trim().replaceAll("|", "\\|").replace(/\s*\n\s*/g, "<br>")))
			.filter((row) => row.some(Boolean));
		if (!rows.length) return "";

		const columns = Array.from({ length: Math.max(...rows.map((row) => row.length)) }, (_, i) => ({
			align: aligns?.[i] ?? "",
			width: Math.max(3, ...rows.map((row) => widthOf(row[i] ?? ""))), // a divider needs three dashes
		}));
		const Row = (row) => `| ${columns.map(({ align, width }, i) => pad(row[i] ?? "", width, align)).join(" | ")} |`;
		const divider = columns.map(({ align, width }) => {
			const start = align === "left" || align === "center" ? ":" : "";
			const end = align === "right" || align === "center" ? ":" : "";
			return start + "-".repeat(width - start.length - end.length) + end;
		});
		const [header, ...body] = rows;
		return [Row(header), Row(divider), ...body.map(Row)].join("\n");
	}

	// Blank lines before and after the title are dropped, but kept in between
	function toBox(text, border) {
		if (isBlank(text)) return "";
		const { top, sides, bottom, isBlock } = BOXES[border];
		const title = isBlock ? text.replaceAll("*/", "* /").replaceAll("/*", "/ *") : text;
		const lines = title.replace(/^(?:[^\S\n]*\n)+|\s+$/g, "").split("\n").map((line) => line.trim().replaceAll("\t", " "));
		const width = Math.max(...lines.map(widthOf)) + BOX_PADDING * 2;
		const Edge = ([left, across, right]) => left + across.repeat(width) + right;
		return [Edge(top), ...lines.map((line) => sides[0] + pad(line, width, "center") + sides[1]), Edge(bottom)].join("\n");
	}

	/* ---------- Components: data in, elements out ---------- */
	// A list of buttons where one is chosen. choices is [value, name] pairs
	function Choice(label, choices, onChoose) {
		const buttons = choices.map(([value, name]) => h("button", { type: "button", onClick: () => onChoose(value) }, name));
		return {
			element: h("div", { role: "group", "aria-label": label }, h("p", null, label), buttons),
			show: (chosen) => buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(choices[i][0] === chosen))),
		};
	}

	// The tool's own buttons, after the workspaces: OPT opens the list of formats and boxes, and CPY copies the result.
	// They work on the open workspace
	function Toolbar() {
		const formats = Choice("Format", Object.entries(FORMATS).map(([id, { name }]) => [id, name]), (format) => current.choose({ format }));
		// Two lists, but only one box is chosen between them
		const boxes = Object.entries({ Comment: COMMENTS, Border: BORDERS }).map(([label, choices]) =>
			Choice(label, Object.keys(choices).map((name) => [name, name]), (border) => current.choose({ border })));
		const list = h("div", { className: "menu-list options-list", popover: "auto" }, formats.element, boxes.map(({ element }) => element));
		const optionsButton = h("button", { type: "button", popoverTargetElement: list }, "OPT");
		const copyButton = h("button", { type: "button", title: "Copy the result", onClick: () => current.copy() }, "CPY");

		function show({ format, border, canCopy }) {
			formats.show(format);
			for (const box of boxes) {
				box.show(border);
				box.element.hidden = format !== "box";
			}
			optionsButton.title = `Options: ${FORMATS[format].name}`;
			copyButton.disabled = !canCopy;
		}

		return { elements: [optionsButton, list, copyButton], show };
	}

	const workspaces = new Map(); // number → what the toolbar needs from it
	let current; // the open one
	const toolbar = Toolbar();

	function onShow(number) {
		current = workspaces.get(number);
		toolbar.show(current.state());
	}

	// One workspace: its own text, format and border
	function Text(number) {
		const saved = load(number);
		let format = pick(FORMATS, saved?.format);
		let border = pick(BOXES, saved?.border);

		const input = TextBox("Input", { className: "resizable", spellcheck: false, value: saved?.input ?? "", onInput: update });
		const output = TextBox("Output", { spellcheck: false, readOnly: true });
		const boxes = [input, output].map(LineBox);
		const status = h("p", { className: "status", role: "status" });
		const state = () => ({ format, border, canCopy: Boolean(output.value) });

		function show() {
			input.placeholder = FORMATS[format].hint;
			output.classList.toggle("no-wrap", format !== "line"); // tables and boxes only line up unwrapped
			output.value = FORMATS[format].format(input.value, border);
			boxes.forEach((box) => box.show());
			status.textContent = "";
		}

		function update() {
			show();
			toolbar.show(state());
			store(number, { input: input.value, format, border });
		}

		function choose(changed) {
			({ format, border } = { format, border, ...changed });
			update();
		}

		async function copy() {
			try {
				await navigator.clipboard.writeText(output.value);
				status.textContent = "Copied";
			} catch { // the browser doesn't allow it
				output.focus();
				output.select();
				status.textContent = "Press Ctrl+C to copy";
			}
		}

		show();
		workspaces.set(number, { state, choose, copy });
		for (const box of boxes) { // keeps the same text at the top
			onZoom(box.reshaped);
			onWrap(() => box.reshaped());
		}
		return h("section", { className: "tool" },
			h("div", { className: "panes" }, boxes.map(({ element }) => element)),
			h("footer", { className: "tool-foot" }, status, ZoomControl())
		);
	}

	addTool({ id: "text", name: "Text", render: Text, hasContent, onShow, options: toolbar.elements });
})();
