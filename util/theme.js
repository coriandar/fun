// Colour themes, shared by all tools and remembered after the tab is closed. The colours of each are in style.css.
// ThemePicker() returns the list for the menu; onTheme(listener) is for tools that draw with the colours themselves
(() => {
	const { MENU, h, readStored, writeStored } = window.app;
	const STORAGE_KEY = "theme";
	const THEMES = MENU.themes; // the first is the default. To add a theme, add its name there and its colours to style.css

	const listeners = []; // called after the colours change
	const onTheme = (listener) => listeners.push(listener);
	const stored = readStored("localStorage", STORAGE_KEY);
	let theme = THEMES.includes(stored) ? stored : THEMES[0];
	document.documentElement.dataset.theme = theme;

	function setTheme(name) {
		theme = name;
		document.documentElement.dataset.theme = name;
		listeners.forEach((listener) => listener());
		writeStored("localStorage", STORAGE_KEY, name);
	}

	/* ---------- Components: data in, elements out ---------- */
	function ThemePicker() {
		const buttons = THEMES.map((name) => h("button", { type: "button", onClick: () => { setTheme(name); showCurrent(); } }, name));
		const showCurrent = () => buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(THEMES[i] === theme)));
		showCurrent();
		return h("div", { className: "themes", role: "group", "aria-label": "Theme" }, h("p", null, "Theme"), buttons);
	}

	window.theme = { ThemePicker, onTheme };
})();
