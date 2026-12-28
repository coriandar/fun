// Link: paste a list of addresses on the left, click them on the right
(() => {
	const { h, TextBox, SavedText, addTool } = window.app;
	const { LineBox } = window.parser;
	const { ZoomControl, onZoom } = window.zoom;
	const { onWrap } = window.settings;

	const { load, store, hasContent } = SavedText("links", ["text"]);

	/* ---------- Logic ---------- */
	const ADDRESS = /(?:https?:\/\/|(?<![\w@.\/-])www\.)(?:(?![,;|]https?:\/\/)[^\s<>"])+/gi; // up to a space, or a separator with another address after it
	const BARE = /^(?:localhost|(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z]{2,})(?::\d+)?(?:[/?#]\S*)?$/i; // example.com/page, only when it's alone on its line

	const LOCAL = /^(?:localhost|127\.0\.0\.1)(?![\w.-])/i; // on this computer, where https usually isn't set up

	// Drops what belongs to the sentence around the address: a full stop at the end, or a bracket that wasn't opened inside it
	function trimEnd(address) {
		for (;;) {
			const last = address.at(-1);
			const open = { ")": "(", "]": "[", "}": "{" }[last];
			const isExtra = open ? address.split(last).length > address.split(open).length : /[.,;:!?'`*|]/.test(last);
			if (!isExtra) return address;
			address = address.slice(0, -1);
		}
	}

	// Every address in the text as { text, href }, in order and without repeats. They all become https, apart from local ones
	function findLinks(text) {
		const links = new Map();
		for (const line of text.split("\n")) {
			const alone = line.trim().replace(/^(?:[-*+•]|\d+[.)])\s+/, "").replace(/[,;]$/, ""); // without its bullet or number
			const found = BARE.test(alone) ? [alone] : (line.match(ADDRESS) ?? []).map(trimEnd);
			for (const address of found) {
				const [, protocol, rest] = address.match(/^(https?:\/\/)?(.*)$/i);
				const isLocal = LOCAL.test(rest);
				const secure = (isLocal ? protocol?.toLowerCase() ?? "http://" : "https://") + rest;
				if (URL.canParse(secure)) links.set(new URL(secure).href, secure);
			}
		}
		return [...links].map(([href, address]) => ({ href, text: address }));
	}

	/* ---------- Components: data in, elements out ---------- */
	function LinkList(links) {
		return h("ol", null, links.map(({ href, text }) => h("li", null, h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text))));
	}

	// One workspace: a box to paste in and its links
	function Links(number) {
		const input = TextBox("Paste a list of links", { className: "resizable", spellcheck: false, value: load(number)?.text ?? "", onInput: update });
		const inputBox = LineBox(input);
		const list = h("div", { className: "preview links", role: "region", "aria-label": "Links" });
		const status = h("p", { className: "status", role: "status" });

		function show() {
			const links = findLinks(input.value);
			inputBox.show();
			list.replaceChildren(...(links.length ? [LinkList(links)] : []));
			if (links.length) status.textContent = `${links.length} link${links.length === 1 ? "" : "s"}`;
			else status.textContent = input.value.trim() ? "No links found" : "";
		}

		function update() {
			show();
			store(number, { text: input.value });
		}

		show();
		onZoom((ratio) => { // keeps the same text at the top
			inputBox.reshaped(ratio);
			list.scrollTop *= ratio;
		});
		onWrap(() => inputBox.reshaped());
		return h("section", { className: "tool" },
			h("div", { className: "panes" }, inputBox.element, list),
			h("footer", { className: "tool-foot" }, status, ZoomControl())
		);
	}

	addTool({ id: "links", name: "Link", render: Links, hasContent });
})();
