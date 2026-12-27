import { rankCards } from "./util.js";

// Select mode on the rank screen, to edit or delete several cards together. Only the Sel button turns it on.
// While it's on, a click anywhere on a card selects it, Shift+click selects every card from the last one
// clicked up to that one, Ctrl+A selects them all, and the toolbar has the buttons for them.
// screen: the element the cards are on. onChange: the mode was turned on or off, or the selection changed.
export function createSelection(screen, { onChange }) {
	let on = false;
	let from = null; // the last card clicked to select it: where Shift+click starts

	const cards = () => rankCards().filter((card) => card.classList.contains("selected"));

	function set(value) {
		if (on === value) return;
		on = value;
		from = null;
		if (on) window.getSelection().removeAllRanges(); // any text highlighted on the page
		else cards().forEach((card) => card.classList.remove("selected"));
		document.body.classList.toggle("selecting", on);
		onChange();
	}

	const stop = () => set(false);

	// Before the card's own buttons get the click
	screen.addEventListener("click", (e) => {
		const card = on && e.target.closest(".card");
		if (!card) return;
		e.preventDefault();
		e.stopPropagation();
		const all = rankCards();
		const start = e.shiftKey ? all.indexOf(from) : -1;
		if (start >= 0) {
			const end = all.indexOf(card);
			all.slice(Math.min(start, end), Math.max(start, end) + 1).forEach((c) => c.classList.add("selected"));
		} else {
			from = card.classList.toggle("selected") ? card : null;
		}
		onChange();
	}, true);

	document.addEventListener("keydown", (e) => {
		if (!on || document.querySelector("dialog[open]")) return;
		if (e.key === "Escape") stop();
		// Ctrl+A (⌘A), unless the list's name is being typed
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a" && !e.target.isContentEditable) {
			e.preventDefault(); // not the page's text
			rankCards().forEach((card) => card.classList.add("selected"));
			onChange();
		}
	});

	return { cards, stop, toggle: () => set(!on), isOn: () => on };
}
