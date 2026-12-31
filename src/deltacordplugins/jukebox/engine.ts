/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

/*
 * The Jukebox's sound: songs, sound effects and your voice, mixed with Web Audio.
 *
 *   songs ──┐                               ┌─> to the call: VB-CABLE ("CABLE Input"), which Discord
 *   effects ┴─> program ─> fun effects ─> ──┤   hears as a microphone ("CABLE Output")
 *   your mic ─> voice level ─> (fun effects) ┘
 *                              program ────────> to your own speakers (when "hear it myself" is on)
 *                              voice ──────────> to your own speakers too (when "hear my mic" is on)
 *
 * Discord's desktop app reads the microphone in its own voice engine, which plugins can't feed. So the
 * Jukebox takes over the mic itself: it reads your real mic, mixes the music in, plays the mix into
 * the virtual cable, and points Discord's input at the cable while it's in use. Your own mic and
 * Discord's settings are put back as soon as the Jukebox is done, and on the next start if Discord
 * closed in the middle.
 */

export type Repeat = "off" | "all" | "one";

export interface Fun {
    speed: number;
    reverse: boolean;
    echo: boolean;
    crush: boolean;
    robot: boolean;
    radio: boolean;
    underwater: boolean;
    bass: boolean;
    wobble: boolean;
    voiceToo: boolean;
    /** Your own voice, backwards. */
    voiceBackwards: boolean;
    /** Whole sentences after you stop talking, or short chunks straight away. */
    backwardsMode: BackwardsMode;
}

export const NO_FUN: Fun = { speed: 1, reverse: false, echo: false, crush: false, robot: false, radio: false, underwater: false, bass: false, wobble: false, voiceToo: false, voiceBackwards: false, backwardsMode: "sentences" };

export interface Mix {
    volume: number;
    voice: number;
    effectsVolume: number;
    hear: boolean;
    hearVolume: number;
    /** Hear your own mic (as the call hears it: backwards, with effects). */
    monitor: boolean;
    monitorVolume: number;
    /** Your mic's own clean-up: noise suppression (made for voices, light on music). */
    micCleanup?: boolean;
    /** Echo cancellation, for speakers. With headphones it only gets in the way: it fights the music. */
    micEcho?: boolean;
    duck: boolean;
    fade: boolean;
}

/** One set of fun effects, as a chain of nodes: input -> ... -> output. */
class FunChain {
    readonly input: GainNode;
    readonly output: GainNode;
    private bass: BiquadFilterNode;
    private highpass: BiquadFilterNode;
    private lowpass: BiquadFilterNode;
    private shaper: WaveShaperNode;
    private ringDry: GainNode;
    private ringWet: GainNode;
    private ringOsc: OscillatorNode;
    private vibrato: DelayNode;
    private vibratoDepth: GainNode;
    private vibratoOsc: OscillatorNode;
    private echoDelay: DelayNode;
    private echoFeedback: GainNode;
    private echoWet: GainNode;

    constructor(private ctx: AudioContext) {
        this.input = ctx.createGain();
        this.output = ctx.createGain();
        this.bass = Object.assign(ctx.createBiquadFilter(), { type: "lowshelf" });
        this.bass.frequency.value = 150;
        this.highpass = Object.assign(ctx.createBiquadFilter(), { type: "highpass" });
        this.lowpass = Object.assign(ctx.createBiquadFilter(), { type: "lowpass" });
        this.shaper = ctx.createWaveShaper();

        // Robot: ring modulation (the sound multiplied by a low hum), mixed against the dry sound.
        this.ringDry = ctx.createGain();
        this.ringWet = ctx.createGain();
        this.ringWet.gain.value = 0;
        const ring = ctx.createGain();
        ring.gain.value = 0;
        this.ringOsc = Object.assign(ctx.createOscillator(), { type: "sine" });
        this.ringOsc.frequency.value = 55;
        this.ringOsc.connect(ring.gain);
        this.ringOsc.start();

        // Wobble: a slowly swaying delay bends the pitch up and down.
        this.vibrato = ctx.createDelay(0.05);
        this.vibrato.delayTime.value = 0.01;
        this.vibratoDepth = ctx.createGain();
        this.vibratoDepth.gain.value = 0;
        this.vibratoOsc = ctx.createOscillator();
        this.vibratoOsc.frequency.value = 4.5;
        this.vibratoOsc.connect(this.vibratoDepth).connect(this.vibrato.delayTime);
        this.vibratoOsc.start();

        // Echo: a delay feeding back into itself, added on top.
        this.echoDelay = ctx.createDelay(1);
        this.echoDelay.delayTime.value = 0.28;
        this.echoFeedback = ctx.createGain();
        this.echoWet = ctx.createGain();
        this.echoWet.gain.value = 0;
        this.echoDelay.connect(this.echoFeedback).connect(this.echoDelay);

        this.input.connect(this.bass).connect(this.highpass).connect(this.lowpass).connect(this.shaper);
        this.shaper.connect(this.ringDry).connect(this.vibrato);
        this.shaper.connect(ring).connect(this.ringWet).connect(this.vibrato);
        this.vibrato.connect(this.output);
        this.vibrato.connect(this.echoDelay);
        this.echoDelay.connect(this.echoWet).connect(this.output);
        this.set(NO_FUN);
    }

