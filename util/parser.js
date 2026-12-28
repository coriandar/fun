// Syntax highlighting for JSON, SQL, C#, TypeScript and Markdown, and the box that shows it, shared by the tools through window.parser.
// The colours are in style.css, as --syntax-key and so on
(() => {
	const { h } = window.app;
	const HIGHLIGHT_LIMIT = 200_000; // characters; longer text gets no colours so typing doesn't lag

	/* ---------- Languages ---------- */
	const words = (list) => new Set(list.trim().split(/\s+/));
	const LITERALS = words("true false null undefined NULL");

	// pattern: named groups say what each token is; anything unmatched, or matched as "plain", gets no colour.
	// hints: text typical of the language. The language with the most hints wins, unless one is sure
	const LANGUAGES = [
		{
			name: "JSON",
			pattern: /(?<string>"[^"\\\n]*(?:\\.[^"\\\n]*)*")|(?<number>-?\b\d[\w.+-]*)|(?<word>[A-Za-z_]\w*)/g,
			hints: /^\s*"[^"\n]*"\s*:/gm,
			keywords: new Set(),
			keys: true, // strings before a colon get their own colour
		},
		{
			name: "SQL",
			pattern: /(?<comment>--[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>N?'[^']*(?:''[^']*)*(?:'|$))|(?<plain>\[[^\]\n]*\]|"[^"\n]*")|(?<number>\b\d+(?:\.\d+)?\b)|(?<word>[@#]*[A-Za-z_][\w@#$]*)/g,
			hints: /(?<![.\w])(?:select|insert\s+into|update|delete|from|where|join|(?:group|order)\s+by|(?:create|alter|drop)\s+(?:or\s+alter\s+)?(?:table|proc|procedure|view|function|index|type|trigger)|declare\s+@\w+|begin|end|exec|execute|union|values|n?varchar|nolock|dbo|isnull|set\s+(?:@|nocount))\b/gi,
			ignoreCase: true,
			keywords: words(`
				add all alter and any apply as asc authorization begin between break by cascade case cast catch check
				clustered close column commit constraint continue convert create cross cursor database deallocate declare
				default delete deny desc distinct drop else end escape except exec execute exists fetch for foreign from
				full function go goto grant group having identity if in include index inner insert instead intersect into
				is isolation join key left level like merge next nocount nolock nonclustered not of off offset on open
				option or order outer output over partition percent pivot primary print proc procedure raiserror read
				readonly references return returns revoke right rollback row rows schema select set some start table then
				throw to top tran transaction trigger truncate try type union unique unpivot update use using values view
				when where while with within
				bigint binary bit char date datetime datetime2 datetimeoffset decimal float geography geometry image int
				money nchar ntext numeric nvarchar real rowversion smalldatetime smallint smallmoney sql_variant sysname
				text time timestamp tinyint uniqueidentifier varbinary varchar xml
			`),
		},
		{
			name: "C#",
			pattern: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>\$*"""[\s\S]*?(?:"""|$)|(?:@\$?|\$@)"[^"]*(?:""[^"]*)*(?:"|$)|\$?"[^"\\\n]*(?:\\.[^"\\\n]*)*"?|'(?:\\[^'\n]+|[^'\\\n]|\\')')|(?<number>\b\d[\w.]*)|(?<word>@?[A-Za-z_]\w*)/g,
			hints: /^\s*using\s+(?:static\s+)?[\w.]+\s*;|\bnamespace\s+[\w.]+|\b(?:get|set|init);|\b(?:public|private|protected|internal)\s+(?:static|override|virtual|sealed|partial|class|record|string|int|bool|decimal|void|Task)\b|\b(?:var|string|int|long|bool|decimal|double|void|Guid|DateTime|(?:Task|List|IEnumerable|Dictionary)<[^\n]*?>)\??(?:\[\])?\s+\w+\s*[=;,(){]|\b(?:foreach|nameof|typeof)\s*\(|\$@?"/gm,
			types: true,
			keywords: words(`
				abstract as async await base bool break byte case catch char checked class const continue decimal default
				delegate do double dynamic else enum event explicit extern finally fixed float for foreach get global goto
				if implicit in init int interface internal is lock long nameof namespace new not object operator or out
				override params partial private protected public readonly record ref required return sbyte sealed set
				short sizeof stackalloc static string struct switch this throw try typeof uint ulong unchecked unsafe
				ushort using value var virtual void volatile when where while with yield
			`),
		},
		{
			name: "TypeScript",
			pattern: /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>"[^"\\\n]*(?:\\.[^"\\\n]*)*"?|'[^'\\\n]*(?:\\.[^'\\\n]*)*'?|`[^`\\]*(?:\\[\s\S][^`\\]*)*(?:`|$))|(?<number>\b\d[\w.]*)|(?<word>[A-Za-z_$][\w$]*)/g,
			hints: /\b(?:const|let)\s+(?:\w+\s*[=:]|[{[])|\bfunction\b|:\s*(?:string|number|boolean|any|unknown|never|void|Promise)\b|^\s*(?:import|export)\b|\bfrom\s+['"]|[=!]==|\bconstructor\s*\(|\bconsole\.|`/gm,
			types: true,
			keywords: words(`
				abstract any as asserts async await bigint boolean break case catch class const constructor continue
				debugger declare default delete do else enum export extends finally for from function get if implements
				import in infer instanceof interface is keyof let module namespace never new number object of out override
				private protected public readonly require return satisfies set static string super switch symbol this
				throw try type typeof unique unknown var void while with yield
			`),
		},
		{
			name: "Markdown",
			// Bold, italic and crossed out are only found within a line, so a stray * can't colour the lines after it
			pattern: new RegExp([
				/(?<fence>^(?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*(?<ticks>`{3,}(?![^\n]*`)|~{3,})[ \t]*(?<codeName>[^\s{]*)[^\n]*)(?<code>(?:\n(?![ \t>]*\k<ticks>[`~]*[ \t]*$)[^\n]*)*)(?<fenceEnd>\n[^\n]*)?/, // a whole code block
				/(?<comment><!--[\s\S]*?(?:-->|$(?![\s\S])))/,
				/(?<heading>^[ \t>]*#{1,6}(?=[ \t]|$)[^\n]*|^ {0,3}=+[ \t]*$)/,
				/(?<rule>^ {0,3}(?:-(?:[ \t]*-)*|\*(?:[ \t]*\*){2,}|_(?:[ \t]*_){2,})[ \t]*$|^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$)/, // --- and the line under a table's header
				/(?<quote>^[ \t]*>[ \t>]*)/,
				/(?<bullet>(?<=^[ \t>]*)(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?(?=[ \t]))/,
				/(?<plain>\\[!-\/:-@[-`{-~])/, // \* is just a *
				/(?<string>(?<!`)(?<tick>`+)(?!`)(?:[^\n]|\n(?![ \t]*\n))*?(?<!`)\k<tick>(?!`))/,
				/(?<label>!?\[(?:\\.|[^[\]\\\n]|\[[^[\]\n]*\])*\](?=[([:]))/,
				/(?<address>(?<=\])\((?:\\.|[^()\\\n]|\([^()\n]*\))*\)|(?<!\w)(?:https?:\/\/|www\.)[^\s<>)\]]+)/,
				/(?<bold>(?<star>\*{2,3})(?![\s*])(?:\\.|[^*\\\n]|\*(?!\*))+\k<star>|(?<!\w)(?<line>_{2,3})(?![\s_])(?:\\.|[^_\\\n]|_(?!_))+\k<line>(?!\w))/,
				/(?<italic>\*(?![\s*])(?:\\.|[^*\\\n])*(?<!\s)\*(?!\*)|(?<!\w)_(?![\s_])(?:\\.|[^_\\\n]|_(?=\w))*(?<!\s)_(?!\w))/,
				/(?<deleted>(?<!~)~~(?![\s~])[^~\n]+~~(?!~))/,
			].map(({ source }) => source).join("|"), "gm"),
			hints: /\*\*[^*\s][^*\n]*\*\*|\[[^\]\n]+\]\([^)\n]+\)|^\s*[-*+] \[[ xX]\] /gm,
			sure: /^(?:#{1,6}[ \t]+\S|`{3,}|~{3,})/m, // the code blocks inside can have more hints than the Markdown around them
			kinds: { comment: "comment", heading: "keyword", rule: "comment", quote: "comment", bullet: "number", string: "string", label: "key", address: "type", bold: "literal", italic: "call", deleted: "comment" }, // group → colour
		},
	];
	const findLanguage = (name) => LANGUAGES.find((language) => language.name === name);
	const CODE_NAMES = { json: "JSON", sql: "SQL", tsql: "SQL", cs: "C#", "c#": "C#", csharp: "C#", ts: "TypeScript", tsx: "TypeScript", typescript: "TypeScript", js: "TypeScript", jsx: "TypeScript", javascript: "TypeScript", md: "Markdown", markdown: "Markdown" }; // after ``` in Markdown → name
	const findCodeLanguage = (codeName) => findLanguage(CODE_NAMES[codeName.toLowerCase()]);
	const BRACES = findLanguage("C#"); // for code with braces or semicolons but no hints

	/* ---------- Parsing ---------- */
	// Returns null for plain text
	function detectLanguage(text) {
		const sample = text.slice(0, 20_000);
		const certain = LANGUAGES.find(({ sure }) => sure?.test(sample));
		if (certain) return certain;
		let best = null;
		let bestScore = 0;
		for (const language of LANGUAGES) {
			const score = sample.match(language.hints)?.length ?? 0;
			if (score > bestScore) [best, bestScore] = [language, score];
		}
		return best ?? (/[;{}]/.test(sample) ? BRACES : null);
	}

	// The coloured parts of the text, in order: [{ from, to, kind }]
	function findTokens(text, language) {
		if (!language || text.length > HIGHLIGHT_LIMIT) return [];
		const tokens = [];
		for (const { 0: token, index, groups } of text.matchAll(language.pattern)) {
			const to = index + token.length;
			if (groups.fence) {
				tokens.push(...codeBlockTokens(groups, index, to));
				continue;
			}
			const kind = tokenKind(groups, language, text.slice(to, to + 20));
			if (kind) tokens.push({ from: index, to, kind });
		}
		return tokens;
	}

	// A Markdown code block: its ``` lines, and what's between them in the colours of its own language
	function codeBlockTokens({ fence, codeName, code, fenceEnd = "" }, from, to) {
		const codeFrom = from + fence.length;
		const inside = findTokens(code, findCodeLanguage(codeName)).map((token) => ({ ...token, from: token.from + codeFrom, to: token.to + codeFrom }));
		const tokens = [{ from, to: codeFrom, kind: "comment" }, ...inside];
		if (fenceEnd) tokens.push({ from: to - fenceEnd.length, to, kind: "comment" });
		return tokens;
	}

	function tokenKind(groups, language, after) {
		if (language.kinds) return language.kinds[Object.keys(language.kinds).find((name) => groups[name])];
		const { comment, string, number, word } = groups;
		if (comment) return "comment";
		if (string) return language.keys && /^\s*:/.test(after) ? "key" : "string";
		if (number) return "number";
		if (!word) return "";
		if (LITERALS.has(word)) return "literal";
		if (language.keywords.has(language.ignoreCase ? word.toLowerCase() : word)) return "keyword";
		if (/^\s*\(/.test(after)) return "call";
		return language.types && /^[A-Z]/.test(word) ? "type" : "";
	}

	/* ---------- Highlighting ---------- */
	const span = (className, ...children) => h("span", { className }, ...children);

	// Adds text with each run of tabs or spaces in its own span; style.css draws the arrows and dots on those
	function appendMarked(target, text) {
		for (const part of text.split(/(\t+| +)/)) {
			if (part[0] === "\t") target.append(span("white-tab", part));
			else if (part[0] === " ") target.append(span("white-space", part));
			else if (part) target.append(part);
		}
	}

	// Returns paint(from, to): that part of the text with its tokens in coloured spans.
	// Call it in order through the text. A token can be cut in two, such as a comment over several lines
	function painter(text, tokens, showSpaces = false) {
		const append = showSpaces && text.length <= HIGHLIGHT_LIMIT ? appendMarked : (target, part) => target.append(part);
		let next = 0; // the first token that isn't finished
		return (from, to) => {
			const result = document.createDocumentFragment();
			let plainFrom = from; // start of the text not added yet
			while (next < tokens.length && tokens[next].from < to) {
				const token = tokens[next];
				const start = Math.max(token.from, from);
				const end = Math.min(token.to, to);
				if (start < end) {
					const coloured = span(`syntax-${token.kind}`);
					append(coloured, text.slice(start, end));
					append(result, text.slice(plainFrom, start));
					result.append(coloured);
					plainFrom = end;
				}
				if (token.to > to) break; // the rest belongs to the next part
				next++;
			}
			append(result, text.slice(plainFrom, to));
			return result;
		};
	}

	/* ---------- Highlighted box ---------- */
	const PADDING = 12; // of the boxes, same as in style.css

	// The coloured copy that goes behind a textarea, because a textarea can't colour its own text.
	// lineUp() keeps it exactly behind the text
	function Backdrop(textarea, colours) {
		const element = h("pre", { "aria-hidden": "true" }, colours);

		function lineUp() {
			element.style.borderRightWidth = `${textarea.offsetWidth - textarea.clientWidth - 1}px`; // the scrollbar takes up room, which changes where lines wrap; less the left border
			colours.style.transform = `translate(${-textarea.scrollLeft}px, ${-textarea.scrollTop}px)`;
		}

		return { element, lineUp };
	}

	// Puts line numbers beside a textarea and colours behind it.
	// The tool fills colours with one element per line, and says when the number of lines or the scroll changes.
	// Lines can be different heights when they wrap, so places are measured from those elements
	function CodeBox(textarea, colours) {
		const backdrop = Backdrop(textarea, colours);
		const numbers = h("div", { className: "line-numbers", "aria-hidden": "true" });
		let count = 1;
		let topLine = 0; // the line at the top of the box, e.g. 2.5 is halfway through the third

		function setLineCount(lines) {
			count = lines;
			numbers.style.setProperty("--digits", Math.max(2, String(count).length));
		}

		// Where a line is, in pixels from the start of the text
		function placeOfLine(index) {
			const { top, height } = colours.children[index].getBoundingClientRect();
			return { top: top - colours.getBoundingClientRect().top, height };
		}

		// The line that's y pixels from the start of the text, with how far through it as a fraction
		function lineAt(y) {
			let first = 0;
			let last = count - 1;
			while (first < last) {
				const middle = Math.ceil((first + last) / 2);
				if (placeOfLine(middle).top <= y) first = middle;
				else last = middle - 1;
			}
			const { top, height } = placeOfLine(first);
			return first + Math.min(1, Math.max(0, (y - top) / height));
		}

		// The reverse of lineAt
		function placeAt(line) {
			const index = Math.min(Math.floor(line), count - 1);
			const { top, height } = placeOfLine(index);
			return top + Math.min(line - index, 1) * height;
		}

		// Only the lines on screen get a number
		function drawNumbers() {
			const boxTop = numbers.getBoundingClientRect().top;
			const shown = [];
			for (let index = Math.floor(lineAt(textarea.scrollTop - PADDING)); index < count; index++) {
				const top = colours.children[index].getBoundingClientRect().top - boxTop;
				if (top > numbers.clientHeight) break;
				const number = h("div", null, index + 1);
				number.style.top = `${top}px`;
				shown.push(number);
			}
			numbers.replaceChildren(...shown);
		}

		function followScroll() {
			backdrop.lineUp();
			if (!textarea.clientHeight) return; // hidden
			topLine = lineAt(textarea.scrollTop);
			drawNumbers();
		}

		// Puts the same line back at the top after the text has changed shape
		function keepPlace() {
			if (!textarea.clientHeight) return;
			textarea.scrollTop = placeAt(topLine);
			followScroll();
		}

		colours.replaceChildren(h("div", null, "\n"));
		setLineCount(1);
		return {
			element: h("div", { className: "text-box" }, numbers, h("div", { className: "code" }, backdrop.element, textarea)),
			setLineCount,
			placeOfLine,
			lineAt,
			placeAt,
			followScroll,
			keepPlace,
		};
	}

	// A CodeBox that fills in its own lines and keeps up with scrolling and resizing. After the text changes, call show();
	// after its shape changes, reshaped(), with how many times bigger the text is than before
	function LineBox(textarea) {
		const colours = h("div");
		const codeBox = CodeBox(textarea, colours);

		// Without a language the text has no colours. showSpaces draws tabs and spaces
		function show(language, showSpaces) {
			const text = textarea.value;
			const lines = text.split("\n");
			const paint = painter(text, language ? findTokens(text, language) : [], showSpaces);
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

		function reshaped(ratio = 1) {
			textarea.scrollLeft *= ratio;
			codeBox.keepPlace();
		}

		textarea.addEventListener("scroll", codeBox.followScroll);
		new ResizeObserver(codeBox.followScroll).observe(textarea); // hidden boxes can lose their scroll, so line up again when shown
		return { element: codeBox.element, followScroll: codeBox.followScroll, show, reshaped };
	}

	window.parser = { findLanguage, findCodeLanguage, detectLanguage, findTokens, painter, CodeBox, LineBox };
})();
