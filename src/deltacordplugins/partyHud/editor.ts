/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The PartyHUD editor: every part of the party's look, with a live preview beside it. The preview is
 * drawn at real size by the same code as the HUD, so what it shows is what you get over a game.
 */

import { UserStore } from "@webpack/common";

import { button, h, openModal, select, toast } from "../deltalogger/ui";
import { addDeterminationFont } from "../deltacordTheme/font";
import { members, Member, newParty, render } from "./hud";
import { getLook, Look, lookCode, PRESETS, resetLook, setLook, sharpSizes, useLookCode } from "./look";
import { lineBox, placeLine, typeInto } from "./overlay";
import { discordOverlayChoiceChanged, openOwnOverlayPanel } from "./ownOverlay";
import { settings } from "./settings";

type Key = keyof Look;
type Tab = "place" | "panels" | "names" | "hp" | "colours" | "lines" | "overlay" | "looks";

const TABS: { id: Tab; label: string; }[] = [
    { id: "place", label: "Size, place" },
    { id: "panels", label: "Rows" },
    { id: "names", label: "Names" },
    { id: "hp", label: "HP bar" },
    { id: "colours", label: "Colours" },
    { id: "lines", label: "Lines" },
    { id: "overlay", label: "Overlay" },
    { id: "looks", label: "Looks" }
];

const look = () => getLook();

// ---- One control each ----

function row(label: string, control: Node, inline = false, value?: Node) {
    return h("label", { class: `ph-row${inline ? " ph-row-line" : ""}` },
        h("span", { class: "ph-label" }, label, value ? " " : null, value ?? null),
        control);
}

function slider(label: string, key: Key, min: number, max: number, step: number, unit = "px", onChange?: () => void) {
    const value = h("span", { class: "ph-value" });
    const show = (v: number) => {
        value.textContent = v === 0 && (key === "width" || key === "avatar" || key === "idleFade") ? "off" : `${v}${unit}`;
    };
    const input = h("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(look()[key]) });
    show(Number(input.value));
    input.addEventListener("input", () => {
        const v = Number(input.value);
        show(v);
        setLook({ [key]: v } as Partial<Look>);
        onChange?.();
    });
    return row(label, input, false, value);
}

function choice<T extends string | number>(label: string, key: Key, options: { label: string; value: T; }[], onChange?: () => void) {
    const current = String(look()[key]);
    return row(label, select(current, options.map(o => ({ label: o.label, value: String(o.value) })), v => {
        const picked = options.find(o => String(o.value) === v)?.value;
        setLook({ [key]: picked } as Partial<Look>);
        onChange?.();
    }));
}

function toggle(label: string, key: Key) {
    const input = h("input", { type: "checkbox", checked: Boolean(look()[key]) });
    input.addEventListener("change", () => setLook({ [key]: input.checked } as Partial<Look>));
    return row(label, input, true);
}

function settingToggle(label: string, key: "hud" | "lines" | "inDiscord" | "overDiscord" | "replaceDiscordOverlay" | "overlayNotifications" | "streamView" | "cameraView" | "showMine") {
    const input = h("input", { type: "checkbox", checked: settings.store[key] });
    input.addEventListener("change", () => {
        settings.store[key] = input.checked;
        if (key === "replaceDiscordOverlay") discordOverlayChoiceChanged(input.checked);
    });
    return row(label, input, true);
}

function colorInput(value: string, onChange: (v: string) => void) {
    const input = h("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff" });
    input.addEventListener("input", () => onChange(input.value));
    return input;
}

function color(label: string, key: Key) {
    return row(label, colorInput(String(look()[key]), v => setLook({ [key]: v } as Partial<Look>)), true);
}

function text(label: string, key: Key, hint?: string) {
    const input = h("input", { class: "dc-input", value: String(look()[key]), maxlength: "80" });
    input.addEventListener("input", () => setLook({ [key]: input.value } as Partial<Look>));
    return h("div", { class: "ph-row" }, row(label, input), hint ? h("span", { class: "ph-hint" }, hint) : null);
}

const SIZES = [{ label: "Small (16px)", value: 16 }, { label: "Big (32px)", value: 32 }, { label: "Huge (48px)", value: 48 }];