    set(fun: Fun) {
        const t = this.ctx.currentTime;
        this.bass.gain.setTargetAtTime(fun.bass ? 14 : 0, t, 0.05);
        this.highpass.frequency.setTargetAtTime(fun.radio ? 600 : 10, t, 0.05);
        this.lowpass.frequency.setTargetAtTime(fun.underwater ? 450 : fun.radio ? 3200 : 22000, t, 0.05);
        this.lowpass.Q.value = fun.underwater ? 4 : 0.7;
        this.shaper.curve = fun.crush ? crushCurve() : fun.radio ? clipCurve() : null;
        this.ringDry.gain.setTargetAtTime(fun.robot ? 0.2 : 1, t, 0.05);
        this.ringWet.gain.setTargetAtTime(fun.robot ? 1.6 : 0, t, 0.05);
        this.vibratoDepth.gain.setTargetAtTime(fun.wobble || fun.underwater ? 0.004 : 0, t, 0.05);
        this.vibratoOsc.frequency.value = fun.underwater ? 1.2 : 4.5;
        this.echoFeedback.gain.setTargetAtTime(fun.echo ? 0.45 : 0, t, 0.05);
        this.echoWet.gain.setTargetAtTime(fun.echo ? 0.6 : 0, t, 0.05);
    }

    stop() {
        try {
            this.ringOsc.stop();
            this.vibratoOsc.stop();
        } catch {
            // Already stopped.
        }
    }
}

let crush: Float32Array<ArrayBuffer> | undefined;
/** 8-bit: the sound rounded to a few loudness steps. */
function crushCurve() {
    if (crush) return crush;
    crush = new Float32Array(4096);
    for (let i = 0; i < crush.length; i++) {
        const x = (i / (crush.length - 1)) * 2 - 1;
        crush[i] = Math.round(x * 7) / 7;
    }
    return crush;
}

let clip: Float32Array<ArrayBuffer> | undefined;
/** Radio: a bit of crunch. */
function clipCurve() {
    if (clip) return clip;
    clip = new Float32Array(4096);
    for (let i = 0; i < clip.length; i++) {
        const x = (i / (clip.length - 1)) * 2 - 1;
        clip[i] = Math.tanh(x * 3) / Math.tanh(3);
    }
    return clip;
}

function reversed(ctx: AudioContext, buffer: AudioBuffer) {
    const out = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c).slice().reverse();
        out.copyToChannel(data, c);
    }
    return out;
}

export type BackwardsMode = "sentences" | "chunks";

/**
 * The sums behind backwards speech, with no Web Audio in it (so it can be tested on its own).
 *
 * "sentences": listens while you talk, and when you stop (a short pause), plays the whole thing back
 *   reversed. Real backwards speech, like a tape played the wrong way, a sentence late.
 * "chunks": cuts the voice into short pieces and plays each one reversed right away. Quicker, but each
 *   word comes out scrambled rather than truly backwards.
 */
