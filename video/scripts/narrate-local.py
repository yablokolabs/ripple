#!/usr/bin/env python3
"""Narrate a video locally with piper, then mux the track into the render.

No API key, no account and no network at synthesis time: piper runs an ONNX
voice on the CPU. Use it when a hosted TTS is unavailable, out of credit, or
simply not wanted.

Input is a narration file with one line per scene, the scene's start time and the
window it has to speak in (see template/narration.json):

    [{"id": "hook", "start": 0, "window": 6, "text": "..."}]

Each line is spoken separately and placed at its scene's start, so a line can
never bleed into the next scene. A line that overruns its window is sped up
(atempo) up to --tempo-max instead of being cut; anything still too long is
truncated at the window edge and reported loudly, because that means the script
or the timings need fixing, not the audio.

    python3 scripts/narrate-local.py --voice en_GB-alba-medium
    python3 scripts/narrate-local.py --no-mux          # track only

The default voice is en_GB-alba-medium, a British female piper voice. --voice
takes a voice name installed in ~/.local/share/piper or public/voices, or a path
to an .onnx file. Run with --list-voices to see what this machine has.
"""
import argparse
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile

RATE = 44100
BYTES_PER_FRAME = 2  # s16le mono
SEARCH_DIRS = ["~/.local/share/piper", "public/voices", "~/piper-voices", "."]


def installed_voices():
    found = []
    for directory in SEARCH_DIRS:
        for path in glob.glob(os.path.join(os.path.expanduser(directory), "*.onnx")):
            found.append(os.path.splitext(os.path.basename(path))[0])
    return sorted(set(found))


def resolve_voice(name):
    if name.endswith(".onnx"):
        path = os.path.expanduser(name)
        if os.path.exists(path):
            return path
        raise SystemExit(f"voice file not found: {path}")
    for directory in SEARCH_DIRS:
        path = os.path.join(os.path.expanduser(directory), f"{name}.onnx")
        if os.path.exists(path):
            return path
    available = installed_voices()
    listing = "\n  ".join(available) if available else "(none installed)"
    raise SystemExit(
        f"piper voice '{name}' is not installed.\n"
        f"Voices found:\n  {listing}\n"
        f"Add one under ~/.local/share/piper/<voice>.onnx (plus its .onnx.json),\n"
        f"or pass --voice /path/to/voice.onnx. See reference/narration.md."
    )


def speak(model, text, destination, sentence_silence, length_scale):
    subprocess.run(
        [
            "piper",
            "-m", model,
            "-f", destination,
            "--sentence-silence", f"{sentence_silence:g}",
            "--length-scale", f"{length_scale:g}",
        ],
        input=text.encode("utf-8"),
        check=True,
        capture_output=True,
    )


def duration(path):
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
        check=True,
        capture_output=True,
        text=True,
    )
    return float(out.stdout.strip())


def pcm(path, tempo=1.0):
    filters = ["-af", f"atempo={tempo:.4f}"] if abs(tempo - 1.0) > 0.001 else []
    return subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, *filters, "-ar", str(RATE), "-ac", "1", "-f", "s16le", "-"],
        check=True,
        capture_output=True,
    ).stdout


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--narration", default="narration.json", help="per-scene lines (default: narration.json)")
    parser.add_argument("--voice", default=os.environ.get("PIPER_VOICE", "en_GB-alba-medium"), help="piper voice name or .onnx path")
    parser.add_argument("--out", default="out/narration.wav", help="narration track to write")
    parser.add_argument("--video", default="out/video.mp4", help="rendered video to mux into")
    parser.add_argument("--no-mux", action="store_true", help="write the track only, leave the video alone")
    parser.add_argument("--tempo-max", type=float, default=1.35, help="max speed-up before a line is reported as too long")
    parser.add_argument("--sentence-silence", type=float, default=0.2, help="seconds between sentences within one line")
    parser.add_argument("--length-scale", type=float, default=1.0, help="piper speaking rate; >1 is slower")
    parser.add_argument("--list-voices", action="store_true", help="print installed voices and exit")
    args = parser.parse_args()

    if shutil.which("piper") is None:
        raise SystemExit("piper is not on PATH. Install it with: pip install piper-tts")
    if args.list_voices:
        print("\n".join(installed_voices()) or "(none installed)")
        return

    with open(args.narration, encoding="utf-8") as handle:
        scenes = json.load(handle)

    model = resolve_voice(args.voice)
    total = max(float(s["start"]) + float(s["window"]) for s in scenes)
    track = bytearray(int(total * RATE) * BYTES_PER_FRAME)
    written = 0
    problems = []

    with tempfile.TemporaryDirectory() as tmp:
        for scene in scenes:
            clip = os.path.join(tmp, f"{scene['id']}.wav")
            speak(model, scene["text"], clip, args.sentence_silence, args.length_scale)
            seconds = duration(clip)
            window = float(scene["window"])
            budget = max(0.25, window - 0.4)
            tempo = 1.0
            if seconds > budget:
                tempo = min(args.tempo_max, seconds / budget)
            data = pcm(clip, tempo)
            if len(data) / BYTES_PER_FRAME > window * RATE:
                keep = int(window * RATE) * BYTES_PER_FRAME
                problems.append(f"{scene['id']}: {seconds:.2f}s in a {window:.1f}s window even at {tempo:.2f}x — truncated")
                data = data[:keep]
            offset = int(float(scene["start"]) * RATE) * BYTES_PER_FRAME
            end = min(len(track), offset + len(data))
            track[offset:end] = data[: end - offset]
            written += 1
            print(f"{scene['id']:10s} {seconds:6.2f}s  window {window:5.1f}s  tempo {tempo:4.2f}")

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    raw = os.path.join(tempfile.mkdtemp(), "narration.raw")
    with open(raw, "wb") as handle:
        handle.write(track)
    subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", raw, args.out],
        check=True,
    )
    os.remove(raw)
    print(f"track: {written} lines, {duration(args.out):.2f}s -> {args.out}")

    if problems:
        print("\ntoo long for their window:", file=sys.stderr)
        for line in problems:
            print("  " + line, file=sys.stderr)

    if args.no_mux:
        return
    if not os.path.exists(args.video):
        print(f"no video at {args.video}; track written, mux skipped")
        return

    narrated = os.path.join(os.path.dirname(os.path.abspath(args.video)), "video-narrated.mp4")
    subprocess.run(
        [
            "ffmpeg", "-y", "-v", "error",
            "-i", args.video, "-i", args.out,
            "-map", "0:v", "-map", "1:a",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
            "-shortest", narrated,
        ],
        check=True,
    )
    os.replace(narrated, args.video)
    print(f"muxed into {args.video} (video stream copied, not re-encoded)")


if __name__ == "__main__":
    main()