/** The whole party's size, as a slider that only stops at sizes where the text stays sharp. */
function sizeSlider(onChange?: () => void) {
    const sizes = sharpSizes(look().textSize);
    const nearest = (v: number) => sizes.reduce((best, s, i) => Math.abs(s - v) < Math.abs(sizes[best] - v) ? i : best, 0);
    const value = h("span", { class: "ph-value" });
    const input = h("input", { type: "range", min: "0", max: String(sizes.length - 1), step: "1", value: String(nearest(look().scale || 1)) });
    const show = () => {
        const s = sizes[Number(input.value)];
        value.textContent = `${Math.round(s * 100)}% (names ${Math.round(s * look().textSize)}px)`;
    };
    show();
    input.addEventListener("input", () => {
        setLook({ scale: sizes[Number(input.value)] });
        show();
        onChange?.();
    });
    return row("Size", input, false, value);
}

// ---- The tabs ----

function placeTab(redraw: () => void) {
    const map = h("div", { class: "ph-map", title: "Click or drag to put the party anywhere" });
    const dot = h("div", { class: "ph-map-dot" });
    map.append(dot);
    const showDot = () => {
        const l = look();
        dot.style.display = l.place === "free" ? "" : "none";
        dot.style.left = `${Math.round((l.x / 100) * 256)}px`;
        dot.style.top = `${Math.round((l.y / 100) * 144)}px`;
    };
    const pick = (e: MouseEvent) => {
        const r = map.getBoundingClientRect();
        const x = Math.round(Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)));
        const y = Math.round(Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)));
        setLook({ place: "free", x, y });
        showDot();
    };
    map.addEventListener("mousedown", e => {
        pick(e);
        const move = (ev: MouseEvent) => pick(ev);
        const up = () => {
            document.removeEventListener("mousemove", move);
            document.removeEventListener("mouseup", up);
            redraw();
        };
        document.addEventListener("mousemove", move);
        document.addEventListener("mouseup", up);
    });
    showDot();

    return [
        sizeSlider(),
        choice("Where", "place", [
            { label: "Top left corner", value: "top-left" },
            { label: "Top right corner", value: "top-right" },
            { label: "Bottom left corner", value: "bottom-left" },
            { label: "Bottom right corner", value: "bottom-right" },
            { label: "Bottom middle", value: "bottom" },
            { label: "Top middle", value: "top" },
            { label: "Left side", value: "left" },
            { label: "Right side", value: "right" },
            { label: "Anywhere (pick below)", value: "free" }
        ], redraw),
        h("div", { class: "ph-row" }, h("span", { class: "ph-label" }, "Anywhere: click or drag on the screen"), map),
        choice("Line up", "direction", [{ label: "Side by side", value: "row" }, { label: "One above another", value: "column" }]),
        slider("Space from the edge", "edge", 0, 128, 4),
        slider("Space between people", "gap", 0, 48, 2),
        slider("Most people shown", "maxShown", 1, 12, 1, ""),
        choice("Order", "order", [
            { label: "You first, then who joined first", value: "you-first" },
            { label: "Who joined first", value: "joined" },
            { label: "Who talked last", value: "talking" },
            { label: "By name", value: "name" }
        ]),
        toggle("Leave yourself out", "hideSelf")
    ];
}

function panelsTab() {
    return [
        choice("Each person is", "rowStyle", [
            { label: "One slim row (avatar, name, bar)", value: "inline" },
            { label: "A panel (name above the HP bar)", value: "stacked" }
        ]),
        slider("Width", "width", 0, 640, 8),
        h("span", { class: "ph-hint" }, "\"off\" fits the names."),
        slider("Inner space", "padding", 0, 32, 2),
        slider("Border", "border", 0, 12, 2),
        color("Panel colour", "panelColor"),
        slider("Panel see-through", "panelOpacity", 0, 100, 5, "%"),
        color("Border colour", "borderColor"),
        choice("When someone talks", "talkEffect", [
            { label: "Panel lifts and lights up", value: "lift" },
            { label: "Border lights up", value: "glow" },
            { label: "Both, stronger", value: "both" },
            { label: "Nothing", value: "none" }
        ]),
        slider("Fade people who've gone quiet after", "idleFade", 0, 60, 1, "s"),
        slider("How faded", "idleOpacity", 0, 100, 5, "%"),
        slider("Avatar", "avatar", 0, 128, 16),
        choice("Avatar shape", "avatarShape", [{ label: "Square", value: "square" }, { label: "Circle", value: "circle" }]),
        toggle("Coloured border round the avatar", "avatarBorder")
    ];
}

