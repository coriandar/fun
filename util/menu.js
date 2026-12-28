// The menu: the button at the top left that opens the list of tools, themes and settings, workspace buttons 1 to 9, and the tool's own buttons.
// app.js makes it with Menu() and tells it what to show
(() => {
	const { h } = window.app;
	const { ThemePicker } = window.theme;
	const { SettingList } = window.settings;

	function WorkspaceButton(number, onWorkspace) {
		return h("button", { type: "button", onClick: () => onWorkspace(number) }, number);
	}

	// They look faded on their default
	function OptionButton(option) {
		const button = h("button", { type: "button", onClick: toggle }, option.label);
		function update() {
			button.title = option.title();
			button.setAttribute("aria-pressed", String(option.isChanged()));
		}
		function toggle() {
			option.toggle();
			update();
		}
		update();
		return button;
	}

	// tools is every tool, workspaces is how many there are, and onWorkspace(number) opens one
	function Menu({ tools, workspaces, onWorkspace }) {
		// The browser opens and closes the popover: the button, Escape or a click outside
		const links = h("div");
		const list = h("div", { className: "menu-list", popover: "auto" },
			h("div", { role: "group", "aria-label": "Tool" }, h("p", null, "Tool"), links),
			ThemePicker(),
			SettingList()
		);
		// Holds every tool's name, one on top of the other with only the current one visible, so it's always as wide as the longest
		const names = tools.map(({ name }) => h("span", null, name));
		const button = h("button", { type: "button", className: "menu-button", title: "Choose a tool", popoverTargetElement: list }, names);
		const workspaceButtons = Array.from({ length: workspaces }, (_, i) => WorkspaceButton(i + 1, onWorkspace));
		// Every tool's own buttons, also on top of each other, so the workspace buttons stay in the same place
		const options = tools.map((tool) => h("div", null, (tool.options ?? []).map((option) => (option instanceof Node ? option : OptionButton(option)))));
		const toolbar = h("div", { className: "toolbar" }, h("div", { className: "workspaces" }, workspaceButtons), h("div", { className: "options" }, options));

		function ToolLink({ id, name }, isCurrent) {
			return h("a", { href: `#${id}`, onClick: () => list.hidePopover(), ...(isCurrent && { "aria-current": "page" }) }, name);
		}

		function show(tool, workspace) {
			names.forEach((name, i) => name.classList.toggle("current", tools[i] === tool));
			links.replaceChildren(...tools.map((other) => ToolLink(other, other === tool)));
			options.forEach((group, i) => group.classList.toggle("current", tools[i] === tool));
			showWorkspaces(tool, workspace);
		}

		// Empty workspaces look disabled but can still be opened
		function showWorkspaces(tool, workspace) {
			workspaceButtons.forEach((button, i) => {
				const number = i + 1;
				const empty = !tool.hasContent(number);
				button.classList.toggle("empty", empty);
				button.setAttribute("aria-label", `Workspace ${number}${empty ? ", empty" : ""}`);
				button.setAttribute("aria-pressed", String(number === workspace));
			});
		}

		return { elements: [button, list, toolbar], show, showWorkspaces };
	}

	window.menu = { Menu };
})();
