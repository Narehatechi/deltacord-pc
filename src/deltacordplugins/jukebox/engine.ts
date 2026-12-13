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
    /** Your own voice, backwards (live, in short chunks). */
    voiceBackwards: boolean;
}

export const NO_FUN: Fun = { speed: 1, reverse: false, echo: false, crush: false, robot: false, radio: false, underwater: false, bass: false, wobble: false, voiceToo: false, voiceBackwards: false };

export interface Mix {
    volume: number;
    voice: number;
    effectsVolume: number;
    hear: boolean;
    hearVolume: number;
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

/**
 * Live backwards speech: the voice is cut into short chunks, and each chunk is played reversed right
 * after it's heard. Every word comes out backwards, a moment late (one chunk). The chunk edges fade in
 * and out so they don't click.
 */
class Reverser {
    readonly node: ScriptProcessorNode;
    private chunk: Float32Array;
    private playing: Float32Array;
    private filled = 0;
    private played = 0;

    constructor(ctx: AudioContext, seconds = 0.4) {
        const size = Math.round(ctx.sampleRate * seconds);
        this.chunk = new Float32Array(size);
        this.playing = new Float32Array(size);
        this.played = size;
        const fade = Math.round(ctx.sampleRate * 0.012);
        // A plain script node: it needs no extra file, which Discord's security rules could refuse.
        this.node = ctx.createScriptProcessor(1024, 1, 1);
        this.node.onaudioprocess = e => {
            const input = e.inputBuffer.getChannelData(0);
            const output = e.outputBuffer.getChannelData(0);
            for (let i = 0; i < input.length; i++) {
                this.chunk[this.filled++] = input[i];
                if (this.filled === size) {
                    // The chunk just heard, reversed, with soft edges.
                    for (let j = 0; j < size; j++) {
                        const edge = Math.min(j, size - 1 - j);
                        this.playing[j] = this.chunk[size - 1 - j] * (edge < fade ? edge / fade : 1);
                    }
                    this.filled = 0;
                    this.played = 0;
                }
                output[i] = this.played < size ? this.playing[this.played++] : 0;
            }
        };
    }

    disconnect() {
        this.node.disconnect();
    }
}

/** Everything about the Jukebox's sound. One per Discord window, made when first needed. */
export class Engine {
    readonly ctx = new AudioContext({ latencyHint: "interactive" });
    private program = this.ctx.createGain();
    private music = this.ctx.createGain();
    private musicFade = this.ctx.createGain();
    private duckGain = this.ctx.createGain();
    private effects = this.ctx.createGain();
    private programFun = new FunChain(this.ctx);
    private voiceFun = new FunChain(this.ctx);
    private callMix = this.ctx.createGain();
    private voice = this.ctx.createGain();
    private hear = this.ctx.createGain();
    private hearOut = this.ctx.createMediaStreamDestination();
    private hearEl = new Audio();
    private micStream: MediaStream | undefined;
    private mic: MediaStreamAudioSourceNode | undefined;
    private reverser: Reverser | undefined;
    private analyser = this.ctx.createAnalyser();
    private duckTimer: ReturnType<typeof setInterval> | undefined;
    private fun: Fun = { ...NO_FUN };
    private mix: Mix = { volume: 1, voice: 1, effectsVolume: 1, hear: true, hearVolume: 0.6, duck: false, fade: true };
    private onAir = false;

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
        this.voice.connect(this.callMix);
        this.voiceFun.output.connect(this.callMix);
        this.callMix.gain.value = 0;
        this.callMix.connect(this.ctx.destination);
        this.hearEl.srcObject = this.hearOut.stream;
        this.analyser.fftSize = 1024;
        this.apply();
    }

    setMix(mix: Mix) {
        this.mix = mix;
        this.apply();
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
            this.reverser ??= new Reverser(this.ctx);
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

    /** Sends the mix to the cable instead of nowhere, with your mic in it. */
    async goOnAir(sinkId: string, micDeviceId: string) {
        const ctx = this.ctx as AudioContext & { setSinkId(id: string): Promise<void>; };
        await ctx.setSinkId(sinkId);
        this.micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                deviceId: micDeviceId && micDeviceId !== "default" ? { exact: micDeviceId } : undefined,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
            }
        });
        this.mic = this.ctx.createMediaStreamSource(this.micStream);
        this.routeVoice();
        this.onAir = true;
        this.callMix.gain.setTargetAtTime(1, this.ctx.currentTime, 0.05);
        this.apply();
        void this.resume();
    }

    async goOffAir() {
        this.onAir = false;
        this.callMix.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
        this.mic?.disconnect();
        this.mic = undefined;
        this.reverser?.disconnect();
        this.micStream?.getTracks().forEach(t => t.stop());
        this.micStream = undefined;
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