function namesTab(rebuild: () => void) {
    return [
        choice("Text size", "textSize", SIZES, () => {
            // Keep the overall size on one that's sharp for the new text size.
            const sizes = sharpSizes(look().textSize);
            const scale = look().scale || 1;
            if (!sizes.includes(scale)) setLook({ scale: sizes.reduce((a, b) => Math.abs(b - scale) < Math.abs(a - scale) ? b : a, sizes[0]) });
            rebuild();
        }),
        sizeSlider(),
        h("span", { class: "ph-hint" }, "Determination Mono is only sharp at these three sizes."),
        choice("Font", "font", [{ label: "Determination Mono", value: "determination" }, { label: "Discord's font", value: "discord" }]),
        toggle("Names in CAPITALS", "capitals"),
        choice("Name colour", "nameColor", [
            { label: "Their party colour", value: "person" },
            { label: "White", value: "white" },
            { label: "Their role colour in the server", value: "role" }
        ]),
        text("When muted", "mutedText"),
        color("Muted colour", "mutedColor"),
        text("When deafened", "downText"),
        color("Deafened colour", "downColor"),
        toggle("Grey avatars when muted or deafened", "greyMuted")
    ];
}

function hpTab() {
    return [
        toggle("Show the HP bar", "showHp"),
        text("Label", "hpLabel", "Leave it empty for no label."),
        color("Label colour", "labelColor"),
        choice("Style", "barStyle", [{ label: "Blocks ▮▮▮▯", value: "blocks" }, { label: "Plain bar", value: "solid" }]),
        slider("Bar height", "barHeight", 2, 48, 2),
        slider("Bar width (slim rows)", "barWidth", 16, 256, 8),
        color("Empty bar colour", "barBack"),
        choice("The bar shows", "barMode", [
            { label: "How loud they are", value: "voice" },
            { label: "Full while they talk", value: "talking" }
        ]),
        choice("Drains", "drain", [{ label: "Slowly", value: "slow" }, { label: "Normally", value: "normal" }, { label: "Quickly", value: "fast" }])
    ];
}

function coloursTab(redraw: () => void) {
    const l = look();
    const swatches = h("div", { class: "ph-swatches" }, l.palette.map((c, i) => colorInput(c, v => {
        const palette = [...look().palette];
        palette[i] = v;
        setLook({ palette });
    })));

    const inCall = members();
    const people = inCall.length
        ? inCall.map(m => {
            const own = look().people[m.id];
            const reset = button("Reset", () => {
                const p = { ...look().people };
                delete p[m.id];
                setLook({ people: p });
                redraw();
            });
            return h("div", { class: "ph-person" },
                colorInput(own ?? "#ffffff", v => setLook({ people: { ...look().people, [m.id]: v } })),
                h("span", { class: "ph-person-name" }, m.name),
                own ? reset : null);
        })
        : [h("span", { class: "ph-hint" }, "Join a call to give the people in it colours of their own.")];

    return [
        h("div", { class: "ph-row" }, h("span", { class: "ph-label" }, "Party colours, given out in order"), swatches),
        h("div", { class: "ph-row" }, h("span", { class: "ph-label" }, "People in your call"), ...people)
    ];
}

function settingChoice(label: string, key: "overlay" | "overlayScreen" | "streamSize", options: { label: string; value: string; }[]) {
    return row(label, select(settings.store[key], options, v => {
        settings.store[key] = v;
    }));
}

