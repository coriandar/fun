// Syntax highlighting for JSON, SQL, C# and TypeScript, and line numbers, shared by the tools through window.parser.
// Load it before them. The colours are in styles.css, as --syntax-key and so on
(() => {
	const HIGHLIGHT_LIMIT = 200_000; // characters; longer text gets no colours so typing doesn't lag

	/* ---------- Languages ---------- */
	const words = (list) => new Set(list.trim().split(/\s+/));
	const LITERALS = words("true false null undefined NULL");

	// pattern: named groups say what each token is; anything unmatched, or matched as "plain", gets no colour.
	// hints: text typical of the language. The language with the most hints wins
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
	];
	const BRACES = LANGUAGES.find(({ name }) => name === "C#"); // for code with braces or semicolons but no hints

	/* ---------- Parsing ---------- */
	// Returns null for plain text
	function detectLanguage(text) {
		const sample = text.slice(0, 20_000);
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
			const kind = tokenKind(groups, language, text.slice(to, to + 20));
			if (kind) tokens.push({ from: index, to, kind });
		}
		return tokens;
	}

	function tokenKind({ comment, string, number, word }, language, after) {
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
	function span(className, text) {
		const node = document.createElement("span");
		node.className = className;
		node.append(text);
		return node;
	}

	// Adds text with each run of tabs or spaces in its own span; styles.css draws the arrows and dots on those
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
					const coloured = span(`syntax-${token.kind}`, "");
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

	/* ---------- Line numbers ---------- */
	// Goes just before a .code box. Tell it when the number of lines or the scroll changes
	function LineNumbers() {
		const numbers = document.createElement("div");
		const element = document.createElement("div");
		element.className = "line-numbers";
		element.setAttribute("aria-hidden", "true");
		element.append(numbers);
		let shown = 0;

		function setCount(count) {
			if (count === shown) return;
			shown = count;
			numbers.textContent = Array.from({ length: count }, (_, i) => i + 1).join("\n");
			element.style.setProperty("--digits", Math.max(2, String(count).length));
		}

		function setScroll(top) {
			numbers.style.transform = `translateY(${-top}px)`;
		}

		setCount(1);
		return { element, setCount, setScroll };
	}

	window.parser = { LANGUAGES, detectLanguage, findTokens, painter, LineNumbers };
})();
