import { el } from "./util.js";

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 10;
const READABLE_ZOOM = 0.6; // fitted smaller than this, the text is too small to read (phones)

// The base view in the middle of the page. It holds the screens (rank.js, tournament.js), shows one at a
// time, and pans and zooms it.
// Mouse: wheel zooms, right- or middle-drag pans. Trackpad: two fingers pan, pinch zooms.
// Touchscreen: one finger pans, two fingers pan and pinch together.
// onChange: the view moved or was zoomed.
export function createViewport(root, { onChange }) {
	const screens = [];
	let current = null; // the screen showing
	let overlay = null; // sits over the screen and doesn't move with it (the seeding list)

	root.classList.add("viewport");

	const canPan = () => !!current?.canPan();
	const ready = (e) => canPan() && !!current.view && !overlay?.contains(e.target);
	const local = (x, y) => {
		const box = root.getBoundingClientRect();
		return [x - box.left, y - box.top];
	};

	/* ---------- Screens ---------- */
	// canPan: whether it pans right now. centre: fit it in the middle, not at the top.
	// focus: gives the element to open on when the whole screen would be too small to read fitted
	// Every screen stays on the page, hidden until it's shown, and keeps its own pan and zoom
	function addScreen(id, { canPan, centre = false, focus = null }) {
		const element = el("div", "screen");
		element.id = id;
		element.hidden = true;
		root.append(element);
		sizer.observe(element);
		const screen = { element, canPan, centre, focus, view: null }; // view: { x, y, s, fitted }
		screens.push(screen);
		return screen;
	}

	function show(screen, newOverlay = null) {
		current = screen;
		screens.forEach((s) => (s.element.hidden = s !== screen));
		overlay?.remove();
		overlay = newOverlay;
		if (overlay) root.append(overlay);
		root.classList.toggle("pan", canPan());
		apply();
	}

	// Back to the starting view
	function reset(screen) {
		screen.view = null;
		if (screen !== current) return; // fitted when it's shown
		root.classList.toggle("pan", canPan());
		apply();
		requestAnimationFrame(start);
	}

	/* ---------- View ---------- */
	function apply() {
		const { element, view } = current;
		element.style.transform = canPan() && view ? `translate(${view.x}px, ${view.y}px) scale(${view.s})` : "";
		onChange();
	}

	function setView(x, y, s, fitted = false) {
		current.view = { x, y, s, fitted };
		apply();
	}

	function fit() {
		if (!canPan()) return;
		const vw = root.clientWidth;
		const vh = root.clientHeight;
		const w = current.element.offsetWidth;
		const h = current.element.offsetHeight;
		if (!vw || !w || !h) return; // nothing to show yet
		const s = Math.min(1, vw / w, vh / h);
		setView((vw - w * s) / 2, current.centre ? Math.max(0, (vh - h * s) / 2) : 0, s, true);
	}

	// The starting view: everything fitted or, when that's too small to read, full size around the focus
	function start() {
		fit();
		if (!canPan() || !current.view || current.view.s >= READABLE_ZOOM) return;
		const target = current.focus?.();
		if (!target) return;
		const { x, y, s } = current.view;
		const box = target.getBoundingClientRect();
		const [midX, midY] = local(box.left + box.width / 2, box.top + box.height / 2);
		// Centred on the target, but not past the screen's edges
		const place = (mid, size, room) => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, room / 2 - mid)));
		setView(
			place((midX - x) / s, current.element.offsetWidth, root.clientWidth),
			place((midY - y) / s, current.element.offsetHeight, root.clientHeight),
			1
		);
	}

	function moveTo(x, y) {
		setView(x, y, current.view.s);
	}

	// Scales so that the spot at [fromX, fromY] in the view `from` ends up at [toX, toY]
	function scaleTo(scale, from, [fromX, fromY], [toX, toY] = [fromX, fromY]) {
		const s = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
		const k = s / from.s;
		setView(toX - (fromX - from.x) * k, toY - (fromY - from.y) * k, s);
	}

	function zoom(factor, at = [root.clientWidth / 2, root.clientHeight / 2]) {
		if (canPan() && current.view) scaleTo(current.view.s * factor, current.view, at);
	}

	// Stays fitted while the window or the screen changes size, until you pan or zoom yourself
	const sizer = new ResizeObserver(() => {
		if (!canPan()) return;
		if (!current.view) start();
		else if (current.view.fitted) fit();
	});
	sizer.observe(root);

	/* ---------- Wheel and trackpad ---------- */
	const isTrackpad = (e) => {
		if (e.deltaMode !== 0) return false; // scrolling by lines/pages: a mouse wheel
		if (e.deltaX !== 0) return true; // sideways scrolling: a trackpad
		if (e.wheelDeltaY) return e.wheelDeltaY === -3 * e.deltaY || e.wheelDeltaY % 120 !== 0; // wheel notches are 120
		return true; // pixel scrolling with no notch info: a trackpad
	};
	let trackpad = false; // kept for one continuous scroll so it doesn't flip midway
	let wheelAt = 0;
	root.addEventListener("wheel", (e) => {
		if (!ready(e)) return;
		e.preventDefault();
		const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY; // lines → pixels (Firefox)
		if (e.ctrlKey) return zoom(Math.exp(-dy * 0.01), local(e.clientX, e.clientY)); // pinch (or Ctrl+wheel)
		if (e.timeStamp - wheelAt > 250) trackpad = isTrackpad(e);
		wheelAt = e.timeStamp;
		if (trackpad) moveTo(current.view.x - e.deltaX, current.view.y - dy);
		else zoom(Math.exp(-dy * 0.0015), local(e.clientX, e.clientY));
	}, { passive: false });

	/* ---------- Mouse drag and touch ---------- */
	let drag = null; // right- or middle-button drag; the left button still opens matches and drags cards
	let moved = false; // the last drag moved: swallow the click that ends it
	const touches = new Map(); // pointerId → [clientX, clientY]
	let pinch = null; // the first two fingers, and the view when they went down
	let slide = null; // one finger: where it went down, the view then, and whether it has moved
	let swallowClick = false; // the touch panned or pinched: don't let lifting it tap a match or card

	const fingers = () => {
		const [a, b] = touches.values();
		return { mid: local((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1 };
	};
	const startPinch = () => {
		slide = null;
		pinch = { ...fingers(), view: current.view };
	};
	const startSlide = (moving) => {
		const [[x, y]] = touches.values();
		slide = { x, y, view: current.view, moving };
	};
	const slideTo = (x, y) => {
		if (root.querySelector(".touch-dragging")) return (slide = null); // a held card was picked up: carrying it
		const dx = x - slide.x;
		const dy = y - slide.y;
		if (!slide.moving && Math.hypot(dx, dy) <= 10) return; // still a tap or a hold
		slide.moving = true;
		swallowClick = true;
		moveTo(slide.view.x + dx, slide.view.y + dy);
	};

	root.addEventListener("pointerdown", (e) => {
		if (touches.size === 0) swallowClick = false;
		if (!ready(e)) return;
		if (e.pointerType === "touch") {
			touches.set(e.pointerId, [e.clientX, e.clientY]);
			if (touches.size < 2) return startSlide(false);
			startPinch();
			swallowClick = true;
		} else if (e.button === 1 || e.button === 2) {
			e.preventDefault();
			drag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, view: current.view };
			moved = false;
			root.setPointerCapture(e.pointerId);
		} else return;
		root.classList.add("panning");
	});

	root.addEventListener("pointermove", (e) => {
		if (drag?.id === e.pointerId) {
			const dx = e.clientX - drag.startX;
			const dy = e.clientY - drag.startY;
			if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
			moveTo(drag.view.x + dx, drag.view.y + dy);
		} else if (touches.has(e.pointerId)) {
			touches.set(e.pointerId, [e.clientX, e.clientY]);
			if (slide) slideTo(e.clientX, e.clientY);
			if (!pinch) return;
			const { mid, dist } = fingers();
			scaleTo((pinch.view.s * dist) / pinch.dist, pinch.view, pinch.mid, mid);
		}
	});

	const lift = (e) => {
		if (drag?.id === e.pointerId) drag = null;
		if (touches.delete(e.pointerId)) {
			if (touches.size >= 2) startPinch(); // still two fingers down: carry on from here
			else pinch = slide = null;
			if (touches.size === 1) startSlide(true); // one finger left after a pinch: it pans
		}
		if (!drag && touches.size === 0) root.classList.remove("panning");
	};
	root.addEventListener("pointerup", lift);
	root.addEventListener("pointercancel", lift);

	root.addEventListener("click", (e) => {
		if (!swallowClick) return;
		e.preventDefault();
		e.stopPropagation();
	}, true);
	// No right-click menu, no middle-click autoscroll, and a middle-drag over ▶ doesn't open the link
	root.addEventListener("contextmenu", (e) => { if (ready(e)) e.preventDefault(); });
	root.addEventListener("mousedown", (e) => { if (e.button === 1 && ready(e)) e.preventDefault(); });
	root.addEventListener("auxclick", (e) => { if (moved && ready(e)) e.preventDefault(); });

	/* ---------- Safari: its own pinch events, instead of zooming the page ---------- */
	let gestureScale = 1;
	root.addEventListener("gesturestart", (e) => {
		if (!canPan()) return;
		e.preventDefault();
		gestureScale = 1;
	});
	root.addEventListener("gesturechange", (e) => {
		if (!canPan()) return;
		e.preventDefault();
		if (touches.size) return; // a touchscreen: the finger tracking above does it
		zoom(e.scale / gestureScale, local(e.clientX, e.clientY));
		gestureScale = e.scale;
	});
	root.addEventListener("gestureend", (e) => { if (canPan()) e.preventDefault(); });

	return { addScreen, show, reset, fit, zoom, getZoom: () => current?.view?.s };
}
