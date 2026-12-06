"""Join E12 long-frame rows with Chromium events and sampled Windows thread state."""

import csv
import json
import sys
from pathlib import Path


directory = Path(sys.argv[1])
output = Path(sys.argv[2])


def read(path):
    return json.loads(path.read_bytes())


def event_fields(event, origin):
    return dict(name=event["name"], offsetMs=(event["ts"] - origin) / 1000,
                pid=event["pid"], tid=event["tid"], durationMs=event.get("dur", 0) / 1000,
                args=event.get("args", {}))


def analyze(sample):
    base = directory / sample.stem
    trace_info = read(base.with_suffix(".trace.json"))
    assert not trace_info["dataLossOccurred"], sample
    events = read(base.with_suffix(".chrome.json"))["traceEvents"]
    marks = {event["name"]: event for event in events
             if event["name"].startswith("e12:") and event.get("ph") == "I"}
    raw = read(sample)
    rows = raw["frames"]
    assert len(rows) == 600
    assert all(f"e12:update:{row['frameId']}" in marks and f"e12:draw-end:{row['frameId']}" in marks for row in rows)
    threads = base.with_suffix(".threads.csv")
    thread_rows = []
    if threads.exists():
        with threads.open(newline="", encoding="utf-8") as source:
            thread_rows = list(csv.DictReader(source))
    chrome = []
    for row in rows:
        if row["intervalMs"] <= 25:
            continue
        frame = row["frameId"]
        update = marks[f"e12:update:{frame}"]
        end_draw = marks[f"e12:draw-end:{frame}"]
        last = marks[f"e12:draw-end:{frame - 1}"]
        first, stop = last["ts"], update["ts"]
        assert abs((end_draw["ts"] - first) / 1000 - row["intervalMs"]) < 0.15
        assert abs((stop - first) / 1000 - row["idleBeforeUpdateMs"]) < 0.15
        pipeline, main = [], []
        for event in events:
            start = event.get("ts", 0)
            end = start + event.get("dur", 0)
            if end < first or start > stop:
                continue
            name = event["name"]
            if name == "Graphics.Pipeline" and event.get("ph") == "X":
                info = event.get("args", {}).get("chrome_graphics_pipeline", {})
                if info.get("step") in {
                    "STEP_RECEIVE_BEGIN_FRAME", "STEP_BUFFER_SWAP_POST_SUBMIT", "STEP_FINISH_BUFFER_SWAP",
                    "STEP_SWAP_BUFFERS_ACK", "STEP_DID_NOT_PRODUCE_COMPOSITOR_FRAME",
                }:
                    pipeline.append(event_fields(event, first))
            elif name in {"Swap throttled", "SendBeginMainFrame", "Scheduler::BeginImplFrame"}:
                if event["pid"] == update["pid"] or name == "Swap throttled":
                    pipeline.append(event_fields(event, first))
            if (event["pid"], event["tid"]) == (update["pid"], update["tid"]):
                pacer = name == "FunctionCall" and event.get("args", {}).get("data", {}).get(
                    "functionName"
                ) == "Pacer._handleRAF"
                if (pacer or name in {
                    "ThreadControllerImpl::RunTask", "FireAnimationFrame", "ProxyMain::BeginMainFrame",
                }) and event.get("ph") == "X":
                    main.append(event_fields(event, first))
        system = [entry for entry in thread_rows if int(entry["pid"]) == update["pid"]
                  and int(entry["tid"]) == update["tid"] and first <= float(entry["qpc_us"]) <= stop]
        chrome.append(dict(frame=row, renderPid=update["pid"], renderTid=update["tid"],
                           timebase="Chromium trace microseconds and Windows QPC microseconds",
                           main=main, compositor=pipeline, systemThreadSamples=system))
    return dict(sample=sample.stem, frameCount=len(rows), traceDataLoss=False, longFrames=chrome)


receipt = read(directory / "receipt.json")
assert receipt["completed"] and receipt["mode"] == "trace"
summary = [
    analyze(directory / f"{track['mode']}-{index}.json")
    for track in receipt["tracks"]
    for index in range(len(track["repeats"]))
]
assert summary
with output.open("x", encoding="utf-8") as out:
    json.dump(summary, out, indent=2)
    out.write("\n")
