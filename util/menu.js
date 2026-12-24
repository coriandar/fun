// Lists every registered tool in a popover, with workspace buttons 1 to 9, and shows the chosen one in #app.
// A tool adds itself with: (window.devTools ??= []).push({ id, name, render, hasContent, options })
// where render(number) returns the tool's element for that workspace
// and hasContent(number) says whether it has anything in it.
// options are the tool's own buttons after 1 to 9: [{ label, title(), isChanged(), toggle() }]. They look faded on their default.
// The chosen tool is kept in the address, e.g. #json
(() => {
	const WORKSPACES = 9;
	const STORAGE_KEY = "workspace";
	const tools = window.devTools ?? [];
	const app = document.getElementById("app");
	const views = new Map(); // tool id and workspace → its element, built once so switching keeps what was typed

	// The browser opens and closes the popover: the button, Escape or a click outside
	const list = document.createElement("div");
	list.className = "menu-list";
	list.popover = "auto";

	const button = document.createElement("button");
	button.type = "button";
	button.title = "Choose a tool";
	button.popoverTargetElement = list;

	const workspaceButtons = document.createElement("div");
	workspaceButtons.className = "workspaces";

	const options = document.createElement("div");
	options.className = "options";

	const toolbar = document.createElement("div");
	toolbar.className = "toolbar";
	toolbar.append(workspaceButtons, options);

	document.getElementById("menu").append(button, list, toolbar);

	/* ---------- State ---------- */
	const currentTool = () => tools.find(({ id }) => id === location.hash.slice(1)) ?? tools[0];
	let workspace = loadWorkspace(); // 1 to 9, shared by all tools

	// Kept for this tab only, so a refresh opens the same one
	function loadWorkspace() {
		try {
			const number = Number(sessionStorage.getItem(STORAGE_KEY));
			return number >= 1 && number <= WORKSPACES ? number : 1;
		} catch {
			return 1;
		}
	}

	function openWorkspace(number) {
		workspace = number;
		render();
		try {
			sessionStorage.setItem(STORAGE_KEY, number);
		} catch {
			// Storage is full or blocked: a refresh goes back to an earlier workspace
		}
	}

	/* ---------- Components: data in, elements out ---------- */
	function ToolLink({ id, name }, isCurrent) {
		const link = document.createElement("a");
		link.href = `#${id}`;
		link.textContent = name;
		if (isCurrent) link.setAttribute("aria-current", "page");
		link.addEventListener("click", () => list.hidePopover());
		return link;
	}

	function WorkspaceButton(number) {
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = number;
		button.addEventListener("click", () => openWorkspace(number));
		return button;
	}

	function OptionButton(option) {
		const button = document.createElement("button");
		button.type = "button";
		button.textContent = option.label;
		const update = () => {
			button.title = option.title();
			button.setAttribute("aria-pressed", String(option.isChanged()));
		};
		button.addEventListener("click", () => {
			option.toggle();
			update();
		});
		update();
		return button;
	}

	/* ---------- Rendering ---------- */
	function viewOf(tool) {
		const key = `${tool.id}-${workspace}`;
		if (!views.has(key)) views.set(key, tool.render(workspace));
		return views.get(key);
	}

	// Empty workspaces look disabled but can still be opened
	function updateWorkspaceButtons() {
		const tool = currentTool();
		[...workspaceButtons.children].forEach((button, i) => {
			const number = i + 1;
			const empty = !tool.hasContent(number);
			button.classList.toggle("empty", empty);
			button.setAttribute("aria-label", `Workspace ${number}${empty ? ", empty" : ""}`);
			button.setAttribute("aria-pressed", String(number === workspace));
		});
	}

	function render() {
		const current = currentTool();
		if (!current) return; // no tools registered
		button.textContent = current.name;
		list.replaceChildren(...tools.map((tool) => ToolLink(tool, tool === current)));
		app.replaceChildren(viewOf(current));
		updateWorkspaceButtons();
		options.replaceChildren(...(current.options ?? []).map(OptionButton));
		document.title = current.name;
	}

	workspaceButtons.append(...Array.from({ length: WORKSPACES }, (_, i) => WorkspaceButton(i + 1)));
	window.addEventListener("hashchange", render);
	app.addEventListener("input", updateWorkspaceButtons); // runs after the tool has handled the typing itself
	render();
})();