export class ReverseCore {
    private readonly rate: number;
    private readonly fade: number;
    // chunks
    private chunk: Float32Array;
    private filled = 0;
    // sentences
    private rec: Float32Array;
    private recLen = 0;
    private lastLoud = 0;
    private quiet = 0;
    private recording = false;
    private floor = 0.004;
    private prev: Float32Array = new Float32Array(0);
    // output
    private queue: Float32Array[] = [];
    private pos = 0;
    /** True while a sentence is being heard (for the panel's "listening" light). */
    listening = false;

    constructor(rate: number, readonly mode: BackwardsMode, chunkSeconds = 0.4, maxSeconds = 12) {
        this.rate = rate;
        this.fade = Math.round(rate * 0.012);
        this.chunk = new Float32Array(Math.round(rate * chunkSeconds));
        this.rec = new Float32Array(Math.round(rate * maxSeconds));
    }

    /** Reversed, with soft edges so it doesn't click. */
    private reversed(src: Float32Array, len: number) {
        const out = new Float32Array(len);
        const fade = Math.min(this.fade, Math.floor(len / 2));
        for (let j = 0; j < len; j++) {
            const edge = Math.min(j, len - 1 - j);
            out[j] = src[len - 1 - j] * (edge < fade ? edge / fade : 1);
        }
        return out;
    }

    private finishSentence() {
        const tail = Math.round(this.rate * 0.08);
        const len = Math.min(this.recLen, this.lastLoud + tail);
        if (len > this.rate * 0.12) this.queue.push(this.reversed(this.rec, len));
        this.recording = false;
        this.listening = false;
        this.recLen = 0;
    }

    private append(block: Float32Array) {
        const n = Math.min(block.length, this.rec.length - this.recLen);
        this.rec.set(block.subarray(0, n), this.recLen);
        this.recLen += n;
    }

    process(input: Float32Array, output: Float32Array) {
        if (this.mode === "chunks") {
            for (let i = 0; i < input.length; i++) {
                this.chunk[this.filled++] = input[i];
                if (this.filled === this.chunk.length) {
                    this.queue = [this.reversed(this.chunk, this.chunk.length)];
                    this.pos = 0;
                    this.filled = 0;
                }
            }
        } else {
            let sum = 0;
            for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
            const level = Math.sqrt(sum / input.length);
            // Talking is anything clearly above the room's own hum, which is learned while you're quiet.
            const threshold = Math.max(0.012, this.floor * 3);
            const loud = level > threshold;
            if (!this.recording && !loud) this.floor += (level - this.floor) * 0.02;
            if (loud) {
                if (!this.recording) {
                    this.recording = true;
                    this.listening = true;
                    this.recLen = 0;
                    this.append(this.prev); // a moment before, so the first sound isn't cut
                }
                this.append(input);
                this.lastLoud = this.recLen;
                this.quiet = 0;
            } else if (this.recording) {
                this.append(input);
                this.quiet += input.length;
                if (this.quiet >= this.rate * 0.45) this.finishSentence();
            }
            if (this.recording && this.recLen >= this.rec.length) {
                this.lastLoud = this.recLen;
                this.finishSentence();
            }
            this.prev = input.slice();
        }

        for (let i = 0; i < output.length; i++) {
            const head = this.queue[0];
            if (!head) {
                output[i] = 0;
                continue;
            }
            output[i] = head[this.pos++];
            if (this.pos >= head.length) {
                this.queue.shift();
                this.pos = 0;
            }
        }
    }
}

/** Live backwards speech, as a Web Audio node. */
class Reverser {
    readonly node: ScriptProcessorNode;
    readonly core: ReverseCore;

    constructor(ctx: AudioContext, mode: BackwardsMode) {
        this.core = new ReverseCore(ctx.sampleRate, mode);
        // A plain script node: it needs no extra file, which Discord's security rules could refuse.
        // Big blocks: this runs on Discord's busy main thread, and small ones would stutter.
        this.node = ctx.createScriptProcessor(4096, 1, 1);
        this.node.onaudioprocess = e => this.core.process(e.inputBuffer.getChannelData(0), e.outputBuffer.getChannelData(0));
    }

    get mode() {
        return this.core.mode;
    }

    disconnect() {
        this.node.disconnect();
    }
}

