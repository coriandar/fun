// Starts everything: index.html only loads this file, and this loads the others, holds the code they share
// through window.app, and controls what's shown in #app
(() => {
	// The order of the menu: move the names around to change it.
	// The first tool is the one that opens at the start, and the first theme is the default
	const MENU = {
		tools: ["compare", "json", "markdown", "text", "links"],
		themes: ["rosepine", "matcha", "tokyonight", "solarized", "purple"],
	};

	// Loaded in this order, as some need the ones before them. To add a tool, add its file here and its id to MENU
	const FILES = ["theme.js", "settings.js", "parser.js", "zoom.js", "json.js", "compare.js", "markdown.js", "text.js", "links.js", "menu.js", "vim.js"];
	const WORKSPACES = 9;
	const STORAGE_KEY = "workspace";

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

	function TextBox(label, props) {
		return h("textarea", { placeholder: label, "aria-label": label, onKeyDown: editKeys, ...props });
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

	/* ---------- Storage: area is "localStorage", or "sessionStorage" for this tab only ---------- */
	// Returns null if there's nothing saved or storage is blocked
	function readStored(area, key) {
		try {
			return window[area].getItem(key);
		} catch {
			return null;
		}
	}

	function writeStored(area, key, value) {
		try {
			window[area].setItem(key, value);
		} catch {
			// Storage is full or blocked: it just won't be remembered
		}
	}

	// A tool's saved text, for this tab only: an object per workspace, where fields are the names of its texts.
	// Each workspace adds its number to the key, e.g. json-1
	function SavedText(key, fields) {
		const filled = new Map(); // workspace number → whether it has text; right even when the text is too big to store
		const storageKey = (number) => `${key}-${number}`;
		const hasText = (saved) => Boolean(saved && fields.some((field) => saved[field].trim()));
		const hasContent = (number) => filled.get(number) ?? hasText(load(number));

		function load(number) {
			try {
				return JSON.parse(sessionStorage.getItem(storageKey(number)));
			} catch {
				return null;
			}
		}

		function store(number, saved) {
			filled.set(number, hasText(saved));
			try {
				sessionStorage.removeItem(storageKey(number)); // if the new text is too big to store, don't bring back older text
				sessionStorage.setItem(storageKey(number), JSON.stringify(saved));
			} catch {
				// Too big or storage is blocked: everything still works, it just won't survive a refresh
			}
		}

		return { load, store, hasContent };
	}

	/* ---------- Options: the menu shows these as buttons after 1 to 9 ---------- */
	// A choice between two that's remembered after the tab is closed. values and titles are [default, changed];
	// onChange(isChanged) also runs once at the start
	function Option({ label, key, values, titles, onChange = () => {} }) {
		let changed = readStored("localStorage", key) === values[1];
		onChange(changed);
		return {
			label,
			title: () => titles[Number(changed)],
			isChanged: () => changed,
			toggle() {
				changed = !changed;
				onChange(changed);
				writeStored("localStorage", key, values[Number(changed)]);
			},
		};
	}

	/* ---------- Tools ---------- */
	// Each tool adds itself with addTool({ id, name, render, hasContent, options })
	// where render(number) returns the tool's element for that workspace
	// and hasContent(number) says whether it has anything in it.
	// options are the tool's own buttons, made with Option(), or elements of its own.
	// onShow(number), if it has one, runs when one of its workspaces is opened
	const tools = [];
	const addTool = (tool) => tools.push(tool);

	// The chosen tool is kept in the address, e.g. #json
	const currentTool = () => tools.find(({ id }) => id === location.hash.slice(1)) ?? tools[0];
	let workspace = loadWorkspace(); // 1 to 9, shared by all tools

	// Kept for this tab only, so a refresh opens the same one
	function loadWorkspace() {
		const number = Number(readStored("sessionStorage", STORAGE_KEY));
		return number >= 1 && number <= WORKSPACES ? number : 1;
	}

	/* ---------- Rendering ---------- */
	const views = new Map(); // tool id and workspace → its element, built once so switching keeps what was typed

	function viewOf(tool) {
		const key = `${tool.id}-${workspace}`;
		if (!views.has(key)) views.set(key, tool.render(workspace));
		return views.get(key);
	}

	// Runs once the other files have loaded
	function start() {
		if (!tools.length) return;
		const place = ({ id }) => (MENU.tools.includes(id) ? MENU.tools.indexOf(id) : MENU.tools.length); // not listed: last
		tools.sort((a, b) => place(a) - place(b));
		const main = document.getElementById("app");
		const menu = window.menu.Menu({ tools, workspaces: WORKSPACES, onWorkspace: openWorkspace });
		document.getElementById("menu").append(...menu.elements);

		function render() {
			const tool = currentTool();
			main.replaceChildren(viewOf(tool));
			tool.onShow?.(workspace);
			menu.show(tool, workspace);
		}

		function openWorkspace(number) {
			workspace = number;
			render();
			writeStored("sessionStorage", STORAGE_KEY, number);
		}

		window.addEventListener("hashchange", render);
		main.addEventListener("input", () => menu.showWorkspaces(currentTool(), workspace)); // runs after the tool has handled the typing itself
		render();
	}

	/* ---------- Loading ---------- */
	// Script tags rather than import, which browsers block when index.html is opened straight from disk
	function load(file) {
		return new Promise((resolve) => {
			// async: false runs them in order. After an error the rest still start; the browser logs which file failed
			document.head.append(h("script", { src: file, async: false, onLoad: resolve, onError: resolve }));
		});
	}

	window.app = { MENU, h, TextBox, readStored, writeStored, SavedText, Option, addTool };
	Promise.all(FILES.map(load)).then(start);
})();
