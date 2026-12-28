// Zoom for the text boxes, shared by the tools through window.zoom.
// ZoomControl() returns the buttons; onZoom(listener) is for tools that need to adjust when the text size changes
(() => {
	const { h, readStored, writeStored } = window.app;
	const ZOOM = { fit: 100, step: 5, min: 25, max: 300, key: "zoom" }; // percent; fit is the normal text size

	/* ---------- Zoom: text size in percent, shared by all tools and workspaces, and remembered after the tab is closed ---------- */
	const listeners = []; // called with how many times bigger the text is than before
	const onZoom = (listener) => listeners.push(listener);
	let zoom = ZOOM.fit;
	setZoom(Number(readStored("localStorage", ZOOM.key)) || ZOOM.fit);

	function setZoom(percent) {
		const before = zoom;
		zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, Math.round(percent)));
		document.documentElement.style.setProperty("--zoom", zoom / 100);
		listeners.forEach((listener) => listener(zoom / before));
		writeStored("localStorage", ZOOM.key, zoom);
	}

	/* ---------- Components: data in, elements out ---------- */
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
