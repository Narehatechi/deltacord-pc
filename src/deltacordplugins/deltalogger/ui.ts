/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The few building blocks Deltalogger's window is made of. It draws its own window, in Deltacord's own
 * style, instead of using Discord's.
 */

type Child = Node | string | number | false | null | undefined | Child[];
type Props = Record<string, unknown> & { class?: string; style?: string; };

/** Builds an element: h("div", { class: "x", onclick: fn }, "text", child). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = null, ...children: Child[]): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props ?? {})) {
        if (value == null || value === false) continue;
        if (key === "class") el.className = String(value);
        else if (key === "style") el.setAttribute("style", String(value));
        else if (key.startsWith("on") && typeof value === "function") el.addEventListener(key.slice(2), value as EventListener);
        else if (key in el && typeof value !== "string") (el as unknown as Record<string, unknown>)[key] = value;
        else el.setAttribute(key, value === true ? "" : String(value));
    }
    append(el, children);
    return el;
}

function append(el: Node, children: Child[]) {
    for (const child of children) {
        if (child == null || child === false) continue;
        if (Array.isArray(child)) append(el, child);
        else el.appendChild(typeof child === "object" ? child : document.createTextNode(String(child)));
    }
}

export function button(label: string, onclick: () => void, kind: "primary" | "secondary" | "danger" = "secondary") {
    return h("button", { class: `dc-button dc-${kind}`, type: "button", onclick }, label);
}

export function select(value: string, options: { label: string; value: string; }[], onchange: (value: string) => void) {
    const el = h("select", { class: "dc-select" }, options.map(o => h("option", { value: o.value, selected: o.value === value }, o.label)));
    el.addEventListener("change", () => onchange(el.value));
    return el;
}

/** A full-window Deltacord dialog. Escape or the close button closes it. Returns a function that closes it. */
export function openModal(title: string, body: Node, opts: { wide?: boolean; onClose?(): void; } = {}) {
    let closed = false;
    const close = () => {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKey, true);
        backdrop.remove();
        opts.onClose?.();
    };
    const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        // Only the dialog on top closes.
        const all = document.querySelectorAll(".dc-backdrop");
        if (all[all.length - 1] !== backdrop) return;
        e.stopPropagation();
        e.preventDefault();
        close();
    };
    const backdrop = h("div", { class: "dc-backdrop", onmousedown: (e: MouseEvent) => { if (e.target === backdrop) close(); } },
        h("div", { class: `dc-modal${opts.wide ? " dc-wide" : ""}`, role: "dialog", "aria-label": title },
            h("div", { class: "dc-modal-head" },
                h("div", { class: "dc-modal-title" }, `* ${title}`),
                h("button", { class: "dc-close", type: "button", "aria-label": "Close", onclick: close }, "✕")
            ),
            h("div", { class: "dc-modal-body" }, body)
        )
    );
    document.addEventListener("keydown", onKey, true);
    document.body.append(backdrop);
    return close;
}

/** Asks a yes-or-no question in a Deltacord dialog. */
export function ask(title: string, question: string, yes: string): Promise<boolean> {
    return new Promise(resolve => {
        let answered = false;
        const answer = (value: boolean) => {
            if (answered) return;
            answered = true;
            close();
            resolve(value);
        };
        const close = openModal(title, h("div", null,
            h("p", { style: "margin:0 0 16px;line-height:1.4" }, question),
            h("div", { class: "dc-buttons" },
                button(yes, () => answer(true), "danger"),
                button("Cancel", () => answer(false))
            )
        ), { onClose: () => answer(false) });
    });
}

let area: HTMLElement | undefined;

/** A short message at the bottom of the window. */
export function toast(text: string, ms = 4000) {
    if (!area?.isConnected) {
        area = h("div", { class: "dc-toasts" });
        document.body.append(area);
    }
    const el = h("div", { class: "dc-toast" }, h("span", null, text));
    area.append(el);
    setTimeout(() => el.remove(), ms);
}