/** Everything about the Jukebox's sound. One per Discord window, made when first needed. */
export class Engine {
    // "playback": bigger audio buffers. A few milliseconds later, but it doesn't crackle or drop out
    // when Discord or a game is busy, or when the mic's and the cable's clocks drift apart.
    readonly ctx = new AudioContext({ latencyHint: "playback" });
    /** Keeps the mix from clipping when the music and your voice are loud together. */
    private limiter = this.ctx.createDynamicsCompressor();
    private program = this.ctx.createGain();
    private music = this.ctx.createGain();
    private musicFade = this.ctx.createGain();
    private duckGain = this.ctx.createGain();
    private effects = this.ctx.createGain();
    private programFun = new FunChain(this.ctx);
    private voiceFun = new FunChain(this.ctx);
    private callMix = this.ctx.createGain();
    private voice = this.ctx.createGain();
    private voiceBus = this.ctx.createGain();
    private monitorGain = this.ctx.createGain();
    private hear = this.ctx.createGain();
    private hearOut = this.ctx.createMediaStreamDestination();
    private hearEl = new Audio();
    private micStream: MediaStream | undefined;
    private mic: MediaStreamAudioSourceNode | undefined;
    private reverser: Reverser | undefined;
    private analyser = this.ctx.createAnalyser();
    private duckTimer: ReturnType<typeof setInterval> | undefined;
    private fun: Fun = { ...NO_FUN };
    private mix: Mix = { volume: 1, voice: 1, effectsVolume: 1, hear: true, hearVolume: 0.6, monitor: false, monitorVolume: 1, duck: false, fade: true };
    private micDevice = "default";
    private micOpening: Promise<void> | undefined;
    private onAir = false;
    private sinkId = "";
    private watchdog: ReturnType<typeof setInterval> | undefined;
    private micSettings = "";

    // The song playing now.
    private source: AudioBufferSourceNode | undefined;
    private buffer: AudioBuffer | undefined;
    private reversedBuffer: AudioBuffer | undefined;
    private startedAt = 0;
    private offset = 0;
    private pausedAt: number | undefined;
    private effectSources = new Set<AudioBufferSourceNode>();
    /** Called when a song reaches its end by itself. */
    onEnded: () => void = () => { };

    constructor() {
        this.music.connect(this.musicFade).connect(this.duckGain).connect(this.program);
        this.effects.connect(this.program);
        this.program.connect(this.programFun.input);
        this.programFun.output.connect(this.callMix);
        this.programFun.output.connect(this.hear).connect(this.hearOut);
        this.voice.connect(this.voiceBus);
        this.voiceFun.output.connect(this.voiceBus);
        this.voiceBus.connect(this.callMix);
        this.voiceBus.connect(this.monitorGain).connect(this.hearOut);
        this.monitorGain.gain.value = 0;
        this.callMix.gain.value = 0;
        this.limiter.threshold.value = -2;
        this.limiter.knee.value = 0;
        this.limiter.ratio.value = 20;
        this.limiter.attack.value = 0.002;
        this.limiter.release.value = 0.12;
        this.callMix.connect(this.limiter).connect(this.ctx.destination);
        // Discord, Windows or a device change can suspend the sound; it's started again straight away.
        this.ctx.addEventListener("statechange", () => {
            if (this.ctx.state === "suspended" && (this.onAir || this.source)) void this.ctx.resume().catch(() => { });
        });
        navigator.mediaDevices.addEventListener("devicechange", () => void this.heal(true));
        this.watchdog = setInterval(() => void this.heal(false), 2000);
        this.hearEl.srcObject = this.hearOut.stream;
        this.analyser.fftSize = 1024;
        this.apply();
    }

    setMix(mix: Mix) {
        const mic = `${mix.micCleanup !== false}|${!!mix.micEcho}`;
        const reopen = this.mic && this.micSettings && mic !== this.micSettings;
        this.mix = mix;
        this.apply();
        // Clean-up or echo cancellation changed: the mic opens again with them.
        if (reopen) {
            const device = this.micDevice;
            this.closeMic();
            void this.openMic(device).catch(() => { });
        }
    }

