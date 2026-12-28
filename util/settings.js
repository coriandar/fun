// Settings, shared by all tools and remembered after the tab is closed.
// SettingList() returns the list for the menu; onWrap(listener) is for tools that need to adjust when word wrap is switched
(() => {
	const { h, Option } = window.app;

	const listeners = []; // called after the text has changed shape
	const onWrap = (listener) => listeners.push(listener);

	const wrapOption = Option({
		label: "Word wrap",
		key: "word-wrap",
		values: ["on", "off"],
		titles: ["Long lines wrap. Click to switch off", "Long lines scroll sideways. Click to switch on"],
		onChange: (isOff) => {
			document.documentElement.classList.toggle("wrap", !isOff); // style.css does the wrapping
			listeners.forEach((listener) => listener());
		},
	});

	/* ---------- Components: data in, elements out ---------- */
	function Toggle(option) {
		const state = h("span", { "aria-hidden": "true" }); // aria-pressed already says it
		const button = h("button", { type: "button", className: "setting", onClick: () => { option.toggle(); update(); } }, option.label, state);
		function update() {
			const isOn = !option.isChanged();
			state.textContent = isOn ? "On" : "Off";
			button.title = option.title();
			button.setAttribute("aria-pressed", String(isOn));
		}
		update();
		return button;
	}

	function SettingList() {
		return h("div", { role: "group", "aria-label": "Setting" }, h("p", null, "Setting"), Toggle(wrapOption));
	}

	window.settings = { SettingList, onWrap };
})();