function overlayTab() {
    const hotkey = h("input", { class: "dc-input", value: settings.store.overlayHotkey, placeholder: "Shift+`" });
    hotkey.addEventListener("change", () => {
        settings.store.overlayHotkey = hotkey.value.trim();
    });
    return [
        settingToggle("Show the party", "hud"),
        settingChoice("Over games, shown by", "overlay", [
            { label: "Deltacord's own overlay (any game)", value: "deltacord" },
            { label: "Discord's in-game overlay", value: "discord" }
        ]),
        settingToggle("Switch Discord's overlay off while Deltacord's is on (turn off to keep Discord's cameras)", "replaceDiscordOverlay"),
        settingToggle("Show the stream you're watching in the bottom-right corner", "streamView"),
        h("span", { class: "ph-hint" }, "Press Watch on a stream (or camera) in Discord, then go to your game: it keeps playing in the corner. HIDE STREAM and SWITCH STREAM are in the call menu."),
        settingToggle("Show cameras above it", "cameraView"),
        settingToggle("Show my own stream and camera too", "showMine"),
        h("span", { class: "ph-hint" }, "Everyone's cameras, in small boxes. Open the call in Discord once (click the voice channel) so Discord draws them."),
        settingChoice("Stream and camera size", "streamSize", [
            { label: "Small (256px)", value: "small" },
            { label: "Medium (320px)", value: "medium" },
            { label: "Large (480px)", value: "large" }
        ]),
        settingToggle("Messages pop up over games", "overlayNotifications"),
        h("span", { class: "ph-hint" }, "DMs and mentions, and always your call's chat, even on Do Not Disturb."),
        row("Arrange the overlay", button("MOVE THINGS", () => void openOwnOverlayPanel("layout"))),
        h("span", { class: "ph-hint" }, "Drag the party, the join/leave line, popups, chat, menu, stream and cameras anywhere over your game, and resize them from their corner. Also MOVE THINGS in the call menu, or /partyhud-layout."),
        h("div", { class: "ph-row" }, row("Call menu key", hotkey), h("span", { class: "ph-hint" }, "Opens mute, deafen, the Jukebox, chat and leave over the game. Like Shift+` or Ctrl+Shift+M.")),
        settingChoice("Screen", "overlayScreen", [
            { label: "The main screen", value: "primary" },
            { label: "The screen Discord is on", value: "discord" }
        ]),
        settingToggle("Keep it showing over Discord too", "overDiscord"),
        settingToggle("Also inside Discord's window", "inDiscord")
    ];
}

function linesTab(playLine: () => void) {
    return [
        settingToggle("Show join and leave lines", "lines"),
        text("When someone joins", "joinText", "{name} is their name."),
        text("When someone leaves", "leaveText"),
        choice("Text size", "lineSize", SIZES),
        choice("Where", "linePlace", [{ label: "Top", value: "top" }, { label: "Middle", value: "center" }, { label: "Lower down", value: "bottom" }]),
        color("Text colour", "lineColor"),
        color("Box colour", "lineBg"),
        color("Border colour", "lineBorder"),
        choice("Typing speed", "lineSpeed", [
            { label: "Slow", value: "slow" }, { label: "Normal", value: "normal" }, { label: "Fast", value: "fast" }, { label: "All at once", value: "instant" }
        ]),
        slider("Stays for", "lineTime", 1, 12, 1, "s"),
        h("div", { class: "dc-buttons" }, button("Show me a line", playLine, "primary"))
    ];
}

function looksTab(rebuild: () => void) {
    const code = h("textarea", { class: "ph-textarea", placeholder: "Paste a look code here" });
    return [
        h("span", { class: "ph-label" }, "Start from a ready-made look"),
        h("div", { class: "dc-buttons" }, PRESETS.map(p => button(p.name, () => {
            resetLook(p.look);
            rebuild();
            toast(`* ${p.name} look.`);
        }))),
        h("span", { class: "ph-hint" }, "Your people's own colours are kept."),
        h("span", { class: "ph-label" }, "Share a look"),
        h("div", { class: "dc-buttons" }, button("Copy my look code", () => {
            void navigator.clipboard.writeText(lookCode()).then(() => toast("* Look code copied."), () => toast("* Couldn't copy it."));
        })),
        code,
        h("div", { class: "dc-buttons" }, button("Use this look code", () => {
            try {
                useLookCode(code.value.trim());
                rebuild();
                toast("* Look loaded.");
            } catch (e) {
                toast(`* ${(e as Error).message || "That code didn't work."}`);
            }
        }))
    ];
}

