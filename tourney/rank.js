import { TIERS, button, el } from "./util.js";

const HOLD_MS = 300; // touch: hold a card this long to pick it up
const BLANK_DRAG_IMAGE = Object.assign(new Image(), { src: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" });

// The rank screen: the tiers and the Unranked box, dragging cards between them, and Pan mode.
// app is what it needs from app.js: isLocked(), save() and rankRandom().
export function createRankScreen(viewport, app) {
	/* ---------- Elements ---------- */
	const pool = Dropzone();
	pool.id = "pool";
	const tierZones = Object.fromEntries(TIERS.map((tier) => [tier, Dropzone()]));
	const zones = [...Object.values(tierZones), pool];

	function TierRow(tier) {
		const row = el("div", "tier");
		row.dataset.tier = tier;
		row.append(el("div", "label", tier), tierZones[tier]);
		return row;
	}

	const tiers = el("section");
	tiers.id = "tiers";
	tiers.append(...TIERS.map(TierRow));

	const poolWrap = el("section");
	poolWrap.id = "pool-wrap";
	// Shown over the box while it's blurred
	const rankBtn = button("Rank", "purple", app.rankRandom);
	rankBtn.id = "rank-random";
	poolWrap.append(pool, rankBtn);
	// Nothing left to rank: it says Blurred, and does nothing
	function updateRankBtn() {
		const empty = !pool.querySelector(".card");
		rankBtn.textContent = empty ? "Blurred" : "Rank";
		rankBtn.title = empty ? "No unranked cards left" : "Rank a random unranked card";
		rankBtn.disabled = empty;
	}
	new MutationObserver(updateRankBtn).observe(pool, { childList: true });
	updateRankBtn();

	const isPanning = () => document.body.classList.contains("pan-board");
	const screen = viewport.addScreen("rank-screen", { canPan: isPanning });
	screen.element.append(tiers, poolWrap);

	/* ---------- Dragging cards ---------- */
	let dragged = null; // the card being moved
	let touch = null; // a finger on a card: { card, x, y, startX, startY, active, timer, scroll }

	const clearOver = () => zones.forEach((zone) => zone.classList.remove("over"));

	function getInsertBefore(zone, x, y) {
		return [...zone.querySelectorAll(".card:not(.dragging)")].find((card) => {
			const box = card.getBoundingClientRect();
			return y < box.top || (y <= box.bottom && x < box.left + box.width / 2);
		}) ?? null;
	}

	function moveDraggedTo(zone, x, y) {
		const before = getInsertBefore(zone, x, y);
		if (before) {
			if (before !== dragged.nextSibling) zone.insertBefore(dragged, before);
		} else if (zone.lastElementChild !== dragged) {
			zone.appendChild(dragged);
		}
	}

	function Dropzone() {
		const zone = el("div", "dropzone");
		zone.addEventListener("dragover", (e) => {
			if (!dragged) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = "move";
			zone.classList.add("over");
			moveDraggedTo(zone, e.clientX, e.clientY);
		});
		zone.addEventListener("dragleave", (e) => {
			if (!zone.contains(e.relatedTarget)) zone.classList.remove("over");
		});
		zone.addEventListener("drop", (e) => {
			e.preventDefault();
			zone.classList.remove("over");
			// Save here too: some browsers skip "dragend" when the card was moved during the drag.
			if (dragged) dragged.classList.remove("dragging");
			app.save();
		});
		return zone;
	}

	// Every card on this screen gets this, for mouse and touch
	function makeDraggable(card) {
		card.addEventListener("dragstart", (e) => {
			if (app.isLocked() || touch) {
				e.preventDefault(); // tier list is locked once finished
				return;
			}
			dragged = card;
			e.dataTransfer.effectAllowed = "move";
			e.dataTransfer.setData("text/plain", card.dataset.name);
			e.dataTransfer.setDragImage(BLANK_DRAG_IMAGE, 0, 0); // no picture under the cursor — the card shows in the row
			requestAnimationFrame(() => card.classList.add("dragging"));
		});
		card.addEventListener("dragend", () => {
			card.classList.remove("dragging");
			dragged = null;
			clearOver();
			app.save();
		});

		card.addEventListener("touchstart", (e) => {
			if (app.isLocked() || e.touches.length !== 1) return; // holding its ✎ or ▶ picks it up too: they fill much of a small card
			const { clientX: x, clientY: y } = e.touches[0];
			cancelTouch();
			touch = { card, x, y, startX: x, startY: y, active: false, scroll: 0 };
			touch.timer = setTimeout(() => {
				touch.active = true;
				dragged = card;
				card.classList.add("dragging", "touch-dragging");
				navigator.vibrate?.(25);
			}, HOLD_MS);
		}, { passive: true });

		card.addEventListener("touchmove", (e) => {
			if (touch?.card !== card) return;
			touch.x = e.touches[0].clientX;
			touch.y = e.touches[0].clientY;
			if (!touch.active) {
				// Moved before the hold finished: it's a scroll, not a drag
				if (Math.hypot(touch.x - touch.startX, touch.y - touch.startY) > 10) cancelTouch();
				return;
			}
			e.preventDefault(); // no page scroll while carrying a card
			followFinger();
			if (!touch.scroll) scrollAtEdge();
		}, { passive: false });

		const end = (e) => {
			if (touch?.card !== card) return;
			const wasActive = touch.active;
			cancelTouch();
			if (!wasActive) return;
			if (e.cancelable) e.preventDefault(); // no click after the drop
			app.save();
		};
		card.addEventListener("touchend", end);
		card.addEventListener("touchcancel", end);
		// Holding a card: no phone menu (copy / open link…) — the hold picks it up instead
		card.addEventListener("contextmenu", (e) => { if (!app.isLocked()) e.preventDefault(); });
	}

	function followFinger() {
		const zone = document.elementFromPoint(touch.x, touch.y)?.closest(".dropzone");
		zones.forEach((z) => z.classList.toggle("over", z === zone));
		if (zone) moveDraggedTo(zone, touch.x, touch.y);
	}

	// Near the top or bottom of the screen: keep scrolling the page
	function scrollAtEdge() {
		const edge = 70;
		const direction = touch.y < edge ? -1 : touch.y > innerHeight - edge ? 1 : 0;
		touch.scroll = !direction ? 0 : requestAnimationFrame(() => {
			window.scrollBy(0, direction * 12);
			followFinger();
			scrollAtEdge();
		});
	}

	function cancelTouch() {
		if (!touch) return;
		clearTimeout(touch.timer);
		cancelAnimationFrame(touch.scroll);
		if (touch.active) {
			touch.card.classList.remove("dragging", "touch-dragging");
			dragged = null;
			clearOver();
		}
		touch = null;
	}

	// Pan mode; otherwise the page scrolls as normal
	function setPan(on) {
		document.body.classList.toggle("pan-board", on);
		viewport.reset(screen);
	}

	/* ---------- Card size: the rows and the Unranked box share the window's height ---------- */
	function sizeCards() {
		const row = tiers.firstElementChild;
		if (!row.offsetParent) return; // hidden (tournament showing)
		const y = window.scrollY;
		document.body.classList.add("measure-rows");
		const share = row.offsetHeight;
		const fit = row.querySelector(".dropzone").clientHeight - 12 - 1; // minus the row's 6px padding top and bottom
		document.body.classList.remove("measure-rows");
		window.scrollTo(0, y); // measuring briefly shortens the page
		if (!share) return;
		document.documentElement.style.setProperty("--row-h", `${share}px`);
		document.documentElement.style.setProperty("--card-s", `${Math.max(44, Math.min(110, fit))}px`);
	}

	// Measured again when anything on the page changes size
	const sizer = new ResizeObserver(sizeCards);
	const page = document.querySelector("main");
	[page, ...page.children].forEach((part) => sizer.observe(part));
	window.addEventListener("resize", sizeCards);
	document.fonts?.ready.then(sizeCards); // labels measure differently once the fonts have loaded

	return {
		element: screen.element,
		render: () => viewport.show(screen),
		pool,
		zone: (tier) => tierZones[tier], // undefined for anything that isn't a tier
		makeDraggable,
		isPanning,
		setPan,
	};
}