    /**
     * Fixes what went wrong by itself: sound suspended, the mic stopped (unplugged, Windows reset it,
     * another app took it), or the cable re-appeared after a device change.
     */
    private async heal(devicesChanged: boolean) {
        try {
            if ((this.onAir || this.source) && this.ctx.state !== "running" && this.ctx.state !== "closed") await this.ctx.resume();
            const track = this.micStream?.getAudioTracks()[0];
            const micGone = !!this.micStream && (!track || track.readyState === "ended");
            if ((micGone || devicesChanged) && (this.onAir || this.mix.monitor) && this.micStream) {
                const device = this.micDevice;
                this.closeMic();
                await this.openMic(device).catch(() => this.openMic("default"));
            }
            if (devicesChanged && this.onAir && this.sinkId) {
                await (this.ctx as AudioContext & { setSinkId(id: string): Promise<void>; }).setSinkId(this.sinkId);
            }
        } catch {
            // Tried again in two seconds.
        }
    }

    setFun(fun: Fun) {
        const speedOrDirection = fun.speed !== this.fun.speed || fun.reverse !== this.fun.reverse;
        this.fun = fun;
        this.programFun.set(fun);
        this.voiceFun.set(fun);
        this.routeVoice();
        if (speedOrDirection && this.source && this.buffer) this.restartAt(this.position());
    }

    private apply() {
        const t = this.ctx.currentTime;
        this.music.gain.setTargetAtTime(this.mix.volume, t, 0.05);
        this.effects.gain.setTargetAtTime(this.mix.effectsVolume, t, 0.05);
        this.voice.gain.setTargetAtTime(this.mix.voice, t, 0.05);
        this.voiceFun.input.gain.setTargetAtTime(this.mix.voice, t, 0.05);
        // When nobody else hears it (not in a call), you always do.
        const hear = this.mix.hear || !this.onAir;
        this.hear.gain.setTargetAtTime(hear ? this.mix.hearVolume : 0, t, 0.05);
        this.monitorGain.gain.setTargetAtTime(this.mix.monitor ? this.mix.monitorVolume : 0, t, 0.03);
        if (this.mix.duck && this.onAir) this.startDucking();
        else this.stopDucking();
    }

    private routeVoice() {
        if (!this.mic) return;
        this.mic.disconnect();
        this.reverser?.disconnect();
        this.mic.connect(this.analyser);
        let voice: AudioNode = this.mic;
        if (this.fun.voiceBackwards) {
            const mode = this.fun.backwardsMode ?? "sentences";
            if (this.reverser?.mode !== mode) this.reverser = new Reverser(this.ctx, mode);
            this.mic.connect(this.reverser.node);
            voice = this.reverser.node;
        }
        voice.connect(this.fun.voiceToo ? this.voiceFun.input : this.voice);
    }

    /** Lowers the music while you talk. */
    private startDucking() {
        if (this.duckTimer) return;
        const data = new Float32Array(this.analyser.fftSize);
        let talkingUntil = 0;
        this.duckTimer = setInterval(() => {
            this.analyser.getFloatTimeDomainData(data);
            let sum = 0;
            for (const x of data) sum += x * x;
            const level = Math.sqrt(sum / data.length);
            if (level > 0.03) talkingUntil = performance.now() + 400;
            const target = performance.now() < talkingUntil ? 0.3 : 1;
            this.duckGain.gain.setTargetAtTime(target, this.ctx.currentTime, target < 1 ? 0.04 : 0.25);
        }, 50);
    }

