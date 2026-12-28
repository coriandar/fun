// Markdown: write on the left, see it formatted on the right.
// Covers what GitHub does: headings, lists, tasks, tables, quotes, code, links, images. HTML tags are shown as text, apart from <br>.
// The preview is built from elements, never innerHTML, so pasted text can't run anything
(() => {
	const { h, TextBox, SavedText, addTool } = window.app;
	const { findLanguage, findCodeLanguage, findTokens, painter, Backdrop } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const { onWrap } = window.settings;
	const LANGUAGE = findLanguage("Markdown");
	const MAX_DEPTH = 30; // quotes and lists inside each other; anything deeper is shown as plain text

	const { load, store, hasContent } = SavedText("markdown", ["text"]);

	/* ---------- Lines ---------- */
	const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})[ \t]*([^\s{]*)/; // the start of a code block, and its language
	const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
	const UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/; // makes the paragraph above it a heading
	const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
	const QUOTE = /^ {0,3}>[ \t]?/;
	const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)/;
	const COMMENT = /^ {0,3}<!--/;
	const REFERENCE = /^ {0,3}\[([^\]]+)\]:[ \t]*(\S+)(?:[ \t]+["'(](.*)["')])?[ \t]*$/; // [name]: address "title"
	const isBlank = (line) => !line.trim();
	const referenceName = (name) => name.trim().replace(/\s+/g, " ").toLowerCase();

	// Width of the spacing at the start, where a tab goes on to the next multiple of 4
	function indentOf(line) {
		let width = 0;
		for (const character of line) {
			if (character === "\t") width += 4 - (width % 4);
			else if (character === " ") width++;
			else break;
		}
		return width;
	}

	// Takes up to that much spacing off the start. Tabs that no longer line up become spaces
	function removeIndent(line, width) {
		const spacing = line.match(/^[ \t]*/)[0];
		if (!spacing.includes("\t")) return line.slice(Math.min(width, spacing.length));
		const left = Math.max(0, indentOf(line) - width);
		return (width % 4 ? " ".repeat(left) : "\t".repeat(left / 4) + " ".repeat(left % 4)) + line.slice(spacing.length);
	}

	// Whether the line ends a paragraph just by being there
	function startsBlock(line) {
		const item = line.match(ITEM);
		if (item) return item[0].length < line.length && (!/\d/.test(item[2]) || parseInt(item[2]) === 1); // "2024. " at the start of a line isn't a list
		return [FENCE, HEADING, RULE, QUOTE, COMMENT].some((pattern) => pattern.test(line));
	}

	// Cells are split at | unless it's written \|
	function splitRow(line) {
		const cells = line.trim().replace(/^\|/, "").match(/(?:\\[\s\S]|[^|\\]|\\$)+|\|/g) ?? [];
		const row = [""];
		for (const part of cells) {
			if (part === "|") row.push("");
			else row[row.length - 1] = part.replaceAll("\\|", "|").trim();
		}
		if (cells.at(-1) === "|") row.pop();
		return row;
	}

	// Each column's alignment if a table starts with these two lines, or null
	function tableColumns(header, divider) {
		if (!header.includes("|") || !divider || !/^[ \t|:-]+$/.test(divider)) return null;
		const cells = splitRow(divider);
		if (cells.length !== splitRow(header).length || !cells.every((cell) => /^:?-+:?$/.test(cell))) return null;
		return cells.map((cell) => {
			if (!cell.endsWith(":")) return cell.startsWith(":") ? "left" : "";
			return cell.startsWith(":") ? "center" : "right";
		});
	}

	/* ---------- Text inside a line ---------- */
	const SPECIAL = /\\|`+|!?\[|<|&|\n|\*+|_+|~+|(?<!\w)(?:https?:\/\/|www\.)/g;
	const ADDRESS = /\(\s*(?:<([^<>\n]*)>|((?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*))(?:\s+(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|\(([^()]*)\)))?\s*\)/y; // (address "title")
	// For addresses and titles, where \* is * and &amp; is &
	const unescape = (text) => text.replace(/\\([!-/:-@[-`{-~])|&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][\da-z]{1,31});/gi, (found, symbol) => symbol ?? decode(found));
	const matchAt = (pattern, text, index) => {
		pattern.lastIndex = index;
		return pattern.exec(text);
	};

	// The address if it's safe to use, or null for the likes of javascript:
	function safeAddress(address, protocols) {
		try {
			return protocols.includes(new URL(address, "https://relative.invalid").protocol) ? address : null;
		} catch {
			return null;
		}
	}

	function Link(address, title, children) {
		const href = safeAddress(address, ["https:", "http:", "mailto:", "tel:"]);
		if (href === null) return h("span", null, children);
		return h("a", { href, title: title ?? "", target: "_blank", rel: "noopener noreferrer" }, children);
	}

	function Picture(address, title, alt) {
		const src = safeAddress(address, ["https:", "http:", "data:", "blob:"]);
		return src === null ? h("span", null, alt) : h("img", { src, title: title ?? "", alt });
	}

	const decoder = document.createElement("textarea"); // only ever given a single &name;
	function decode(entity) {
		decoder.innerHTML = entity;
		return decoder.value;
	}

	// Where each `code` part starts → { end, length of its backticks }
	function findCode(text) {
		const runs = [...text.matchAll(/`+/g)];
		const unclosed = new Set(); // backtick lengths with no partner further on
		const result = new Map();
		for (let i = 0; i < runs.length; i++) {
			let { 0: { length }, index } = runs[i];
			if (text.slice(0, index).match(/\\*$/)[0].length % 2) { // \` is just a backtick
				index++;
				length--;
			}
			if (!length || unclosed.has(length)) continue;
			const close = runs.findIndex((run, j) => j > i && run[0].length === length);
			if (close < 0) unclosed.add(length);
			else {
				result.set(index, { end: runs[close].index + length, length });
				i = close;
			}
		}
		return result;
	}

	// Where each [ is → where its ] is
	function findBrackets(text, code) {
		const result = new Map();
		const open = [];
		for (let i = 0; i < text.length; i++) {
			if (code.has(i)) i = code.get(i).end - 1;
			else if (text[i] === "\\") i++;
			else if (text[i] === "[") open.push(i);
			else if (text[i] === "]" && open.length) result.set(open.pop(), i);
		}
		return result;
	}

	// A run of * _ or ~, and whether it can start or end a part
	function Marker(text, index, run) {
		const before = text[index - 1] ?? " ";
		const after = text[index + run.length] ?? " ";
		const isSpace = (character) => /\s/.test(character);
		const isSymbol = (character) => /[\p{P}\p{S}]/u.test(character);
		const opens = !isSpace(after) && (!isSymbol(after) || isSpace(before) || isSymbol(before));
		const closes = !isSpace(before) && (!isSymbol(before) || isSpace(after) || isSymbol(after));
		const inWords = run[0] !== "_"; // so snake_case_names are left alone
		return {
			character: run[0],
			count: run.length,
			length: run.length, // as typed; count goes down as they're used
			opens: opens && (inWords || !closes || isSymbol(before)),
			closes: closes && (inWords || !opens || isSymbol(after)),
		};
	}

	function markersMatch(open, close) {
		if (open.character !== close.character || !open.opens || !open.count) return false;
		if (open.character === "~") return open.count === close.count && open.count <= 2;
		// The Markdown spec's rule of 3, for *a**b*
		return !((open.closes || close.opens) && (open.length + close.length) % 3 === 0 && (open.length % 3 || close.length % 3));
	}

	// Turns matching markers into bold, italic and crossed out, and the rest back into text. parts is nodes, text and markers
	function pairMarkers(parts) {
		const isMarker = (part) => part.character !== undefined;
		const asNodes = (list) => list.map((part) => (isMarker(part) ? part.character.repeat(part.count) : part));
		for (let i = 0; i < parts.length; i++) {
			const close = parts[i];
			if (!isMarker(close) || !close.closes) continue;
			while (close.count) {
				let start = i - 1;
				while (start >= 0 && !(isMarker(parts[start]) && markersMatch(parts[start], close))) start--;
				if (start < 0) break;
				const open = parts[start];
				const used = Math.min(open.count, close.count, 2);
				const tag = open.character === "~" ? "del" : used === 2 ? "strong" : "em";
				open.count -= used;
				close.count -= used;
				parts.splice(start + 1, i - start - 1, h(tag, null, asNodes(parts.slice(start + 1, i))));
				i = start + 2;
			}
		}
		return asNodes(parts);
	}

	// Returns the nodes for some text. references are the document's [name]: address lines
	function formatText(text, references, inLink = false) {
		const parts = [];
		const code = findCode(text);
		const brackets = findBrackets(text, code);
		let position = 0; // everything before this has been added
		const search = new RegExp(SPECIAL);

		// Adds a part in place of the text between the two
		const add = (from, to, ...added) => {
			if (from > position) parts.push(text.slice(position, from));
			parts.push(...added);
			position = search.lastIndex = to;
		};

		for (let match; (match = search.exec(text)); ) {
			const { 0: found, index } = match;
			const next = index + found.length;
			const first = found[0];

			if (first === "\\") {
				if (text[next] === "\n") add(index, next + 1, h("br"));
				else if (/[!-/:-@[-`{-~]/.test(text[next] ?? "")) add(index, next + 1, text[next]);
			} else if (first === "`") {
				const span = code.get(index);
				if (!span) continue;
				const inside = text.slice(index + span.length, span.end - span.length).replaceAll("\n", " ");
				const padded = /^ .*[^ ].* $/.test(inside); // `` `a` `` has spaces only to keep the backticks apart
				add(index, span.end, h("code", null, padded ? inside.slice(1, -1) : inside));
			} else if (found === "[" || found === "![") {
				const link = findLink(next - 1);
				if (!link || (inLink && found === "[")) continue;
				const inside = text.slice(next, brackets.get(next - 1));
				add(index, link.end, found === "["
					? Link(link.address, link.title, formatText(inside, references, true))
					: Picture(link.address, link.title, h("span", null, formatText(inside, references, true)).textContent));
			} else if (first === "<") {
				const tag = matchAt(/<br\s*\/?>|<!--[\s\S]*?-->|<((?:https?:\/\/|mailto:)[^\s<>]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/iy, text, index);
				if (!tag) continue;
				const end = index + tag[0].length;
				if (tag[1]) add(index, end, Link(/^(?:https?|mailto):/i.test(tag[1]) ? tag[1] : `mailto:${tag[1]}`, "", tag[1]));
				else if (tag[0].startsWith("<!--")) add(index, end);
				else add(index, end, h("br"));
			} else if (first === "&") {
				const entity = matchAt(/&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][\da-z]{1,31});/iy, text, index);
				if (entity) add(index, index + entity[0].length, decode(entity[0]));
			} else if (first === "\n") {
				const spaces = text.slice(position, index).match(/ *$/)[0].length;
				add(index - spaces, next, spaces >= 2 ? h("br") : "\n"); // two spaces at the end of a line keep the break
			} else if ("*_~".includes(first)) {
				add(index, next, Marker(text, index, found));
			} else if (!inLink) {
				let address = matchAt(/[^\s<]+/y, text, index)[0].replace(/[?!.,:;*_~'"]+$/, "");
				while (address.endsWith(")") && address.split(")").length > address.split("(").length) address = address.slice(0, -1); // (see https://…)
				if (address.length > found.length) add(index, index + address.length, Link(first === "w" ? `https://${address}` : address, "", address));
			}
		}
		if (position < text.length) parts.push(text.slice(position));
		return pairMarkers(parts);

		// The link whose [ is at index: { address, title, end }, or undefined
		function findLink(index) {
			const close = brackets.get(index);
			if (close === undefined) return undefined;
			const address = matchAt(ADDRESS, text, close + 1);
			if (address) {
				const [whole, bracketed, plain, ...titles] = address;
				const title = titles.find((title) => title !== undefined) ?? "";
				return { address: unescape(bracketed ?? plain), title: unescape(title), end: close + 1 + whole.length };
			}
			const nameEnd = text[close + 1] === "[" ? brackets.get(close + 1) : undefined; // [text][name], [name][] or [name]
			const name = (nameEnd && text.slice(close + 2, nameEnd)) || text.slice(index + 1, close);
			const reference = references.get(referenceName(name));
			return reference && { ...reference, end: (nameEnd ?? close) + 1 };
		}
	}

	/* ---------- Document ---------- */
	// The [name]: address lines, wherever they are outside code
	function findReferences(lines) {
		const references = new Map();
		let fence = null;
		for (const line of lines) {
			if (fence) {
				if (closesFence(line, fence)) fence = null;
				continue;
			}
			fence = line.match(FENCE)?.[1] ?? null;
			const reference = line.match(REFERENCE);
			if (!reference) continue;
			const name = referenceName(reference[1]);
			if (!references.has(name)) references.set(name, { address: unescape(reference[2].replace(/^<(.*)>$/, "$1")), title: unescape(reference[3] ?? "") });
		}
		return references;
	}

	const closesFence = (line, fence) => indentOf(line) < 4 && line.trim().length >= fence.length && line.trim() === fence[0].repeat(line.trim().length);

	function CodeBlock(code, languageName = "") {
		const language = findCodeLanguage(languageName);
		return h("pre", null, h("code", null, painter(code, findTokens(code, language))(0, code.length)));
	}

	// Returns the elements for a whole document
	function formatMarkdown(text) {
		const allLines = text.split("\n");
		const references = findReferences(allLines);
		const headingIds = new Map(); // → how many headings have had it, as repeats get -1, -2…
		const format = (text) => formatText(text.trim(), references);
		return blocks(allLines, 0).nodes;

		function Heading(level, text) {
			const heading = h(`h${level}`, null, format(text));
			const id = heading.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
			const repeats = headingIds.get(id) ?? 0;
			headingIds.set(id, repeats + 1);
			heading.dataset.heading = repeats ? `${id}-${repeats}` : id; // for [links](#like-this)
			return heading;
		}

		// spaced says whether there's a blank line between any of them, which spreads out a list
		function blocks(lines, depth) {
			const nodes = [];
			let spaced = false;
			let i = 0;
			while (i < lines.length) {
				if (isBlank(lines[i])) {
					i++;
					continue;
				}
				if (nodes.length && isBlank(lines[i - 1])) spaced = true;
				const [node, end] = block(lines, i, depth);
				if (node) nodes.push(node);
				i = end;
			}
			return { nodes, spaced };
		}

		// The block starting at a line, and the line after it: [node, end]. No node if there's nothing to show
		function block(lines, start, depth) {
			const line = lines[start];
			if (indentOf(line) >= 4) return indentedCode(lines, start);
			const fence = line.match(FENCE);
			if (fence) return fencedCode(lines, start, fence);
			const heading = line.match(HEADING);
			if (heading) return [Heading(heading[1].length, heading[2].trim().replace(/(^|[ \t])#+$/, "")), start + 1];
			if (RULE.test(line)) return [h("hr"), start + 1];
			if (COMMENT.test(line)) {
				const end = lines.findIndex((other, i) => i >= start && other.includes("-->"));
				return [null, end < 0 ? lines.length : end + 1];
			}
			if (REFERENCE.test(line)) return [null, start + 1];
			if (depth < MAX_DEPTH) {
				if (QUOTE.test(line)) return quote(lines, start, depth);
				if (ITEM.test(line)) return list(lines, start, depth);
			}
			const columns = tableColumns(line, lines[start + 1]);
			return columns ? table(lines, start, columns) : paragraph(lines, start);
		}

		function indentedCode(lines, start) {
			let end = start;
			for (let i = start; i < lines.length && (isBlank(lines[i]) || indentOf(lines[i]) >= 4); i++) {
				if (!isBlank(lines[i])) end = i + 1;
			}
			return [CodeBlock(lines.slice(start, end).map((line) => removeIndent(line, 4)).join("\n")), end];
		}

		function fencedCode(lines, start, [, fence, language]) {
			let end = start + 1;
			while (end < lines.length && !closesFence(lines[end], fence)) end++;
			const indent = indentOf(lines[start]);
			const code = lines.slice(start + 1, end).map((line) => (indent ? removeIndent(line, indent) : line)).join("\n");
			return [CodeBlock(code, language), end + 1];
		}

		function quote(lines, start, depth) {
			const inside = [];
			let i = start;
			for (; i < lines.length; i++) {
				if (QUOTE.test(lines[i])) inside.push(lines[i].replace(QUOTE, ""));
				else if (carriesOn(lines[i], inside.at(-1))) inside.push(lines[i].trim());
				else break;
			}
			return [h("blockquote", null, blocks(inside, depth + 1).nodes), i];
		}

		// Whether a line without its > or indent still belongs to the paragraph above
		function carriesOn(line, above) {
			return !isBlank(line) && !isBlank(above) && !startsBlock(line) && !ITEM.test(line) && !FENCE.test(above) && !HEADING.test(above);
		}

		function list(lines, start, depth) {
			const kindOf = (marker) => marker.at(-1); // - * + . or )
			const [, , marker] = lines[start].match(ITEM);
			const items = [];
			let isSpaced = false;
			let end = start; // after the last line that isn't blank
			while (end < lines.length) {
				let i = end;
				while (i < lines.length && isBlank(lines[i])) i++;
				const item = lines[i]?.match(ITEM);
				if (!item || kindOf(item[2]) !== kindOf(marker) || RULE.test(lines[i])) break;
				if (i > end) isSpaced = true;

				// Lines belong to the item when they're indented as far as its text
				const [whole, spaces, itemMarker, gap] = item;
				const markerEnd = spaces.length + itemMarker.length;
				const gapWidth = indentOf(" ".repeat(markerEnd) + gap) - markerEnd;
				const isEmpty = whole.length === lines[i].length;
				const isCode = gapWidth > 4 && !isEmpty; // indented code straight after the marker
				const indent = markerEnd + (isEmpty || isCode ? 1 : gapWidth);
				const inside = [isCode ? " ".repeat(gapWidth - 1) + lines[i].slice(whole.length) : lines[i].slice(whole.length)];
				end = ++i;
				for (; i < lines.length; i++) {
					if (isBlank(lines[i])) inside.push("");
					else if (indentOf(lines[i]) >= indent) inside.push(removeIndent(lines[i], indent));
					else if (carriesOn(lines[i], inside.at(-1))) inside.push(lines[i].trim());
					else break;
					if (!isBlank(lines[i])) end = i + 1;
				}

				const task = inside[0].match(/^\[([ xX])\][ \t]+(?=\S)/);
				if (task) inside[0] = inside[0].slice(task[0].length);
				const { nodes, spaced } = blocks(inside, depth + 1);
				isSpaced ||= spaced;
				items.push({ nodes, task });
			}

			const ListItem = ({ nodes, task }) => {
				const children = isSpaced ? nodes : nodes.flatMap((node) => (node.tagName === "P" ? [...node.childNodes] : [node]));
				if (!task) return h("li", null, children);
				const box = h("input", { type: "checkbox", checked: task[1] !== " ", disabled: true });
				if (children[0]?.tagName === "P") children[0].prepend(box);
				else children.unshift(box);
				return h("li", { className: "task" }, children);
			};
			const isNumbered = /\d/.test(marker);
			return [h(isNumbered ? "ol" : "ul", isNumbered ? { start: parseInt(marker) } : null, items.map(ListItem)), end];
		}

		function table(lines, start, columns) {
			const Row = (line, tag) => {
				const cells = splitRow(line);
				return h("tr", null, columns.map((align, i) => {
					const cell = h(tag, null, format(cells[i] ?? ""));
					cell.style.textAlign = align;
					return cell;
				}));
			};
			let end = start + 2;
			while (end < lines.length && !isBlank(lines[end]) && !startsBlock(lines[end])) end++;
			const rows = lines.slice(start + 2, end).map((line) => Row(line, "td"));
			return [h("div", { className: "table" }, h("table", null, h("thead", null, Row(lines[start], "th")), h("tbody", null, rows))), end];
		}

		function paragraph(lines, start) {
			let end = start + 1;
			for (; end < lines.length && !isBlank(lines[end]); end++) {
				const underline = lines[end].match(UNDERLINE);
				if (underline) return [Heading(underline[1][0] === "=" ? 1 : 2, joinLines(lines.slice(start, end))), end + 1];
				if (startsBlock(lines[end]) || tableColumns(lines[end], lines[end + 1])) break;
			}
			return [h("p", null, format(joinLines(lines.slice(start, end)))), end];
		}
	}

	const joinLines = (lines) => lines.map((line) => line.trimStart()).join("\n"); // keeps the spaces at the end, as two make a line break

	/* ---------- Components: data in, elements out ---------- */
	// One workspace: a box to write in and its preview, with their own saved text
	function Markdown(number) {
		const input = TextBox("Markdown", { className: "resizable", onInput: update, onScroll: () => { lineUp(); follow(input, preview); } });
		const colours = h("div"); // the same text in colour, behind the box
		const { element: backdrop, lineUp } = Backdrop(input, colours);
		const preview = h("div", { className: "preview", role: "region", "aria-label": "Preview", tabIndex: 0, onClick: openHeading, onScroll: () => follow(preview, input) });
		const settled = new Map(); // box or preview → where code last left its scroll, to tell that from the user scrolling

		function show() {
			const text = input.value;
			colours.replaceChildren(painter(text, findTokens(text, LANGUAGE))(0, text.length));
			lineUp();
			preview.replaceChildren(...formatMarkdown(input.value));
			settle(preview); // a shorter preview can scroll by itself, which shouldn't move the box while typing
		}

		function update() {
			show();
			store(number, { text: input.value });
		}

		const settle = (pane) => settled.set(pane, pane.scrollTop);

		// Scrolling either the box or the preview takes the other as far through its own text
		function follow(moved, other) {
			if (moved.scrollTop === settled.get(moved)) return; // it was moved from here, not by the user
			settle(moved);
			const range = moved.scrollHeight - moved.clientHeight;
			if (range > 0) other.scrollTop = (moved.scrollTop / range) * (other.scrollHeight - other.clientHeight);
			settle(other);
			lineUp();
		}

		function resized() {
			lineUp();
			settle(input);
			settle(preview);
		}

		// Links to a heading scroll to it here, as the page's own # is the chosen tool
		function openHeading(e) {
			const href = e.target.closest("a")?.getAttribute("href");
			if (!href?.startsWith("#")) return;
			e.preventDefault();
			let id = href.slice(1);
			try {
				id = decodeURIComponent(id);
			} catch {
				// A stray %: look for it as typed
			}
			const heading = [...preview.querySelectorAll("[data-heading]")].find(({ dataset }) => dataset.heading === id.toLowerCase());
			if (heading) preview.scrollTop += heading.getBoundingClientRect().top - preview.getBoundingClientRect().top - 12;
		}

		const saved = load(number);
		if (saved) {
			input.value = saved.text;
			show();
		}
		onZoom((ratio) => { // keeps the same text at the top
			input.scrollTop *= ratio;
			preview.scrollTop *= ratio;
			resized();
		});
		onWrap(() => { // the preview stays as it is, so it knows where the box was
			settled.delete(preview);
			follow(preview, input);
			resized();
		});
		new ResizeObserver(resized).observe(input); // also when it's shown again, as hidden boxes can lose their scroll
		return h("section", { className: "tool markdown" },
			h("div", { className: "panes" }, h("div", { className: "code" }, backdrop, input), preview),
			h("footer", { className: "tool-foot" }, ZoomControl())
		);
	}

	addTool({ id: "markdown", name: "Markdown", render: Markdown, hasContent });
})();
