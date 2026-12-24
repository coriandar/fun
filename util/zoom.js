// Zoom for the text boxes, shared by the tools through window.zoom. Load it before them.
// ZoomControl() returns the buttons; onZoom(listener) is for tools that need to adjust when the text size changes
(() => {
	const ZOOM = { fit: 100, step: 5, min: 25, max: 300, key: "zoom" }; // percent; fit is the normal text size

	/* ---------- Zoom: text size in percent, shared by all tools and workspaces, and remembered after the tab is closed ---------- */
	const listeners = []; // called with how many times bigger the text is than before
	const onZoom = (listener) => listeners.push(listener);
	let zoom = ZOOM.fit;
	try {
		setZoom(Number(localStorage.getItem(ZOOM.key)) || ZOOM.fit);
	} catch {
		// Storage is blocked: use the default
	}

	function setZoom(percent) {
		const before = zoom;
		zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(percent)));
		document.documentElement.style.setProperty("--zoom", zoom / 100);
		listeners.forEach((listener) => listener(zoom / before));
		try {
			localStorage.setItem(ZOOM.key, zoom);
		} catch {
			// Storage is full or blocked: it just won't be remembered
		}
	}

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
	// 100% - + FIT, where the number can be clicked and typed over
	function ZoomControl() {
		const number = h("input", {
			value: `${zoom}%`,
			inputMode: "numeric",
			autocomplete: "off",
			title: "Click to type a zoom",
			"aria-label": "Zoom percent",
			onFocus: () => number.select(),
			onChange: () => {
				const typed = parseFloat(number.value);
				if (typed > 0) setZoom(typed);
				number.value = `${zoom}%`; // also puts the old number back if it wasn't one
			},
			onKeyDown: (e) => {
				if (e.key === "Escape") number.value = `${zoom}%`;
				if (e.key === "Enter" || e.key === "Escape") number.blur();
			},
		});
		onZoom(() => { number.value = `${zoom}%`; });
		const ZoomButton = (label, name, onClick) => h("button", { type: "button", title: name, "aria-label": name, onClick }, label);
		return h("div", { className: "zoom" },
			number,
			ZoomButton("-", "Zoom out", () => setZoom(zoom - ZOOM.step)),
			ZoomButton("+", "Zoom in", () => setZoom(zoom + ZOOM.step)),
			ZoomButton("FIT", "Fit: zoom to 100%", () => setZoom(ZOOM.fit))
		);
	}

	window.zoom = { ZoomControl, onZoom };
})();
