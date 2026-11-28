"""Real WebSocket text→Sage delegation→local model→speech smoke test."""
import asyncio
import base64
import json
from pathlib import Path
import time

import numpy as np
import websockets

async def main():
    started = time.monotonic()
    events = []
    transcript = []
    delegates = set()
    returned = set()
    samples = chunks = 0
    peak = 0.0
    pending = 0
    result_at = None
    output_epoch = 0
    text = "Please delegate this calculation to your backend: what is the sum of the squares of the integers from 1 to 137? Tell me the answer when the backend returns."
    async with websockets.connect("ws://127.0.0.1:18080/ws", open_timeout=90, max_size=16 * 1024 * 1024) as socket:
        async def drain():
            nonlocal pending
            while True:
                await asyncio.sleep(1)
                if pending < 2:
                    await socket.send(json.dumps({"type": "drain"}))
                    pending += 1

        pump = None
        try:
            while time.monotonic() - started < 150:
                try:
                    event = json.loads(await asyncio.wait_for(socket.recv(), 5))
                except asyncio.TimeoutError:
                    if result_at is not None and time.monotonic() - result_at > 15 and chunks:
                        break
                    continue
                kind = event.get("type")
                if isinstance(event.get("output_epoch"), int):
                    output_epoch = event["output_epoch"]
                if kind == "ready":
                    events.append({"type": kind, "seconds": round(time.monotonic() - started, 3)})
                    await socket.send(json.dumps({"type": "playback_state", "playback": {"playing": False, "queued_seconds": 0, "epoch": output_epoch}}))
                    await socket.send(json.dumps({"type": "text", "text": text}))
                    pending += 1
                    pump = asyncio.create_task(drain())
                elif kind == "consumed":
                    pending = max(0, pending - 1)
                elif kind == "audio":
                    audio = np.frombuffer(base64.b64decode(event["data"]), dtype=np.float32)
                    if not np.isfinite(audio).all():
                        raise RuntimeError("Non-finite generated audio")
                    samples += int(audio.size)
                    chunks += 1
                    peak = max(peak, float(np.abs(audio).max(initial=0)))
                elif kind == "action":
                    if event.get("action") == "speak" and event.get("text"):
                        transcript.append(event["text"])
                    if event.get("end_of_turn") and result_at is not None and time.monotonic() - result_at > 5 and chunks:
                        break
                elif kind == "delegate_request":
                    delegates.add(event["task_id"])
                    events.append({"type": kind, "taskId": event["task_id"], "seconds": round(time.monotonic() - started, 3)})
                elif kind == "delegate_result":
                    payload = event["payload"]
                    if payload["status"] != "ok":
                        raise RuntimeError("Backend delegation failed: " + str(payload))
                    returned.add(payload["task_id"])
                    result_at = time.monotonic()
                    events.append({"type": kind, "taskId": payload["task_id"], "content": payload["content"], "seconds": round(result_at - started, 3)})
                elif kind == "error":
                    raise RuntimeError(str(event))
        finally:
            if pump:
                pump.cancel()
                await asyncio.gather(pump, return_exceptions=True)
    import re
    expected = str(sum(i * i for i in range(1, 138)))
    answers = [event["content"] for event in events if event["type"] == "delegate_result"]
    answer_correct = any(expected in re.sub(r"[^0-9]", "", answer) for answer in answers)
    report = {"inputMode": "text", "query": text, "elapsedSeconds": round(time.monotonic() - started, 3), "events": events, "delegatedTasks": len(delegates), "returnedTasks": len(returned), "taskIdsMatch": delegates == returned, "generatedAudioChunks": chunks, "generatedAudioSamples": samples, "audioPeak": peak, "transcript": "".join(transcript), "expectedArithmeticAnswer": expected, "arithmeticCorrect": answer_correct}
    Path("/workspace/logs/sage-probe.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False, indent=2), flush=True)
    if not delegates or delegates != returned or not chunks or peak < 1e-5:
        raise RuntimeError("Sage delegation/speech smoke test did not pass")
    if not answer_correct:
        raise RuntimeError("Delegation transport passed, but the backend arithmetic answer was wrong")

asyncio.run(main())