    private stopDucking() {
        clearInterval(this.duckTimer);
        this.duckTimer = undefined;
        this.duckGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.1);
    }

    /** Opens your real mic (for the call, or just to hear yourself). */
    async openMic(micDeviceId: string) {
        if (this.mic && this.micDevice === micDeviceId) return;
        if (this.micOpening) return this.micOpening;
        this.micOpening = (async () => {
            this.closeMic();
            // No automatic gain (it pumps the volume up and down) and, unless asked, no echo cancellation:
            // it would hear the music you're playing as echo and keep cutting your voice out under it.
            const cleanup = this.mix.micCleanup !== false;
            const echo = !!this.mix.micEcho;
            this.micStream = await navigator.mediaDevices.getUserMedia({
                audio: {
                    deviceId: micDeviceId && micDeviceId !== "default" ? { exact: micDeviceId } : undefined,
                    echoCancellation: echo,
                    noiseSuppression: cleanup,
                    autoGainControl: false,
                    channelCount: 1
                }
            });
            this.micSettings = `${cleanup}|${echo}`;
            this.micDevice = micDeviceId;
            this.mic = this.ctx.createMediaStreamSource(this.micStream);
            this.routeVoice();
            void this.resume();
        })().finally(() => this.micOpening = undefined);
        return this.micOpening;
    }

    closeMic() {
        this.mic?.disconnect();
        this.mic = undefined;
        this.reverser?.disconnect();
        this.reverser = undefined;
        this.micStream?.getTracks().forEach(t => t.stop());
        this.micStream = undefined;
    }

    get micOpen() {
        return !!this.mic;
    }

    /** True while a backwards sentence is being heard, before it plays. */
    get listening() {
        return !!this.reverser?.core.listening;
    }

    /** How loud the mic is right now, 0 to 1 (for the meter). */
    micLevel() {
        if (!this.mic) return 0;
        const data = new Float32Array(this.analyser.fftSize);
        this.analyser.getFloatTimeDomainData(data);
        let peak = 0;
        for (const x of data) peak = Math.max(peak, Math.abs(x));
        return Math.min(1, peak);
    }

    /** Where you hear the Jukebox and your mic (Discord's own output device, if it can be matched). */
    async setHearDevice(sinkId: string) {
        const el = this.hearEl as HTMLAudioElement & { setSinkId?(id: string): Promise<void>; };
        try {
            await el.setSinkId?.(sinkId);
        } catch {
            // Stays on the default speakers.
        }
    }

    /** Sends the mix to the cable instead of nowhere, with your mic in it. */
    async goOnAir(sinkId: string, micDeviceId: string) {
        const ctx = this.ctx as AudioContext & { setSinkId(id: string): Promise<void>; };
        await ctx.setSinkId(sinkId);
        this.sinkId = sinkId;
        await this.openMic(micDeviceId);
        this.onAir = true;
        this.callMix.gain.setTargetAtTime(1, this.ctx.currentTime, 0.05);
        this.apply();
        void this.resume();
    }

    /** [keepMic]: you're still listening to yourself, so the mic stays open. */
    async goOffAir(keepMic = false) {
        this.onAir = false;
        this.sinkId = "";
        this.callMix.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
        if (!keepMic) this.closeMic();
        try {
            await (this.ctx as AudioContext & { setSinkId(id: string): Promise<void>; }).setSinkId("");
        } catch {
            // Stays on the cable, but nothing goes to it.
        }
        this.apply();
    }

    get isOnAir() {
        return this.onAir;
    }

    private tone: OscillatorNode | undefined;

    /** A steady test tone straight into the call mix (the self-check listens for gaps in it). */
    testTone(on: boolean) {
        this.tone?.stop();
        this.tone?.disconnect();
        this.tone = undefined;
        if (!on) return;
        const osc = this.ctx.createOscillator();
        osc.frequency.value = 997;
        const g = this.ctx.createGain();
        g.gain.value = 0.3;
        osc.connect(g).connect(this.callMix);
        osc.start();
        this.tone = osc;
    }

    /** Muting your voice in the call mix for a moment (the self-check's first half). */
    muteVoice(muted: boolean) {
        this.voiceBus.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
    }

    /** For the self-check. */
    info() {
        const track = this.micStream?.getAudioTracks()[0];
        return {
            sampleRate: this.ctx.sampleRate,
            baseLatency: this.ctx.baseLatency,
            outputLatency: (this.ctx as any).outputLatency,
            state: this.ctx.state,
            onAir: this.onAir,
            mic: track ? { label: track.label, state: track.readyState, settings: track.getSettings?.() } : undefined
        };
    }

    private async resume() {
        if (this.ctx.state !== "running") await this.ctx.resume();
        if (this.hearEl.paused) void this.hearEl.play().catch(() => { });
    }

    async decode(data: ArrayBuffer) {
        return this.ctx.decodeAudioData(data.slice(0));
    }

    /** Plays a song from the start (or [from] seconds in). */
    play(buffer: AudioBuffer, from = 0) {
        this.stopSource();
        this.buffer = buffer;
        this.reversedBuffer = undefined;
        this.pausedAt = undefined;
        void this.resume();
        const t = this.ctx.currentTime;
        this.musicFade.gain.cancelScheduledValues(t);
        this.musicFade.gain.setValueAtTime(this.mix.fade ? 0 : 1, t);
        if (this.mix.fade) this.musicFade.gain.linearRampToValueAtTime(1, t + 1.5);
        this.startSource(from);
    }

    private startSource(at: number) {
        if (!this.buffer) return;
        const reverse = this.fun.reverse;
        if (reverse) this.reversedBuffer ??= reversed(this.ctx, this.buffer);
        const buffer = reverse ? this.reversedBuffer! : this.buffer;
        const source = this.ctx.createBufferSource();
        source.buffer = buffer;
        source.playbackRate.value = this.fun.speed;
        source.connect(this.music);
        const duration = this.buffer.duration;
        const position = Math.min(Math.max(at, 0), duration);
        // Played backwards, "position" counts through the reversed song, as heard.
        source.start(0, position);
        this.source = source;
        this.offset = position;
        this.startedAt = this.ctx.currentTime;
        source.onended = () => {
            if (this.source !== source || this.pausedAt !== undefined) return;
            this.source = undefined;
            this.onEnded();
        };
    }

    private stopSource() {
        const s = this.source;
        this.source = undefined;
        if (!s) return;
        s.onended = null;
        try {
            s.stop();
        } catch {
            // Not started or already stopped.
        }
        s.disconnect();
    }

    private restartAt(position: number) {
        const paused = this.pausedAt !== undefined;
        this.stopSource();
        if (paused) this.pausedAt = position;
        else this.startSource(position);
    }

    /** Seconds into the song. */
    position() {
        if (!this.buffer) return 0;
        if (this.pausedAt !== undefined) return this.pausedAt;
        if (!this.source) return 0;
        return Math.min(this.buffer.duration, this.offset + (this.ctx.currentTime - this.startedAt) * this.fun.speed);
    }

    duration() {
        return this.buffer?.duration ?? 0;
    }

    get playing() {
        return !!this.source || this.pausedAt !== undefined;
    }

    get paused() {
        return this.pausedAt !== undefined;
    }

    pause(paused: boolean) {
        if (!this.buffer) return;
        if (paused && this.pausedAt === undefined) {
            const at = this.position();
            this.stopSource();
            this.pausedAt = at;
        } else if (!paused && this.pausedAt !== undefined) {
            const at = this.pausedAt;
            this.pausedAt = undefined;
            void this.resume();
            this.startSource(at);
        }
    }

    seek(seconds: number) {
        if (!this.buffer) return;
        this.restartAt(Math.min(Math.max(seconds, 0), this.buffer.duration - 0.05));
    }

    /** Stops the song, fading it out when fades are on. */
    stop() {
        const s = this.source;
        this.buffer = undefined;
        this.pausedAt = undefined;
        if (!s) return;
        this.source = undefined;
        s.onended = null;
        if (!this.mix.fade) {
            s.stop();
            return;
        }
        const t = this.ctx.currentTime;
        this.musicFade.gain.cancelScheduledValues(t);
        this.musicFade.gain.setValueAtTime(this.musicFade.gain.value, t);
        this.musicFade.gain.linearRampToValueAtTime(0, t + 0.8);
        s.stop(t + 0.85);
    }

    /** Plays a sound effect on top of everything. */
    effect(buffer: AudioBuffer) {
        void this.resume();
        const s = this.ctx.createBufferSource();
        s.buffer = buffer;
        s.connect(this.effects);
        s.start();
        this.effectSources.add(s);
        s.onended = () => this.effectSources.delete(s);
    }

    get effectsPlaying() {
        return this.effectSources.size;
    }

    stopEffects() {
        for (const s of this.effectSources) {
            try {
                s.stop();
            } catch {
                // Already done.
            }
        }
        this.effectSources.clear();
    }

    async close() {
        clearInterval(this.watchdog);
        this.stopDucking();
        this.stopSource();
        this.stopEffects();
        await this.goOffAir();
        this.programFun.stop();
        this.voiceFun.stop();
        this.hearEl.pause();
        this.hearEl.srcObject = null;
        await this.ctx.close();
    }
}
