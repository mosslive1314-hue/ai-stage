"""Encode timestamped live UI captures; keep wall-clock timing and add factual captions."""
from pathlib import Path
import argparse
import hashlib
import json
import shutil
import subprocess

arguments = argparse.ArgumentParser()
arguments.add_argument("--run", default="run5")
options = arguments.parse_args()
stageRoot = Path(__file__).resolve().parent.parent
recordRoot = (stageRoot / "experiments/demoRecording" / options.run).resolve()
recordRoot.relative_to(stageRoot / "experiments/demoRecording")
evidence = json.loads((recordRoot / "operationEvidence.json").read_text(encoding="utf-8"))
if not evidence.get("success") or len(evidence.get("actions", [])) != 2:
    raise SystemExit("The recorded workflow did not complete; refusing to label it a completed demo")
for item, kind in zip(evidence["actions"], ["look", "wait"]):
    if "尚未执行：" + kind not in item["proposal"] or "行动" + kind + "：完成" not in item["result"]:
        raise SystemExit("Recorded AI action differs from the proposed narration; review the raw capture")
if "Take 已保存" not in evidence["take"] or "成片已完成" not in evidence["export"]:
    raise SystemExit("Take and film completion were not recorded")
frames = [json.loads(line) for line in (recordRoot / "frames.jsonl").read_text(encoding="utf-8").splitlines()]
if len(frames) < 30:
    raise SystemExit("Insufficient live frames")
lines = ["ffconcat version 1.0"]
for index, item in enumerate(frames):
    nextTime = frames[index + 1]["seconds"] if index + 1 < len(frames) else evidence["durationSeconds"]
    lines += ["file '" + item["file"] + "'", "duration " + str(max(0.001, nextTime - item["seconds"]))]
lines.append("file '" + frames[-1]["file"] + "'")
(recordRoot / "frames.ffconcat").write_text("\n".join(lines), encoding="utf-8")
captions = {
    "world": "AI Stage · 自动化操作实录｜独立评审片场｜按实际时间播放",
    "modelPlan": "角色读取自己的观察与历史，模型提出受程序许可约束的动作",
    "executeLook": "执行看向动作：观察现场转向与真实反馈",
    "feedbackDecision": "已完成的反馈进入下一次决策；本例规则要求完成后等待",
    "executeWait": "执行新的等待动作，实际结果继续写入角色历史",
    "takeover": "真人接管与交还：控制权和任务凭据随现场更新",
    "history": "从已保存的检查点创建分支，恢复该时刻的现场",
    "take": "短 Take 记录真实采样姿态与事件，保存后可回看",
    "review": "回看已记录的 Take；退出后返回创作现场",
    "export": "OpenFilm 输出多机位 MP4｜等待按实际耗时播放，未加速",
    "download": "成片已完成：实际点击下载，再退出回看",
    "complete": "录制结束｜实时角色语音与长期调度仍在开发",
}
def clock(seconds):
    value = round(max(0, seconds) * 100)
    return f"{value // 360000}:{value // 6000 % 60:02}:{value // 100 % 60:02}.{value % 100:02}"
ass = ["[Script Info]", "ScriptType: v4.00+", "PlayResX: 1280", "PlayResY: 800", "", "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding", "Style: Default,Microsoft YaHei,20,&H00E8EEE9,&H00E8EEE9,&H0010171C,&H0010171C,0,0,0,0,100,100,0,0,1,1,0,2,15,15,10,1", "", "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text"]
offset = frames[0]["seconds"]
for index, point in enumerate(evidence["phases"]):
    finish = evidence["phases"][index + 1]["seconds"] if index + 1 < len(evidence["phases"]) else evidence["durationSeconds"]
    if finish - point["seconds"] < 0.1:
        continue
    ass.append(f"Dialogue: 0,{clock(point['seconds'] - offset)},{clock(finish - offset)},Default,,0,0,0,,{captions.get(point['phase'], point['phase'])}")
(recordRoot / "demo.ass").write_text("\n".join(ass), encoding="utf-8-sig")
fontDirectory = recordRoot / "fonts"
fontDirectory.mkdir(exist_ok=True)
shutil.copyfile("C:/Windows/Fonts/msyh.ttc", fontDirectory / "msyh.ttc")
media = stageRoot / "submission/media"
media.mkdir(exist_ok=True)
output = media / "aiStageDemo.mp4"
if output.exists():
    raise SystemExit("Demo output already exists; retaining it")
subprocess.run(["ffmpeg", "-hide_banner", "-v", "warning", "-f", "concat", "-safe", "0", "-i", "frames.ffconcat", "-vf", "fps=25,scale=1280:756:flags=lanczos,pad=1280:800:0:0:color=0x10171c,ass=demo.ass:fontsdir=fonts", "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", "-an", "-movflags", "+faststart", "-n", str(output)], cwd=recordRoot, check=True)
probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(output)], text=True))
subprocess.run(["ffmpeg", "-v", "error", "-i", str(output), "-f", "null", "-"], check=True)
firstLook = next(p["seconds"] for p in evidence["phases"] if p["phase"] == "executeLook")
for seconds, name in [(2, "demoOverview.jpg"), (firstLook + 5, "demoAction.jpg")]:
    subprocess.run(["ffmpeg", "-v", "error", "-ss", str(seconds), "-i", str(output), "-frames:v", "1", "-y", str(media / name)], check=True)
summary = {"date": "2026-11-28", "file": "media/aiStageDemo.mp4", "bytes": output.stat().st_size, "sha256": hashlib.sha256(output.read_bytes()).hexdigest(), "liveCaptureFrames": len(frames), "captureNominalFps": 5, "encodedFps": "25/1", "sourceDurationSeconds": evidence["durationSeconds"], "encodedDurationSeconds": float(probe["format"]["duration"]), "continuousRealTime": True, "automatedUiControls": True, "waitsAccelerated": False, "audio": False, "allVideoFramesDecoded": True, "lookThenWaitVerified": True, "takeId": evidence["takeId"], "completedChapters": [p["phase"] for p in evidence["phases"]], "limitations": "Capture rate is not an application performance benchmark; no voice or long-term scheduling claim"}
(stageRoot / "submission/demoEvidence.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
(stageRoot / "submission/demoProbe.json").write_text(json.dumps(probe, indent=2), encoding="utf-8")
(stageRoot / "submission/demoOperations.json").write_text(json.dumps({"date": evidence["date"], "interaction": evidence.get("interaction"), "actions": evidence["actions"], "history": evidence["history"], "take": evidence["take"], "export": evidence["export"], "phases": evidence["phases"]}, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(summary))