// ---- The pretend party for the preview ----

function exampleParty(t: number): Member[] {
    const me = UserStore.getCurrentUser?.();
    const talk = (speed: number, offset: number) => Math.max(0, Math.sin(t / speed + offset));
    const a = talk(420, 0);
    const b = talk(610, 2);
    return [
        {
            id: me?.id ?? "you", name: (me?.globalName || me?.username || "You"), avatar: me?.getAvatarURL?.(undefined, 128, false) ?? "",
            color: "", muted: false, down: false, level: a * 0.9, speaking: a > 0.15, joinedAt: 1
        },
        { id: "ex-1", name: "Kris", avatar: "https://cdn.discordapp.com/embed/avatars/0.png", color: "", muted: false, down: false, level: b * 0.7, speaking: b > 0.15, joinedAt: 2 },
        { id: "ex-2", name: "Susie", avatar: "https://cdn.discordapp.com/embed/avatars/3.png", color: "", muted: true, down: false, level: 0, speaking: false, joinedAt: 3 },
        { id: "ex-3", name: "Noelle", avatar: "https://cdn.discordapp.com/embed/avatars/4.png", color: "", muted: false, down: true, level: 0, speaking: false, joinedAt: 4 }
    ].map(m => ({ ...m, name: look().capitals ? m.name.toUpperCase() : m.name }));
}

let close: (() => void) | undefined;

export function openEditor(tab: Tab = "place") {
    close?.();
    addDeterminationFont();

    const stage = h("div", { class: "ph-stage" });
    const party = newParty();
    stage.append(party.box);
    let useCall = members().length > 0;

    const source = select(useCall ? "call" : "example", [
        { label: "Show my call", value: "call" },
        { label: "Show an example party", value: "example" }
    ], v => useCall = v === "call");

    const start = Date.now();
    const draw = () => {
        const list = useCall ? members() : exampleParty(Date.now() - start);
        render(party, list.length ? list : exampleParty(Date.now() - start), look(), { width: stage.clientWidth, height: stage.clientHeight }, UserStore.getCurrentUser?.()?.id);
    };
    const timer = setInterval(draw, 70);

    const playLine = async () => {
        const l = look();
        stage.querySelector(".dc-ov-say")?.remove();
        const box = lineBox(l);
        stage.append(box);
        const area = { width: stage.clientWidth, height: stage.clientHeight };
        await typeInto(box, l.joinText.replaceAll("{name}", l.capitals ? "TULIP" : "Tulip"), l, () => placeLine(box, l, area));
        setTimeout(() => box.remove(), l.lineTime * 1000);
    };

    const tabs = h("div", { class: "ph-tabs" });
    const controls = h("div", { class: "ph-controls" });
    let current = tab;
    const showTab = (id: Tab) => {
        current = id;
        tabs.replaceChildren(...TABS.map(t => h("button", {
            class: `ph-tab${t.id === id ? " ph-tab-on" : ""}`, type: "button", onclick: () => showTab(t.id)
        }, t.label)));
        const rebuild = () => showTab(current);
        const parts = id === "place" ? placeTab(rebuild)
            : id === "panels" ? panelsTab()
                : id === "names" ? namesTab(rebuild)
                    : id === "hp" ? hpTab()
                        : id === "colours" ? coloursTab(rebuild)
                            : id === "lines" ? linesTab(() => void playLine())
                                : id === "overlay" ? overlayTab()
                                    : looksTab(rebuild);
        controls.replaceChildren(...parts);
        controls.scrollTop = 0;
    };
    showTab(tab);

    const body = h("div", { class: "ph-editor" },
        tabs,
        controls,
        h("div", { class: "ph-stage-wrap" },
            h("div", { class: "ph-stage-bar" }, source, button("Line", () => void playLine())),
            stage,
            h("span", { class: "ph-hint" }, "Saved as you go.")));

    close = openModal("PARTY HUD", body, { wide: true, onClose: () => clearInterval(timer) });
    draw();
}
